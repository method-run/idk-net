import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import http from 'node:http';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { IdentityService } from '../identity/service.js';
import { createPinnedHttpRequest } from '../net/pinned-fetch.js';
import { primaryEndpoint } from '../crypto/contact-card.js';
import { collectBody } from './body.js';

const IDKNET_SUFFIX = '.idknet';

// The peer proxy carries real service responses (pages, media — not just the tiny
// handshake JSON pinned-fetch handles), so its ceilings are looser than that
// module's. But they must exist: without a timeout a silent/slow peer pins the
// handler open forever, and without a size cap a hostile peer can OOM the gateway.
const PROXY_TIMEOUT_MS = 30_000;
const PROXY_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

interface OutboundProxyOptions {
  trustStoreDb: TrustStoreDb;
  identityService: IdentityService;
  ownHashDomain: string;
}

/**
 * Parse the hash domain from an .idknet Host header.
 * Handles both bare hash (abcd1234.idknet) and service subdomain (svc.abcd1234.idknet).
 * Used by the outbound proxy to identify the target peer.
 *
 * @complexity O(1)
 */
function _parseIdknetHost(host: string): { hashDomain: string; service?: string } | null {
  const hostOnly = host.split(':')[0];

  if (!hostOnly.endsWith(IDKNET_SUFFIX)) return null;

  const withoutSuffix = hostOnly.slice(0, -IDKNET_SUFFIX.length);
  const parts = withoutSuffix.split('.');

  if (parts.length === 1) {
    return { hashDomain: parts[0] };
  }

  if (parts.length === 2) {
    return { hashDomain: parts[1], service: parts[0] };
  }

  return null;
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
  const { trustStoreDb, identityService, ownHashDomain } = options;

  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const host = request.headers.host;

    if (!host) return;

    const parsed = _parseIdknetHost(host);

    if (!parsed) return;

    if (parsed.hashDomain === ownHashDomain) return;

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
    const expectedFingerprint = peer.tlsFingerprint ?? undefined;

    if (useHttps && !expectedFingerprint) {
      app.log.warn(
        { peer: peer.hashDomain },
        'peer endpoint is HTTPS but no TLS fingerprint stored — falling back to system CA validation',
      );
    }

    if (!useHttps && expectedFingerprint) {
      app.log.warn(
        { peer: peer.hashDomain },
        'peer has TLS fingerprint but endpoint is HTTP — using plain HTTP (insecure)',
      );
    }

    try {
      const peerResponse = await new Promise<{
        statusCode: number;
        headers: http.IncomingHttpHeaders;
        body: Buffer;
      }>((resolve, reject) => {
        const req = createPinnedHttpRequest({
          url: targetUrl,
          method: request.method,
          headers: outboundHeaders,
          tlsFingerprint: expectedFingerprint,
          onPinFailure: (err) => app.log.warn({ peer: peer.hashDomain, err }, 'TLS fingerprint pinning failed'),
        });

        // A silent peer must not pin this handler open forever.
        const timeout = setTimeout(() => {
          req.destroy(new Error(`peer request timed out after ${PROXY_TIMEOUT_MS}ms`));
        }, PROXY_TIMEOUT_MS);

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
            clearTimeout(timeout);
            resolve({ statusCode: res.statusCode ?? 502, headers: res.headers, body: Buffer.concat(chunks) });
          });

          res.on('error', (err) => {
            clearTimeout(timeout);
            reject(err);
          });
        });

        req.on('error', (err) => {
          clearTimeout(timeout);
          reject(err);
        });

        if (body) {
          req.write(body);
        }

        req.end();
      });

      reply.status(peerResponse.statusCode);

      // Send the raw Buffer — NOT a utf-8 string. Decoding to utf-8 destroyed any
      // non-text byte (images, media, gzip). We forward the peer's headers, but:
      //  - drop hop-by-hop transfer-encoding;
      //  - drop content-length and let Fastify set it from the Buffer we send
      //    (avoids a stale/mismatched length);
      //  - KEEP content-encoding — the bytes are still encoded, forwarded as-is.
      for (const [key, value] of Object.entries(peerResponse.headers)) {
        const lower = key.toLowerCase();

        if (lower !== 'transfer-encoding' && lower !== 'content-length' && value) {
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
export const _test = { parseIdknetHost: _parseIdknetHost };
