import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import type { PeerStatus, TrustStoreDb } from '../db/trust-store-db.js';
import type { IdentityService } from '../identity/service.js';
import { createPinnedHttpRequest } from '../net/pinned-fetch.js';
import { primaryEndpoint } from '../crypto/contact-card.js';
import { NODE_LABEL, parseIdknetHost, type ParsedIdknetHost } from './idknet-host.js';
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
import { isInternalCaller } from '../internal-guard.js';

// The peer proxy carries real service responses (pages, media — not just the tiny
// handshake JSON pinned-fetch handles), so its ceilings are looser than that
// module's. But they must exist: without a timeout a silent/slow peer pins the
// handler open forever. The size cap is RELAY_MAX_RESPONSE_BYTES in relay.ts.
const PROXY_TIMEOUT_MS = 30_000;
// A friend's node that is off or unreachable never answers the connect, and the
// person watching the page should not wait the full 30 s to learn that. A node that
// is on connects in well under a second, even across the internet.
const PROXY_CONNECT_TIMEOUT_MS = 5_000;

// Your own gateway's 403 for a blocked friend carries this header, so a service on this node
// can tell your block from a friend's refusal. The messenger reads it.
const REFUSED_HEADER = 'x-idk-refused';

// Response headers we must NOT relay verbatim from a peer to the browser under our
// own origin, besides the hop-by-hop set that sendRelayedResponse always drops:
// content-length (dropped so Fastify recomputes it from the Buffer we send — a stale
// length breaks the response) and set-cookie (a peer must not set cookies on the
// gateway's origin). content-encoding is KEPT, because the relay forwards the peer's
// raw still-encoded bytes as-is. REFUSED_HEADER goes too: only your own gateway says
// that you blocked a friend.
const STRIP_PEER_RESPONSE_HEADERS = new Set(['content-length', 'set-cookie', REFUSED_HEADER]);

interface OutboundProxyOptions {
  trustStoreDb: TrustStoreDb;
  identityService: IdentityService;
  ownHashDomain: string;
  /** Docker networks whose containers may use the relay. Loopback is always allowed. */
  allowedInternalCidrs?: string[];
}

interface ProxyToPeerOptions {
  targetUrl: URL;
  /** Defaults to PROXY_CONNECT_TIMEOUT_MS. */
  connectTimeoutMs?: number;
  /** Defaults to PROXY_TIMEOUT_MS. */
  timeoutMs?: number;
  method: string;
  headers: Record<string, string>;
  /** Raw bytes, sent as they are. */
  body: Buffer | null;
  /** The friend's node CA (PEM): the call trusts only it. */
  nodeCaPem?: string;
  /** Peer's hash domain: the call asks for `node.<hash>.idknet` by name. */
  hashDomain?: string;
  /** Stops the call, for example when the caller leaves. */
  signal?: AbortSignal;
}

/**
 * Send a request to a peer's endpoint over raw http/https (so the custom Host
 * header survives — undici's fetch drops it) and buffer the response under a
 * timeout and a size cap. Rejects on network error, timeout, or oversize response.
 *
 * @complexity O(n) where n is response size, plus the network round-trip
 */
function proxyToPeer(options: ProxyToPeerOptions): Promise<BufferedResponse> {
  const req = createPinnedHttpRequest({
    url: options.targetUrl,
    method: options.method,
    headers: options.headers,
    nodeCaPem: options.nodeCaPem,
    hashDomain: options.hashDomain,
  });

  return sendBuffered(req, options.body, {
    connectTimeoutMs: options.connectTimeoutMs ?? PROXY_CONNECT_TIMEOUT_MS,
    timeoutMs: options.timeoutMs ?? PROXY_TIMEOUT_MS,
    maxResponseBytes: RELAY_MAX_RESPONSE_BYTES,
    label: 'peer',
    signal: options.signal,
  });
}

/** What relayToFriend needs from the gateway. */
export interface RelayToFriendDeps {
  trustStoreDb: TrustStoreDb;
  identityService: IdentityService;
}

/**
 * The text of the 403 for a call to a node that is not a trusted friend. The gateway answers
 * 403, so the app drops the delivery and does not retry it. Used by relayToFriend and the egress door.
 *
 * @complexity O(1)
 */
export function notTrustedText(
  /** Null when the node is not in your friend list. */
  status: PeerStatus | null,
): string {
  if (status === 'blocked') return 'This friend is blocked';

  if (status === 'invited' || status === 'invite_failed') return 'This friend has not added you yet';

  return 'This node is not in your friend list';
}

/**
 * Relay one request from a service on this node to a trusted friend's node: find the
 * friend, pick its endpoint, read the body, sign as this node, copy the app's headers
 * byte for byte, send pinned to the friend's node CA, and relay the answer.
 * It does NOT check who the caller is: the caller of this function must. The outbound
 * hook lets in only this node's containers; the egress door (egress-door.ts) uses its own gate.
 *
 * @complexity O(n) where n is body plus response size, plus the network round-trip
 */
export async function relayToFriend(
  request: FastifyRequest,
  reply: FastifyReply,
  /** The friend's name, parsed from the Host header. */
  target: ParsedIdknetHost,
  deps: RelayToFriendDeps,
): Promise<FastifyReply> {
  // `node.<hash>.idknet` is the name for calls between nodes, never a service.
  if (target.service === NODE_LABEL) {
    return reply.status(404).send({ error: 'Not a service' });
  }

  // Only a path (origin form) names a target on the friend's node. An absolute URL would
  // make the gateway build the friend's URL from the caller's text.
  if (!request.url.startsWith('/')) {
    return reply.status(400).send({ error: 'The request target must be a path' });
  }

  // The egress door read the friend too, but a block can land between the two reads.
  const peer = await deps.trustStoreDb.getPeerByHashDomain(target.hashDomain);

  if (!peer) {
    return reply.status(502).send({ error: 'Peer not found' });
  }

  if (peer.status !== 'trusted') {
    if (peer.status === 'blocked') reply.header(REFUSED_HEADER, 'blocked');

    return reply.status(403).send({ error: notTrustedText(peer.status) });
  }

  const endpoint = primaryEndpoint(peer);

  if (!endpoint) {
    return reply.status(502).send({ error: 'Peer has no endpoints' });
  }

  // Use http/https.request instead of fetch so we can set the Host header.
  // Node.js fetch (undici) silently ignores custom Host headers.
  const targetUrl = new URL(`${endpoint}${request.url}`);

  if (targetUrl.protocol === 'https:' && !peer.nodeCaCertPem) {
    return reply.status(502).send({ error: 'Friend has no node CA on file' });
  }

  const body = await readRelayBody(request, reply, RELAY_MAX_REQUEST_BYTES);

  if (body === 'replied') return reply;

  const signedHeaders = await deps.identityService.signRequest(request.method, request.url, body);

  // The app's own headers go through byte for byte (an HTTP Signature can cover any of
  // them), then the relay's own: Host, the body length, and the node signatures last,
  // so a caller can never set or override them (friendRequestHeaders drops x-idk-*).
  const headers: Record<string, string> = {
    ...friendRequestHeaders(request.headers),
    host: request.headers.host as string,
    ...(body ? { 'content-length': String(body.length) } : {}),
    ...signedHeaders,
  };

  try {
    const response = await proxyToPeer({
      targetUrl,
      method: request.method,
      headers,
      body,
      nodeCaPem: peer.nodeCaCertPem ?? undefined,
      hashDomain: target.hashDomain,
      signal: abortWhenCallerLeaves(reply.raw),
    });

    return sendRelayedResponse(reply, response, STRIP_PEER_RESPONSE_HEADERS);
  } catch (err) {
    request.log.warn(
      { peer: peer.hashDomain, service: target.service, err, reason: (err as Error).message },
      'outbound proxy: failed to reach peer',
    );
    return reply.status(502).send({ error: 'Failed to reach peer' });
  }
}

/**
 * Fastify plugin that intercepts requests with Host: *.idknet headers from this node's
 * own containers, and relays them to the trusted friend (see relayToFriend).
 * Requests to own hash domain pass through for normal inbound routing.
 * Used by the gateway to enable transparent peer-to-peer communication.
 *
 * @complexity O(n) per request where n is body length, plus network round-trip
 */
async function outboundProxyPlugin(app: FastifyInstance, options: OutboundProxyOptions): Promise<void> {
  const { trustStoreDb, identityService, ownHashDomain, allowedInternalCidrs = [] } = options;

  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const host = request.headers.host;

    if (!host) return;

    const parsed = parseIdknetHost(host);

    if (!parsed) return;

    if (parsed.hashDomain === ownHashDomain) return;

    // The relay signs as this node, so only this node's own containers may use it. The door is
    // open to the internet: a stranger must not get a signed request to a friend. Check before
    // the friend lookup, so a stranger also can not learn who your friends are.
    if (!isInternalCaller(request.ip, allowedInternalCidrs)) {
      return reply.status(403).send({ error: 'Forbidden — only services on this node may call friends' });
    }

    return relayToFriend(request, reply, parsed, { trustStoreDb, identityService });
  });
}

export const registerOutboundProxy = fp(outboundProxyPlugin, {
  name: 'outbound-proxy',
});

// Implementation details exposed for unit testing
export const _test = { proxyToPeer };
