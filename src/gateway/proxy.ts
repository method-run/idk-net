import proxy from '@fastify/http-proxy';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { generatePeerJwt, createAuthorizationHeader, type PeerJwtPayload } from './jwt';
import { isPublicEndpoint, type ServiceConfig } from './service-config';

/**
 * Options for registering a service proxy.
 */
export interface ServiceProxyOptions {
  /** Service configuration */
  service: ServiceConfig;
}

/**
 * Register a proxy route for an external service.
 * Handles JWT injection for authenticated requests and
 * public endpoint bypass.
 *
 * @complexity O(1) per registration
 */
export async function registerServiceProxy(
  app: FastifyInstance,
  options: ServiceProxyOptions
): Promise<void> {
  const { service } = options;
  const { pathPrefix, internalUrl, authRequired, publicEndpoints } = service.routing;

  await app.register(proxy, {
    upstream: internalUrl,
    prefix: pathPrefix,
    // Rewrite the path to remove the prefix when forwarding
    rewritePrefix: '',
    // Custom handler to inject JWT for authenticated requests
    preHandler: async (request: FastifyRequest, _reply: FastifyReply) => {
      // Check if this is a public endpoint
      if (isPublicEndpoint(request.method, request.url, publicEndpoints)) {
        return; // No JWT needed for public endpoints
      }

      // If auth is not required for this service, skip JWT
      if (!authRequired) {
        return;
      }

      // If we have an authenticated peer, add JWT
      if (request.authenticatedPeer) {
        const payload: PeerJwtPayload = {
          peer: request.authenticatedPeer.nickname,
          publicKey: request.authenticatedPeer.publicKey,
          service: service.name,
        };

        const token = generatePeerJwt(app, payload);
        request.headers.authorization = createAuthorizationHeader(token);
      }
    },
    // Use the config to mark these routes appropriately
    replyOptions: {
      // Pass through backend errors as-is
      onError: (reply, _error) => {
        reply.status(502).send({
          error: {
            code: 'BACKEND_UNAVAILABLE',
            message: 'Backend service is unavailable',
            service: service.name,
          },
        });
      },
    },
  });
}

/**
 * Register proxy routes for multiple services.
 *
 * @complexity O(n) where n is number of services
 */
export async function registerAllServiceProxies(
  app: FastifyInstance,
  services: ServiceConfig[]
): Promise<void> {
  for (const service of services) {
    await registerServiceProxy(app, { service });
  }
}
