import { FastifyInstance, FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import type { TrustStoreService } from '@/trust-store';
import type { NonceStore } from '@/crypto';
import { isPublicEndpoint, type ServiceConfig } from './service-config';
import { logAuthDecision } from './request-logger';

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
  /** Nonce store for replay protection (optional) */
  nonceStore?: NonceStore;
}

// Generic error to avoid leaking trust store state.
const FORBIDDEN_ERROR = {
  status: 403,
  code: 'FORBIDDEN',
  message: 'Access denied',
};

// Extend Fastify types
declare module 'fastify' {
  interface FastifyRequest {
    /** Authenticated peer information (after trust store lookup) */
    authenticatedPeer?: AuthenticatedPeer;
    /** Target service for this request */
    targetService?: ServiceConfig;
    /** True if the request is from a node owner (has full access) */
    isOwner?: boolean;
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
 * Returns the peer if trusted or owner, null otherwise.
 *
 * @complexity O(1) - indexed lookup
 */
async function findAuthorizedPeer(
  trustStore: TrustStoreService,
  publicKey: string
): Promise<Awaited<ReturnType<TrustStoreService['getPeerByPublicKey']>>> {
  const peer = await trustStore.getPeerByPublicKey(publicKey);

  if (!peer) {
    return null;
  }

  // Allow trusted peers and owners
  if (peer.status !== 'trusted' && peer.status !== 'owner') {
    return null;
  }

  return peer;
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
  const { trustStore, services, nonceStore } = options;

  fastify.decorateRequest('authenticatedPeer', undefined);
  fastify.decorateRequest('targetService', undefined);
  fastify.decorateRequest('isOwner', false);

  fastify.addHook('preHandler', async (request: FastifyRequest, reply: FastifyReply) => {
    const targetService = _findTargetService(request.url, services);

    if (targetService) {
      request.targetService = targetService;
    }

    if (shouldSkipAuth(request, targetService)) {
      logAuthDecision(request, 'skipped', 'public endpoint or auth not required');
      return;
    }

    if (!request.peer) {
      logAuthDecision(request, 'denied', 'missing signature');

      return reply.status(401).send({
        error: { code: 'AUTHENTICATION_REQUIRED', message: 'Request signature required' },
      });
    }

    // Check for replay attacks if nonce store is configured
    if (nonceStore) {
      const pathWithoutQuery = request.url.split('?')[0];
      const nonceKey = `${request.peer.timestamp}:${request.peer.publicKey}:${request.method}:${pathWithoutQuery}`;
      const isNew = nonceStore.check(nonceKey);

      if (!isNew) {
        logAuthDecision(request, 'denied', 'replay attack detected');

        return reply.status(FORBIDDEN_ERROR.status).send({
          error: { code: FORBIDDEN_ERROR.code, message: FORBIDDEN_ERROR.message },
        });
      }
    }

    const authorizedPeer = await findAuthorizedPeer(trustStore, request.peer.publicKey);

    if (!authorizedPeer) {
      logAuthDecision(request, 'denied', 'peer not trusted');
      return reply.status(FORBIDDEN_ERROR.status).send({
        error: { code: FORBIDDEN_ERROR.code, message: FORBIDDEN_ERROR.message },
      });
    }

    const isOwner = authorizedPeer.status === 'owner';
    request.isOwner = isOwner;

    // Owners bypass per-service permission checks
    if (!isOwner && targetService) {
      const canAccess = await trustStore.canAccessService(
        request.peer.publicKey,
        targetService.name
      );

      if (!canAccess) {
        logAuthDecision(request, 'denied', 'service access denied');
        return reply.status(FORBIDDEN_ERROR.status).send({
          error: { code: FORBIDDEN_ERROR.code, message: FORBIDDEN_ERROR.message },
        });
      }
    }

    trustStore.updateLastSeen(request.peer.publicKey).catch(() => {});

    request.authenticatedPeer = {
      nickname: authorizedPeer.nickname,
      publicKey: request.peer.publicKey,
      timestamp: request.peer.timestamp,
    };

    const reason = isOwner ? 'owner with full access' : 'trusted peer with service access';
    logAuthDecision(request, 'allowed', reason);
  });
};

/**
 * Find the service configuration for a given request path.
 * Matches the longest path prefix.
 *
 * @complexity O(n) where n is number of services
 */
function _findTargetService(path: string, services: ServiceConfig[]): ServiceConfig | undefined {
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
