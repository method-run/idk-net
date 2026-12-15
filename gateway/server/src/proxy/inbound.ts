import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import { nodeSignatureHeaders, verifyNodeRequest } from '../crypto/verification.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import { nudgeCardDelivery } from '../identity/broadcast-card.js';
import { parseIdknetHost } from './idknet-host.js';
import { collectBody } from './body.js';

// Response headers we must not copy verbatim from the local service: hop-by-hop
// transfer-encoding, plus content-encoding/content-length which fetch() has
// already made stale by auto-decompressing the body.
const STRIP_RESPONSE_HEADERS = new Set(['transfer-encoding', 'content-encoding', 'content-length']);

interface ServiceResponse {
  status: number;
  headers: Headers;
  body: Buffer;
}

/**
 * Forward a request to a local service container and buffer its response as raw
 * bytes (so binary/media survive). Throws if the service is unreachable.
 * Extracted from the router hook so the hook reads as verify → forward → relay.
 *
 * @complexity O(n) where n is response size, plus one local round-trip
 */
async function forwardToService(
  url: string,
  method: string,
  headers: Record<string, string>,
  body: string | null,
): Promise<ServiceResponse> {
  const response = await fetch(url, { method, headers, body });

  return { status: response.status, headers: response.headers, body: Buffer.from(await response.arrayBuffer()) };
}

interface InboundRouterOptions {
  ownHashDomain: string;
  serviceMap: Record<string, string>;
  trustStoreDb: TrustStoreDb;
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

    const parsed = parseIdknetHost(host);

    // Inbound routing needs a service subdomain (svc.<hash>.idknet); a bare hash
    // isn't addressable to a local service.
    if (!parsed || !parsed.service) return;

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

    // Verify the friend's signatures from their outbound proxy
    const signatureHeader = request.headers['x-idk-signature'] as string | undefined;
    const publicKeyHeader = request.headers['x-idk-publickey'] as string | undefined;
    const outboundHeaders: Record<string, string> = {};

    if (signatureHeader && publicKeyHeader) {
      // Two signatures; the ML-DSA-87 key comes from the friend's card. An unknown key has
      // none on file, so its request fails here as unsigned.
      const peer = await trustStoreDb.getPeerByPublicKey(publicKeyHeader);
      const result = await verifyNodeRequest(request.method, request.url, body, nodeSignatureHeaders(request.headers), {
        ed25519PublicKey: publicKeyHeader,
        mldsaPublicKey: peer?.mldsaPublicKey ?? null,
      });

      if (!result.valid || !peer) {
        return reply
          .status(401)
          .send({ error: 'Invalid signature', reason: result.valid ? 'unknown_peer' : result.reason });
      }

      if (peer.status !== 'trusted') {
        return reply.status(403).send({ error: 'Peer not trusted', status: peer.status });
      }

      // The friend is online: if they wait for a retry of our card, send it soon. Not awaited,
      // so a slow database write never delays the friend's request.
      nudgeCardDelivery(trustStoreDb, peer).catch((err) => {
        request.log.warn({ err }, 'card delivery: nudge failed');
      });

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
      const serviceResponse = await forwardToService(targetUrl, request.method, outboundHeaders, body);

      reply.status(serviceResponse.status);

      // fetch() auto-decompresses the body, so the upstream content-encoding and
      // content-length no longer describe the bytes we forward; strip them (Fastify
      // sets the correct length). transfer-encoding is hop-by-hop. The body is raw
      // bytes, so binary/media responses survive byte-for-byte.
      for (const [key, value] of serviceResponse.headers.entries()) {
        if (!STRIP_RESPONSE_HEADERS.has(key.toLowerCase())) {
          reply.header(key, value);
        }
      }

      return reply.send(serviceResponse.body);
    } catch (err) {
      request.log.warn({ err }, 'inbound router: failed to reach local service');
      return reply.status(502).send({ error: 'Failed to reach local service' });
    }
  });
}

export const registerInboundRouter = fp(inboundRouterPlugin, {
  name: 'inbound-router',
});
