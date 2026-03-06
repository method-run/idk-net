import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';

const IDKNET_SUFFIX = '.idknet';

interface InboundRouterOptions {
  ownHashDomain: string;
  serviceMap: Record<string, string>;
}

/**
 * Parse the service name and hash domain from an inbound .idknet Host header.
 * Only matches hosts with a service subdomain (e.g. guestbook.abcd1234.idknet).
 * Used by the inbound router to identify which local service to proxy to.
 *
 * @complexity O(1)
 */
function _parseInboundHost(host: string): { service: string; hashDomain: string } | null {
  const hostOnly = host.split(':')[0];

  if (!hostOnly.endsWith(IDKNET_SUFFIX)) return null;

  const withoutSuffix = hostOnly.slice(0, -IDKNET_SUFFIX.length);
  const parts = withoutSuffix.split('.');

  if (parts.length !== 2) return null;

  return { service: parts[0], hashDomain: parts[1] };
}

/**
 * Fastify plugin that routes inbound requests with Host: <service>.<own-hash>.idknet
 * to the correct local service container. Peer identity headers (x-peer-*) are
 * preserved from upstream dualAuthMiddleware.
 * Used by the gateway to handle incoming peer-to-service requests.
 *
 * @complexity O(1) per request plus network round-trip
 */
async function inboundRouterPlugin(app: FastifyInstance, options: InboundRouterOptions): Promise<void> {
  const { ownHashDomain, serviceMap } = options;

  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const host = request.headers.host;

    if (!host) return;

    const parsed = _parseInboundHost(host);

    if (!parsed) return;

    if (parsed.hashDomain !== ownHashDomain) return;

    const serviceUrl = serviceMap[parsed.service];

    if (!serviceUrl) {
      return reply.status(502).send({ error: `Unknown service: ${parsed.service}` });
    }

    // Forward the request to the local service
    const targetUrl = `${serviceUrl}${request.url}`;
    const outboundHeaders: Record<string, string> = {};

    if (request.headers['content-type']) {
      outboundHeaders['Content-Type'] = request.headers['content-type'] as string;
    }

    // Preserve peer identity headers from dualAuthMiddleware
    const peerPublicKey = request.headers['x-peer-publickey'] as string | undefined;
    const peerNickname = request.headers['x-peer-nickname'] as string | undefined;

    if (peerPublicKey) outboundHeaders['x-peer-publickey'] = peerPublicKey;

    if (peerNickname) outboundHeaders['x-peer-nickname'] = peerNickname;

    // Collect request body for non-GET/HEAD methods
    let body: string | null = null;

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const chunks: Buffer[] = [];

      for await (const chunk of request.raw) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }

      body = Buffer.concat(chunks).toString('utf-8');
    }

    try {
      const serviceResponse = await fetch(targetUrl, {
        method: request.method,
        headers: outboundHeaders,
        body,
      });

      reply.status(serviceResponse.status);

      for (const [key, value] of serviceResponse.headers.entries()) {
        if (key.toLowerCase() !== 'transfer-encoding') {
          reply.header(key, value);
        }
      }

      const responseBody = await serviceResponse.text();
      return reply.send(responseBody);
    } catch {
      return reply.status(502).send({ error: 'Failed to reach local service' });
    }
  });
}

export const registerInboundRouter = fp(inboundRouterPlugin, {
  name: 'inbound-router',
});

// Implementation details exposed for unit testing
export const _test = { parseInboundHost: _parseInboundHost };
