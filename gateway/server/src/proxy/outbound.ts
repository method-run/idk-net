import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { IdentityService } from '../identity/service.js';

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
 * @complexity O(1) per request plus network round-trip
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
      const chunks: Buffer[] = [];

      for await (const chunk of request.raw) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }

      body = Buffer.concat(chunks).toString('utf-8');
    }

    const signedHeaders = await identityService.signRequest(request.method, request.url, body);

    const outboundHeaders: Record<string, string> = {
      Host: host,
      ...signedHeaders,
    };

    if (request.headers['content-type']) {
      outboundHeaders['Content-Type'] = request.headers['content-type'] as string;
    }

    const targetUrl = `${endpoint}${request.url}`;

    try {
      const peerResponse = await fetch(targetUrl, {
        method: request.method,
        headers: outboundHeaders,
        body,
      });

      reply.status(peerResponse.status);

      for (const [key, value] of peerResponse.headers.entries()) {
        if (key.toLowerCase() !== 'transfer-encoding') {
          reply.header(key, value);
        }
      }

      const responseBody = await peerResponse.text();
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
