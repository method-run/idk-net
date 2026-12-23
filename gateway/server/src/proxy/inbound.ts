import http from 'node:http';
import https from 'node:https';
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import { nodeSignatureHeaders, verifyNodeRequest } from '../crypto/verification.js';
import type { TrustStoreDb, TrustStorePeer } from '../db/trust-store-db.js';
import { nudgeCardDelivery } from '../identity/broadcast-card.js';
import type { FriendServiceLookup, OpenFriendService } from '../services/friend-access.js';
import { BUSY_RETRY_AFTER_S, inboundCallLimits, releaseWhenDone, type CallLimits } from './call-limits.js';
import { parseIdknetHost } from './idknet-host.js';
import { isRefusedForFriends } from './friend-paths.js';
import {
  RELAY_MAX_REQUEST_BYTES,
  RELAY_MAX_RESPONSE_BYTES,
  abortWhenCallerLeaves,
  friendRequestHeaders,
  pathForLog,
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

// The seconds a friend waits after a 503 for an app that is off, or a services table that
// could not be read. A federated app retries a 5xx later, but treats a 4xx as final, so a
// short stop of your app must answer 503 to keep friends' posts.
const SERVICE_UNAVAILABLE_RETRY_AFTER_S = 30;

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
 * The name of a friend in the limits and the log: the friend's hash, or the friend's
 * public key when the friend has no hash on file (a friend from before hash names).
 *
 * @complexity O(1)
 */
function friendKey(friend: VerifiedFriend): string {
  return friend.peer.hashDomain ?? friend.publicKey;
}

/**
 * Check both node signatures on a friend's request, and that the friend is trusted.
 * Answers 401 or 403, records why on the call, and returns null when the check fails;
 * returns the friend and the key that signed when it passes. Also nudges a card delivery
 * that waits for this friend.
 *
 * @complexity O(n) where n is body length, plus one Ed25519 and one ML-DSA-87 verification
 */
async function verifyFriend(
  request: FastifyRequest,
  reply: FastifyReply,
  body: Buffer | null,
  trustStoreDb: TrustStoreDb,
  call: CallRecord,
): Promise<VerifiedFriend | null> {
  const signatureHeader = request.headers['x-idk-signature'] as string | undefined;
  const publicKeyHeader = request.headers['x-idk-publickey'] as string | undefined;

  if (!signatureHeader || !publicKeyHeader) {
    call.refused = 'unsigned';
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
    // The answer is the same for both, so a caller does not learn which keys you know.
    call.refused = peer ? 'signature' : 'unknown';
    reply.status(401).send({ error: 'Invalid signature', reason: result.valid ? 'unknown_peer' : result.reason });
    return null;
  }

  if (peer.status !== 'trusted') {
    // The signatures passed, so the key names this friend.
    call.refused = 'untrusted';
    call.friend = friendKey({ peer, publicKey: publicKeyHeader });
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
    // A header value must be plain ASCII, and a friend's name can hold an emoji, so the
    // service gets the name percent-encoded (UTF-8) and decodes it.
    'x-peer-nickname': encodeURIComponent(friend.peer.nickname),
  };
}

/**
 * Why the inbound router did not pass a friend's call to the app. `unsigned`: no signature
 * headers (401). `signature`: a known friend's signatures fail (401). `unknown`: no friend
 * has the key (401). `untrusted`: the signatures pass, but the friend is not trusted, for
 * example blocked (403). `error`: the gateway failed (500).
 */
export type InboundRefusal =
  | 'target'
  | 'body'
  | 'unsigned'
  | 'signature'
  | 'unknown'
  | 'untrusted'
  | 'service'
  | 'service-off'
  | 'lookup'
  | 'path'
  | 'busy'
  | 'rate'
  | 'error';

/** One call to your apps by a friend's node, as the log shows it. */
export interface InboundCall {
  /**
   * The friend's hash, or the friend's public key when the friend has no hash on file.
   * Null when there is no friend: before the signatures pass, a key names no one.
   */
  friend: string | null;
  service: string;
  method: string;
  /** The path, with no query, cut to 256 characters: a query can hold data that the log must not keep. */
  path: string;
  /** The status the router sent, or null when the router did not finish the answer. */
  status: number | null;
  /** Why the router did not pass the call to the app. Absent for a passed call. */
  refused?: InboundRefusal;
  /** True when the friend hung up before the router finished writing the answer. */
  aborted?: boolean;
  ms: number;
}

/** What the router learns about a call as it goes, for the log line. */
interface CallRecord {
  friend: string | null;
  refused?: InboundRefusal;
}

/**
 * Find the service a friend asks for, with its address and its refuse list, or answer the
 * friend and return null. An app that is off, or a services table that could not be read,
 * gets 503 with Retry-After, so a federated app tries again later and keeps the post. Any
 * other name gets 404, or 429 past the friend's minute. The friend is already verified, so
 * a 503 tells only a friend that the app exists.
 *
 * @complexity O(1) plus one table read
 */
async function lookupFriendService(
  request: FastifyRequest,
  reply: FastifyReply,
  lookupService: FriendServiceLookup,
  service: string,
  call: CallRecord,
  overMinute: () => boolean,
): Promise<OpenFriendService | null> {
  let found;

  try {
    found = await lookupService(service, request.log);
  } catch (err) {
    request.log.warn({ err, service }, 'inbound router: could not read the services table');
    call.refused = 'lookup';
    reply.header('retry-after', String(SERVICE_UNAVAILABLE_RETRY_AFTER_S));
    reply.status(503).send({ error: 'The node could not find the service. Try again later.' });
    return null;
  }

  if (found.kind === 'open') return found;

  if (found.kind === 'off') {
    call.refused = 'service-off';
    reply.header('retry-after', String(SERVICE_UNAVAILABLE_RETRY_AFTER_S));
    reply.status(503).send({ error: `The service ${service} is off. Try again later.` });
    return null;
  }

  if (overMinute()) return null;

  call.refused = 'service';
  reply.status(404).send({ error: `No service named ${service} is open to friends` });
  return null;
}

interface InboundRouterOptions {
  ownHashDomain: string;
  /** Finds a service that friends may reach, by its name. Read on each request. */
  lookupService: FriendServiceLookup;
  trustStoreDb: TrustStoreDb;
  /**
   * The calls each friend may send in. The entry point gives the same set to both friends'
   * doors. Default: a new inboundCallLimits(), for tests.
   */
  limits?: CallLimits;
  /** Writes one line for each call. Default: the request's log, at info. Tests replace it. */
  logCall?: (call: InboundCall, log: FastifyBaseLogger) => void;
}

/**
 * Take a place for a friend's call, or answer 503 or 429 and return false. Your app sees
 * every friend come from the gateway's address, so it can not limit each friend; the
 * gateway does. The place is free again when the answer is sent or the friend hangs up,
 * also when the friend hung up before this point. A call refused with 503 does not count
 * against the friend's minute.
 *
 * @complexity O(1)
 */
function startFriendCall(limits: CallLimits, friend: VerifiedFriend, reply: FastifyReply, call: CallRecord): boolean {
  const key = friendKey(friend);
  const release = limits.tryStartCall(key);

  if (!release) {
    call.refused = 'busy';
    reply.header('retry-after', String(BUSY_RETRY_AFTER_S));
    reply.status(503).send({ error: 'Too many of your calls run at once. Try again.' });
    return false;
  }

  const waitMs = limits.waitBeforeCall(key);

  if (waitMs > 0) {
    release();
    call.refused = 'rate';
    reply.header('retry-after', String(Math.ceil(waitMs / 1000)));
    reply.status(429).send({ error: 'You sent too many calls. Try again later.' });
    return false;
  }

  releaseWhenDone(reply.raw, release);
  return true;
}

/**
 * Count a refused call in the friend's minute, so a friend that sends only bad calls meets
 * the limit too. Past the limit, answer 429 and return true. A refused call takes no place,
 * because the router does not pass it to the app.
 *
 * @complexity O(1)
 */
function overFriendMinute(limits: CallLimits, friend: VerifiedFriend, reply: FastifyReply, call: CallRecord): boolean {
  const waitMs = limits.waitBeforeCall(friendKey(friend));

  if (waitMs <= 0) return false;

  call.refused = 'rate';
  reply.header('retry-after', String(Math.ceil(waitMs / 1000)));
  reply.status(429).send({ error: 'You sent too many calls. Try again later.' });
  return true;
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
  const { ownHashDomain, lookupService, trustStoreDb } = options;
  const limits = options.limits ?? inboundCallLimits();
  const logCall =
    options.logCall ??
    ((entry: InboundCall, log: FastifyBaseLogger) => log.info({ inbound: entry }, 'inbound router: call'));

  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const host = request.headers.host;

    if (!host) return;

    const parsed = parseIdknetHost(host);

    // Inbound routing needs a service subdomain (svc.<hash>.idknet); a bare hash
    // isn't addressable to a local service.
    if (!parsed || !parsed.service) return;

    if (parsed.hashDomain !== ownHashDomain) return;

    const service = parsed.service;
    const call: CallRecord = { friend: null };

    // One line when the call ends, also when the friend hangs up first.
    reply.raw.once('close', () => {
      // writableEnded: the router finished writing the answer. It does not tell that the
      // friend got it. writableFinished would, but it is never set under app.inject, which
      // the tests use. The egress door uses writableFinished.
      const finished = reply.raw.writableEnded;

      try {
        logCall(
          {
            friend: call.friend,
            service,
            method: request.method,
            path: pathForLog(request.url),
            status: finished ? reply.statusCode : null,
            ...(call.refused ? { refused: call.refused } : {}),
            ...(finished ? {} : { aborted: true }),
            ms: Math.round(reply.elapsedTime),
          },
          request.log,
        );
      } catch (err) {
        // A throw in a 'close' listener would end the gateway.
        request.log.warn({ err }, 'inbound router: could not log a call');
      }
    });

    try {
      // Only a path (origin form) names a target in the app. An absolute URL or a bare
      // authority would make the gateway build a URL from the caller's text.
      if (!request.url.startsWith('/')) {
        call.refused = 'target';
        return reply.status(400).send({ error: 'The request target must be a path' });
      }

      const body = await readRelayBody(request, reply, RELAY_MAX_REQUEST_BYTES);

      if (body === 'replied') {
        call.refused = 'body';
        return reply;
      }

      const friend = await verifyFriend(request, reply, body, trustStoreDb, call);

      if (!friend) return reply;

      call.friend = friendKey(friend);
      // Only after the signatures: a caller who is not your friend can not learn which apps you run.
      const overMinute = () => overFriendMinute(limits, friend, reply, call);
      const friendService = await lookupFriendService(request, reply, lookupService, service, call, overMinute);

      if (!friendService) return reply;

      // Each service has its own list, such as the sign-in and admin pages of GoToSocial.
      if (isRefusedForFriends(request.url, friendService.refusedPaths)) {
        if (overMinute()) return reply;

        call.refused = 'path';
        return reply.status(403).send({ error: 'This path is not open to friends' });
      }

      if (!startFriendCall(limits, friend, reply, call)) return reply;

      const callerLeft = abortWhenCallerLeaves(reply.raw);

      try {
        const response = await forwardToService(
          new URL(`${friendService.upstreamUrl}${request.url}`),
          request.method,
          serviceHeaders(request, host, body, friend),
          body,
          callerLeft,
        );

        return sendRelayedResponse(reply, response, STRIP_SERVICE_RESPONSE_HEADERS);
      } catch (err) {
        // A friend who hung up stopped the call: the app did not fail.
        if (!reply.raw.destroyed && !callerLeft.aborted) {
          request.log.warn(
            { err, service, friend: call.friend, reason: (err as Error).message },
            'inbound router: failed to reach local service',
          );
        }

        return reply.status(502).send({ error: 'Failed to reach local service' });
      }
    } catch (err) {
      // A gateway error is not a passed call. The error handler answers 500 and logs it.
      call.refused = 'error';
      throw err;
    }
  });
}

export const registerInboundRouter = fp(inboundRouterPlugin, {
  name: 'inbound-router',
});
