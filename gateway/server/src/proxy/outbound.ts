import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import http from 'node:http';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { IdentityService } from '../identity/service.js';
import { createPinnedHttpRequest } from '../net/pinned-fetch.js';
import { primaryEndpoint } from '../crypto/contact-card.js';
import { NODE_LABEL, parseIdknetHost } from './idknet-host.js';
import { collectBody } from './body.js';
import { isInternalCaller } from '../internal-guard.js';

// The peer proxy carries real service responses (pages, media — not just the tiny
// handshake JSON pinned-fetch handles), so its ceilings are looser than that
// module's. But they must exist: without a timeout a silent/slow peer pins the
// handler open forever, and without a size cap a hostile peer can OOM the gateway.
const PROXY_TIMEOUT_MS = 30_000;
// A friend's node that is off or unreachable never answers the connect, and the
// person watching the page should not wait the full 30 s to learn that. A node that
// is on connects in well under a second, even across the internet.
const PROXY_CONNECT_TIMEOUT_MS = 5_000;
const PROXY_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

// Response headers we must NOT relay verbatim from a peer to the browser under our
// own origin: the standard hop-by-hop set (RFC 7230 §6.1), plus content-length
// (dropped so Fastify recomputes it from the Buffer we send — a stale length breaks
// the response) and set-cookie (a peer must not set cookies on the gateway's origin).
// Deliberate asymmetry with inbound's STRIP_RESPONSE_HEADERS: outbound KEEPS
// content-encoding because it forwards the peer's raw still-encoded bytes as-is,
// whereas inbound strips it after fetch() has already auto-decompressed.
const STRIP_PEER_RESPONSE_HEADERS = new Set([
  'transfer-encoding',
  'content-length',
  'connection',
  'keep-alive',
  'upgrade',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'set-cookie',
]);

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
  body: string | null;
  /** The friend's node CA (PEM): the call trusts only it. */
  nodeCaPem?: string;
  /** Peer's hash domain: the call asks for `node.<hash>.idknet` by name. */
  hashDomain?: string;
}

interface PeerResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

/**
 * Send a request to a peer's endpoint over raw http/https (so the custom Host
 * header survives — undici's fetch drops it) and buffer the response under a
 * timeout and a size cap. Rejects on network error, timeout, or oversize response.
 * Extracted from the proxy hook so the hook reads as resolve → sign → forward.
 *
 * @complexity O(n) where n is response size, plus the network round-trip
 */
function proxyToPeer(options: ProxyToPeerOptions): Promise<PeerResponse> {
  return new Promise<PeerResponse>((resolve, reject) => {
    const req = createPinnedHttpRequest({
      url: options.targetUrl,
      method: options.method,
      headers: options.headers,
      nodeCaPem: options.nodeCaPem,
      hashDomain: options.hashDomain,
    });

    const connectTimeoutMs = options.connectTimeoutMs ?? PROXY_CONNECT_TIMEOUT_MS;
    const timeoutMs = options.timeoutMs ?? PROXY_TIMEOUT_MS;

    // An unreachable peer fails fast; a slow peer that did connect gets the full time.
    const connectTimeout = setTimeout(() => {
      req.destroy(new Error(`peer did not connect within ${connectTimeoutMs}ms`));
    }, connectTimeoutMs);

    // A silent peer must not pin this handler open forever.
    const timeout = setTimeout(() => {
      req.destroy(new Error(`peer request timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const clearTimers = () => {
      clearTimeout(connectTimeout);
      clearTimeout(timeout);
    };

    req.on('socket', (socket) => {
      if (!socket.connecting) {
        clearTimeout(connectTimeout);
        return;
      }

      socket.once('connect', () => clearTimeout(connectTimeout));
    });

    req.on('response', (res) => {
      const chunks: Buffer[] = [];
      let total = 0;

      res.on('data', (chunk: Buffer) => {
        total += chunk.length;

        if (total > PROXY_MAX_RESPONSE_BYTES) {
          res.destroy(new Error(`peer response exceeded ${PROXY_MAX_RESPONSE_BYTES} bytes`));
          return;
        }

        chunks.push(chunk);
      });

      res.on('end', () => {
        clearTimers();
        resolve({ statusCode: res.statusCode ?? 502, headers: res.headers, body: Buffer.concat(chunks) });
      });

      res.on('error', (err) => {
        clearTimers();
        reject(err);
      });
    });

    req.on('error', (err) => {
      clearTimers();
      reject(err);
    });

    if (options.body) {
      req.write(options.body);
    }

    req.end();
  });
}

/**
 * Fastify plugin that intercepts requests with Host: *.idknet headers,
 * resolves the peer, signs the request, and proxies to the peer's real endpoint.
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

    // `node.<hash>.idknet` is the name for calls between nodes, never a service.
    if (parsed.service === NODE_LABEL) {
      return reply.status(404).send({ error: 'Not a service' });
    }

    const peer = await trustStoreDb.getPeerByHashDomain(parsed.hashDomain);

    if (!peer || peer.status !== 'trusted') {
      return reply.status(502).send({ error: 'Peer not found or not trusted' });
    }

    const endpoint = primaryEndpoint(peer);

    if (!endpoint) {
      return reply.status(502).send({ error: 'Peer has no endpoints' });
    }

    // Collect request body for non-GET/HEAD methods
    let body: string | null = null;

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      try {
        body = await collectBody(request.raw);
      } catch {
        return reply.status(413).send({ error: 'Request body too large' });
      }
    }

    const signedHeaders = await identityService.signRequest(request.method, request.url, body);

    const outboundHeaders: Record<string, string> = {
      Host: host,
      ...signedHeaders,
    };

    if (request.headers['content-type']) {
      outboundHeaders['Content-Type'] = request.headers['content-type'] as string;
    }

    // Use http/https.request instead of fetch so we can set the Host header.
    // Node.js fetch (undici) silently ignores custom Host headers.
    const targetUrl = new URL(`${endpoint}${request.url}`);
    const useHttps = targetUrl.protocol === 'https:';

    if (useHttps && !peer.nodeCaCertPem) {
      return reply.status(502).send({ error: 'Friend has no node CA on file' });
    }

    try {
      const peerResponse = await proxyToPeer({
        targetUrl,
        method: request.method,
        headers: outboundHeaders,
        body,
        nodeCaPem: peer.nodeCaCertPem ?? undefined,
        hashDomain: parsed.hashDomain,
      });

      reply.status(peerResponse.statusCode);

      // Send the raw Buffer — NOT a utf-8 string. Decoding to utf-8 destroyed any
      // non-text byte (images, media, gzip). Copy the peer's headers except the
      // hop-by-hop / rewritten set (see STRIP_PEER_RESPONSE_HEADERS); content-encoding
      // is intentionally kept so the still-encoded bytes forward as-is.
      for (const [key, value] of Object.entries(peerResponse.headers)) {
        if (!STRIP_PEER_RESPONSE_HEADERS.has(key.toLowerCase()) && value) {
          reply.header(key, value);
        }
      }

      return reply.send(peerResponse.body);
    } catch (err) {
      app.log.warn({ peer: peer.hashDomain, err }, 'outbound proxy: failed to reach peer');
      return reply.status(502).send({ error: 'Failed to reach peer' });
    }
  });
}

export const registerOutboundProxy = fp(outboundProxyPlugin, {
  name: 'outbound-proxy',
});

// Implementation details exposed for unit testing
export const _test = { proxyToPeer };
