import Fastify, { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { signatureVerificationPlugin, createNonceStore } from '@/crypto';
import type { TrustStoreService } from '@/trust-store';
import { loadServiceConfigs, type ServiceConfig } from './service-config';
import { gatewayAuthMiddleware } from './auth-middleware';
import { registerJwt } from './jwt';
import { registerServiceProxy } from './proxy';
import { requestLogger } from './request-logger';

// 1MB - protects against memory exhaustion from oversized request bodies.
const REQUEST_BODY_LIMIT_BYTES = 1048576;

/**
 * Create a handler for public endpoints that proxies without JWT.
 *
 * @complexity O(1) per request
 */
function createPublicEndpointHandler(service: ServiceConfig) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const backendUrl = new URL(
      request.url.replace(service.routing.pathPrefix, ''),
      service.routing.internalUrl
    );

    const clientIp = request.ip;
    const existingForwardedFor = request.headers['x-forwarded-for'];
    const forwardedFor = existingForwardedFor ? `${existingForwardedFor}, ${clientIp}` : clientIp;

    try {
      const response = await fetch(backendUrl.toString(), {
        method: request.method,
        headers: {
          'content-type': request.headers['content-type'] ?? 'application/json',
          'x-forwarded-for': forwardedFor,
          'x-forwarded-proto': request.protocol,
          'x-forwarded-host': request.hostname,
        },
      });

      const contentType = response.headers.get('content-type') ?? '';

      if (contentType.includes('application/json')) {
        const data = await response.json();
        return reply.status(response.status).send(data);
      }

      const text = await response.text();
      return reply.status(response.status).send(text);
    } catch {
      return reply.status(502).send({
        error: {
          code: 'BACKEND_UNAVAILABLE',
          message: 'Backend service is unavailable',
        },
      });
    }
  };
}

/**
 * Options for creating a gateway instance.
 */
export interface CreateGatewayOptions {
  /** Trust store service for peer lookup */
  trustStore: TrustStoreService;
  /** JWT secret for signing tokens */
  jwtSecret: string;
  /** JWT expiration in seconds */
  jwtExpiresInSeconds?: number;
  /** Directory containing service configs */
  configDir?: string;
  /** Pre-loaded service configs (overrides configDir) */
  services?: ServiceConfig[];
  /** Enable request logging */
  logger?: boolean;
  /** Enable replay attack protection (defaults to true) */
  enableReplayProtection?: boolean;
}

/**
 * Create a fully configured gateway instance.
 * Wires together signature verification, trust store auth,
 * JWT generation, and service proxying.
 *
 * @complexity O(n) where n is number of services
 */
export async function createGateway(options: CreateGatewayOptions): Promise<FastifyInstance> {
  const {
    trustStore,
    jwtSecret,
    jwtExpiresInSeconds = 60,
    configDir,
    services: preloadedServices,
    logger = false,
    enableReplayProtection = true,
  } = options;

  // Load service configs from disk if not provided
  const services = preloadedServices ?? (configDir ? await loadServiceConfigs(configDir) : []);

  // Create nonce store for replay protection
  const nonceStore = enableReplayProtection ? createNonceStore() : undefined;

  // Create Fastify instance
  const app = Fastify({ logger, bodyLimit: REQUEST_BODY_LIMIT_BYTES });

  // Register request logger (adds request IDs and structured logging)
  await app.register(requestLogger);

  // Register JWT plugin (needed for token generation)
  await registerJwt(app, {
    secret: jwtSecret,
    expiresInSeconds: jwtExpiresInSeconds,
  });

  // Register signature verification plugin
  await app.register(signatureVerificationPlugin);

  // Register gateway auth middleware
  await app.register(gatewayAuthMiddleware, {
    trustStore,
    services,
    nonceStore,
  });

  // Register proxy routes for each service
  for (const service of services) {
    // Register public endpoints with auth bypass
    for (const publicEndpoint of service.routing.publicEndpoints) {
      const [method, path] = publicEndpoint.split(' ');
      const methodLower = method.toLowerCase() as 'get' | 'post' | 'put' | 'delete';

      app[methodLower](
        path,
        { config: { skipSignatureVerification: true, skipGatewayAuth: true } },
        createPublicEndpointHandler(service)
      );
    }

    await registerServiceProxy(app, { service });
  }

  // Health check endpoint (always public)
  app.get(
    '/health',
    { config: { skipSignatureVerification: true, skipGatewayAuth: true } },
    async () => {
      return { status: 'ok', gateway: true };
    }
  );

  return app;
}
