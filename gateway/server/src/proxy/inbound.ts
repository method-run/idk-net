import http from 'node:http';
import https from 'node:https';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import { nodeSignatureHeaders, verifyNodeRequest } from '../crypto/verification.js';
import type { TrustStoreDb, TrustStorePeer } from '../db/trust-store-db.js';
import { nudgeCardDelivery } from '../identity/broadcast-card.js';
import { parseIdknetHost } from './idknet-host.js';
import { DEFAULT_FRIEND_REFUSED_SEGMENTS, isRefusedForFriends } from './friend-paths.js';
import {
  RELAY_MAX_REQUEST_BYTES,
  RELAY_MAX_RESPONSE_BYTES,
  abortWhenCallerLeaves,
  friendRequestHeaders,
  readRelayBody,
  sendBuffered,
  sendRelayedResponse,
  type BufferedResponse,
} from './relay.js';

// A silent app must not hold the handler open.
const SERVICE_TIMEOUT_MS = 30_000;

// The relay sends the app's raw bytes, still encoded, so content-encoding stays. Fastify
// sets content-length from the bytes it sends. set-cookie is dropped here, and not only
// at the friend's gateway: a friend's node never holds a session in your app.
const STRIP_SERVICE_RESPONSE_HEADERS = new Set(['content-length', 'set-cookie']);

// The ingress ends TLS, and a friend's node always calls over HTTPS, so the app must
// build https:// URLs (its actor IDs and the signed request-target depend on it).
const FORWARDED_PROTO = 'https';

/**
 * Forward a request to a local service with raw http/https, and read its response as raw
 * bytes under a timeout and a size cap. Raw, not fetch(): fetch rewrites Host to the
 * upstream address and decodes the response, and an app's HTTP Signature covers Host.
 * Rejects if the service is unreachable, slow, or answers too much, or the caller leaves.
 *
 * @complexity O(n) where n is response size, plus one local round-trip
 */
function forwardToService(
  url: URL,
  method: string,
  headers: Record<string, string>,
  body: Buffer | null,
  signal: AbortSignal,
): Promise<BufferedResponse> {
  const transport = url.protocol === 'https:' ? https : http;
  const req = transport.request({
    hostname: url.hostname,
    port: url.port || undefined,
    path: url.pathname + url.search,
    method,
    headers,
  });

  return sendBuffered(req, body, {
    timeoutMs: SERVICE_TIMEOUT_MS,
    maxResponseBytes: RELAY_MAX_RESPONSE_BYTES,
    label: 'service',
    signal,
  });
}

/** A friend whose node signatures passed. */
interface VerifiedFriend {
  peer: TrustStorePeer;
  /** The Ed25519 key that signed, as the friend sent it. */
  publicKey: string;
}

/**
 * Check both node signatures on a friend's request, and that the friend is trusted.
 * Answers 401 or 403 and returns null when the check fails; returns the friend and the
 * key that signed when it passes. Also nudges a card delivery that waits for this friend.
 *
 * @complexity O(n) where n is body length, plus one Ed25519 and one ML-DSA-87 verification
 */
async function verifyFriend(
  request: FastifyRequest,
  reply: FastifyReply,
  body: Buffer | null,
  trustStoreDb: TrustStoreDb,
): Promise<VerifiedFriend | null> {
  const signatureHeader = request.headers['x-idk-signature'] as string | undefined;
  const publicKeyHeader = request.headers['x-idk-publickey'] as string | undefined;

  if (!signatureHeader || !publicKeyHeader) {
    reply.status(401).send({ error: 'Missing peer signature' });
    return null;
  }

  // Two signatures; the ML-DSA-87 key comes from the friend's card. An unknown key has
  // none on file, so its request fails here as unsigned.
  const peer = await trustStoreDb.getPeerByPublicKey(publicKeyHeader);
  const result = await verifyNodeRequest(request.method, request.url, body, nodeSignatureHeaders(request.headers), {
    ed25519PublicKey: publicKeyHeader,
    mldsaPublicKey: peer?.mldsaPublicKey ?? null,
  });

  if (!result.valid || !peer) {
    reply.status(401).send({ error: 'Invalid signature', reason: result.valid ? 'unknown_peer' : result.reason });
    return null;
  }

  if (peer.status !== 'trusted') {
    reply.status(403).send({ error: 'Peer not trusted', status: peer.status });
    return null;
  }

  // The friend is online: if they wait for a retry of our card, send it soon. Not awaited,
  // so a slow database write never delays the friend's request.
  nudgeCardDelivery(trustStoreDb, peer).catch((err) => {
    request.log.warn({ err }, 'card delivery: nudge failed');
  });

  return { peer, publicKey: publicKeyHeader };
}

/**
 * Build the headers the app gets: the friend's headers byte for byte (so the app's HTTP
 * Signature still verifies), without the ones the relay owns, then the ingress's own:
 * Host as the friend asked for it (not the upstream address), the body length, the proto,
 * and the verified sender.
 *
 * @complexity O(h) where h is the number of headers
 */
function serviceHeaders(
  request: FastifyRequest,
  host: string,
  body: Buffer | null,
  friend: VerifiedFriend,
): Record<string, string> {
  return {
    ...friendRequestHeaders(request.headers),
    host,
    ...(body ? { 'content-length': String(body.length) } : {}),
    'x-forwarded-proto': FORWARDED_PROTO,
    'x-peer-publickey': friend.publicKey,
    'x-peer-nickname': friend.peer.nickname,
  };
}

interface InboundRouterOptions {
  ownHashDomain: string;
  serviceMap: Record<string, string>;
  trustStoreDb: TrustStoreDb;
}

/**
 * Fastify plugin that routes inbound requests with Host: <service>.<own-hash>.idknet
 * to the correct local service container. Verifies both node signatures, refuses the
 * paths a friend must never reach, passes the friend's request through byte for byte
 * (so an app's HTTP Signature survives), and adds x-peer-* identity headers.
 * Used by the gateway to handle incoming peer-to-service requests.
 *
 * @complexity O(n) per request where n is body length, plus network round-trip
 */
async function inboundRouterPlugin(app: FastifyInstance, options: InboundRouterOptions): Promise<void> {
  const { ownHashDomain, serviceMap, trustStoreDb } = options;

  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const host = request.headers.host;

    if (!host) return;

    const parsed = parseIdknetHost(host);

    // Inbound routing needs a service subdomain (svc.<hash>.idknet); a bare hash
    // isn't addressable to a local service.
    if (!parsed || !parsed.service) return;

    if (parsed.hashDomain !== ownHashDomain) return;

    const service = parsed.service;
    const serviceUrl = serviceMap[service];

    if (!serviceUrl) {
      return reply.status(502).send({ error: `Unknown service: ${service}` });
    }

    // Only a path (origin form) names a target in the app. An absolute URL or a bare
    // authority would make the gateway build a URL from the caller's text.
    if (!request.url.startsWith('/')) {
      return reply.status(400).send({ error: 'The request target must be a path' });
    }

    const body = await readRelayBody(request, reply, RELAY_MAX_REQUEST_BYTES);

    if (body === 'replied') return reply;

    const friend = await verifyFriend(request, reply, body, trustStoreDb);

    if (!friend) return reply;

    const peer = friend.peer;

    if (isRefusedForFriends(request.url, DEFAULT_FRIEND_REFUSED_SEGMENTS)) {
      request.log.info(
        { peer: peer.hashDomain, service, path: request.url },
        'inbound router: path refused for friends',
      );
      return reply.status(403).send({ error: 'This path is not open to friends' });
    }

    try {
      const response = await forwardToService(
        new URL(`${serviceUrl}${request.url}`),
        request.method,
        serviceHeaders(request, host, body, friend),
        body,
        abortWhenCallerLeaves(reply.raw),
      );

      return sendRelayedResponse(reply, response, STRIP_SERVICE_RESPONSE_HEADERS);
    } catch (err) {
      request.log.warn(
        { err, service, peer: peer.hashDomain, reason: (err as Error).message },
        'inbound router: failed to reach local service',
      );
      return reply.status(502).send({ error: 'Failed to reach local service' });
    }
  });
}

export const registerInboundRouter = fp(inboundRouterPlugin, {
  name: 'inbound-router',
});
