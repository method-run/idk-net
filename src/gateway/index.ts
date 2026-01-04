/**
 * Auth Gateway module.
 *
 * Provides reverse proxy functionality with peer authentication,
 * trust store integration, and JWT generation for backend services.
 *
 * @module
 */

export {
  loadServiceConfigs,
  isPublicEndpoint,
  findServiceForPath,
  type ServiceConfig,
  type ServiceRouting,
} from './service-config';

export {
  gatewayAuthMiddleware,
  type AuthenticatedPeer,
  type GatewayAuthConfig,
  type GatewayAuthMiddlewareOptions,
} from './auth-middleware';

export {
  registerJwt,
  generatePeerJwt,
  createAuthorizationHeader,
  type PeerJwtPayload,
  type JwtOptions,
} from './jwt';

export { registerServiceProxy, registerAllServiceProxies, type ServiceProxyOptions } from './proxy';

export {
  requestLogger,
  logAuthDecision,
  type RequestLogEntry,
  type AuthDecisionLogEntry,
} from './request-logger';

export { createGateway, type CreateGatewayOptions } from './create-gateway';
