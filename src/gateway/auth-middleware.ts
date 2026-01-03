import { FastifyInstance, FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import type { TrustStoreService } from '@/trust-store';
import { isPublicEndpoint, type ServiceConfig } from './service-config';

/**
 * Extended peer information after trust store lookup.
 */
export interface AuthenticatedPeer {
  /** Peer's nickname from trust store */
  nickname: string;
  /** Formatted public key (ed25519:...) */
  publicKey: string;
  /** Unix timestamp when the request was signed */
  timestamp: number;
}

/**
 * Route-level configuration for gateway auth.
 */
export interface GatewayAuthConfig {
  /** Skip all gateway auth (signature + trust store) for this route */
  skipGatewayAuth?: boolean;
  /** The service this route belongs to (for permission checks) */
  serviceName?: string;
}

/**
 * Plugin options.
 */
export interface GatewayAuthMiddlewareOptions {
  /** Trust store service for peer lookup and permission checks */
  trustStore: TrustStoreService;
  /** Loaded service configurations */
  services: ServiceConfig[];
}

// Maps auth failure reasons to HTTP error responses.
const ERROR_MAP: Record<string, { status: number; code: string; message: string }> = {
  unknown_peer: {
    status: 403,
    code: 'UNKNOWN_PEER',
    message: 'Peer not found in trust store',
  },
  peer_not_trusted: {
    status: 403,
    code: 'PEER_NOT_TRUSTED',
    message: 'Peer is not trusted',
  },
  service_denied: {
    status: 403,
    code: 'SERVICE_ACCESS_DENIED',
    message: 'Peer does not have access to this service',
  },
};

// Extend Fastify types
declare module 'fastify' {
  interface FastifyRequest {
    /** Authenticated peer information (after trust store lookup) */
    authenticatedPeer?: AuthenticatedPeer;
    /** Target service for this request */
    targetService?: ServiceConfig;
  }

  interface FastifyContextConfig {
    /** Skip gateway auth for this route */
    skipGatewayAuth?: boolean;
    /** Service name for permission checks */
    serviceName?: string;
  }
}

/**
 * Check if authentication should be skipped for this request.
 *
 * @complexity O(n) where n is public endpoints
 */
function shouldSkipAuth(
  request: FastifyRequest,
  targetService: ServiceConfig | undefined
): boolean {
  const config = request.routeOptions.config as GatewayAuthConfig | undefined;

  if (config?.skipGatewayAuth) {
    return true;
  }

  if (!targetService) {
    return false;
  }

  if (isPublicEndpoint(request.method, request.url, targetService.routing.publicEndpoints)) {
    return true;
  }

  if (!targetService.routing.authRequired) {
    return true;
  }

  return false;
}

/**
 * Look up peer in trust store and validate status.
 * Returns error key if validation fails, null if valid.
 *
 * @complexity O(1) - indexed lookup
 */
async function validatePeerTrust(
  trustStore: TrustStoreService,
  publicKey: string
): Promise<{ errorKey: string } | { peer: Awaited<ReturnType<TrustStoreService['getPeerByPublicKey']>> }> {
  const peer = await trustStore.getPeerByPublicKey(publicKey);

  if (!peer) {
    return { errorKey: 'unknown_peer' };
  }

  if (peer.status !== 'trusted') {
    return { errorKey: 'peer_not_trusted' };
  }

  return { peer };
}

/**
 * Gateway authentication middleware.
 * Runs after signature verification to check trust store and permissions.
 *
 * @complexity O(1) per request (indexed lookups)
 */
const gatewayAuthMiddlewareImpl: FastifyPluginAsync<GatewayAuthMiddlewareOptions> = async (
  fastify: FastifyInstance,
  options: GatewayAuthMiddlewareOptions
) => {
  const { trustStore, services } = options;

  fastify.decorateRequest('authenticatedPeer', undefined);
  fastify.decorateRequest('targetService', undefined);

  fastify.addHook('preHandler', async (request: FastifyRequest, reply: FastifyReply) => {
    const targetService = findTargetService(request.url, services);

    if (targetService) {
      request.targetService = targetService;
    }

    if (shouldSkipAuth(request, targetService)) {
      return;
    }

    if (!request.peer) {
      return reply.status(401).send({
        error: { code: 'AUTHENTICATION_REQUIRED', message: 'Request signature required' },
      });
    }

    const trustResult = await validatePeerTrust(trustStore, request.peer.publicKey);

    if ('errorKey' in trustResult) {
      const error = ERROR_MAP[trustResult.errorKey];
      return reply.status(error.status).send({ error: { code: error.code, message: error.message } });
    }

    if (targetService) {
      const canAccess = await trustStore.canAccessService(request.peer.publicKey, targetService.name);

      if (!canAccess) {
        const error = ERROR_MAP.service_denied;
        return reply.status(error.status).send({
          error: { code: error.code, message: `${error.message}: ${targetService.name}` },
        });
      }
    }

    // Fire and forget - best effort
    trustStore.updateLastSeen(request.peer.publicKey).catch(() => {});

    request.authenticatedPeer = {
      nickname: trustResult.peer!.nickname,
      publicKey: request.peer.publicKey,
      timestamp: request.peer.timestamp,
    };
  });
};

/**
 * Find the service configuration for a given request path.
 * Matches the longest path prefix.
 *
 * @complexity O(n) where n is number of services
 */
function findTargetService(path: string, services: ServiceConfig[]): ServiceConfig | undefined {
  // Sort by path prefix length (longest first)
  const sorted = [...services].sort(
    (a, b) => b.routing.pathPrefix.length - a.routing.pathPrefix.length
  );

  for (const service of sorted) {
    if (path.startsWith(service.routing.pathPrefix)) {
      return service;
    }
  }

  return undefined;
}

/**
 * Gateway auth middleware wrapped with fastify-plugin for encapsulation.
 *
 * @complexity O(1) per request
 */
export const gatewayAuthMiddleware = fp(gatewayAuthMiddlewareImpl, {
  name: 'gateway-auth',
  fastify: '5.x',
  dependencies: ['signature-verification'],
});
