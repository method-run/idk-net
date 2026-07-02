import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import { verifySignature } from '../crypto/verification.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import { collectBody } from './body.js';

const IDKNET_SUFFIX = '.idknet';

// Response headers we must not copy verbatim from the local service: hop-by-hop
// transfer-encoding, plus content-encoding/content-length which fetch() has
// already made stale by auto-decompressing the body.
const STRIP_RESPONSE_HEADERS = new Set(['transfer-encoding', 'content-encoding', 'content-length']);

interface InboundRouterOptions {
  ownHashDomain: string;
  serviceMap: Record<string, string>;
  trustStoreDb: TrustStoreDb;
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
 * to the correct local service container. Verifies Ed25519 peer signatures and
 * injects x-peer-* identity headers for downstream services.
 * Used by the gateway to handle incoming peer-to-service requests.
 *
 * @complexity O(n) per request where n is body length, plus network round-trip
 */
async function inboundRouterPlugin(app: FastifyInstance, options: InboundRouterOptions): Promise<void> {
  const { ownHashDomain, serviceMap, trustStoreDb } = options;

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

    // Collect request body for non-GET/HEAD methods (needed for both
    // signature verification and forwarding to the local service)
    let body: string | null = null;

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      try {
        body = await collectBody(request.raw);
      } catch {
        return reply.status(413).send({ error: 'Request body too large' });
      }
    }

    // Verify Ed25519 peer signature from the outbound proxy
    const signatureHeader = request.headers['x-idk-signature'] as string | undefined;
    const publicKeyHeader = request.headers['x-idk-publickey'] as string | undefined;
    const outboundHeaders: Record<string, string> = {};

    if (signatureHeader && publicKeyHeader) {
      const result = await verifySignature(
        request.method,
        request.url,
        body,
        signatureHeader,
        publicKeyHeader,
      );

      if (!result.valid) {
        return reply.status(401).send({ error: 'Invalid signature', reason: result.reason });
      }

      const peer = await trustStoreDb.getPeerByPublicKey(publicKeyHeader);

      if (!peer) {
        return reply.status(403).send({ error: 'Unknown peer' });
      }

      if (peer.status !== 'trusted') {
        return reply.status(403).send({ error: 'Peer not trusted', status: peer.status });
      }

      outboundHeaders['x-peer-publickey'] = publicKeyHeader;
      outboundHeaders['x-peer-nickname'] = peer.nickname;
    } else {
      return reply.status(401).send({ error: 'Missing peer signature' });
    }

    if (request.headers['content-type']) {
      outboundHeaders['Content-Type'] = request.headers['content-type'] as string;
    }

    // Forward the request to the local service
    const targetUrl = `${serviceUrl}${request.url}`;

    try {
      const serviceResponse = await fetch(targetUrl, {
        method: request.method,
        headers: outboundHeaders,
        body,
      });

      reply.status(serviceResponse.status);

      // fetch() auto-decompresses the body, so the upstream content-encoding and
      // content-length no longer describe the bytes we forward; strip them (Fastify
      // sets the correct length). transfer-encoding is hop-by-hop. Send the raw
      // Buffer, not .text(), so binary/media responses survive byte-for-byte.
      for (const [key, value] of serviceResponse.headers.entries()) {
        if (!STRIP_RESPONSE_HEADERS.has(key.toLowerCase())) {
          reply.header(key, value);
        }
      }

      const responseBody = Buffer.from(await serviceResponse.arrayBuffer());
      return reply.send(responseBody);
    } catch (err) {
      request.log.warn({ err }, 'inbound router: failed to reach local service');
      return reply.status(502).send({ error: 'Failed to reach local service' });
    }
  });
}

export const registerInboundRouter = fp(inboundRouterPlugin, {
  name: 'inbound-router',
});

// Implementation details exposed for unit testing
export const _test = { parseInboundHost: _parseInboundHost };
