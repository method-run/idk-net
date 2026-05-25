import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import http from 'node:http';
import https from 'node:https';
import type { TLSSocket } from 'node:tls';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { IdentityService } from '../identity/service.js';
import { verifyPinnedFingerprint } from '../crypto/tls-cert.js';
import { collectBody } from './body.js';

const IDKNET_SUFFIX = '.idknet';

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

    const endpoint = peer.endpoints[0];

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
    const transport = useHttps ? https : http;
    const defaultPort = useHttps ? 443 : 80;
    const expectedFingerprint = peer.tlsFingerprint;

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

    const requestOptions: https.RequestOptions = {
      hostname: targetUrl.hostname,
      port: targetUrl.port || defaultPort,
      path: targetUrl.pathname + targetUrl.search,
      method: request.method,
      headers: outboundHeaders,
    };

    // Pinning: skip CA chain + hostname checks; we verify the leaf fingerprint after handshake.
    if (useHttps && expectedFingerprint) {
      requestOptions.rejectUnauthorized = false;
      requestOptions.checkServerIdentity = () => undefined;
    }

    try {
      const peerResponse = await new Promise<http.IncomingMessage>((resolve, reject) => {
        const req = transport.request(requestOptions, resolve);

        if (useHttps && expectedFingerprint) {
          req.on('socket', (socket) => {
            socket.once('secureConnect', () => {
              try {
                verifyPinnedFingerprint(socket as TLSSocket, expectedFingerprint);
              } catch (err) {
                app.log.warn({ peer: peer.hashDomain, err }, 'TLS fingerprint pinning failed');
                req.destroy(err as Error);
              }
            });
          });
        }

        req.on('error', reject);

        if (body) {
          req.write(body);
        }

        req.end();
      });

      reply.status(peerResponse.statusCode ?? 502);

      for (const [key, value] of Object.entries(peerResponse.headers)) {
        if (key.toLowerCase() !== 'transfer-encoding' && value) {
          reply.header(key, value);
        }
      }

      const chunks: Buffer[] = [];

      for await (const chunk of peerResponse) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }

      const responseBody = Buffer.concat(chunks).toString('utf-8');
      return reply.send(responseBody);
    } catch {
      return reply.status(502).send({ error: 'Failed to reach peer' });
    }
  });
}

export const registerOutboundProxy = fp(outboundProxyPlugin, {
  name: 'outbound-proxy',
});

// Implementation details exposed for unit testing
export const _test = { parseIdknetHost: _parseIdknetHost };
