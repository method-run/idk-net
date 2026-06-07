import Fastify, { type FastifyInstance } from 'fastify';
import proxy from '@fastify/http-proxy';
import fastifyStatic from '@fastify/static';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerAuthRoutes, type AuthDb } from './auth/routes.js';
import { createAuthMiddleware, createDualAuthMiddleware } from './auth/middleware.js';
import { registerIdentityRoutes } from './identity/routes.js';
import type { IdentityService } from './identity/service.js';
import type { ConnectivityLoop } from './identity/connectivity-loop.js';
import type { NotificationService } from './notification/service.js';
import { registerTrustStoreRoutes } from './trust-store/routes.js';
import { registerPeerRpcRoutes } from './peer-rpc/routes.js';
import type { TrustStoreDb } from './db/trust-store-db.js';
import { registerOutboundProxy } from './proxy/outbound.js';
import { registerInboundRouter } from './proxy/inbound.js';

/**
 * Configuration for building the gateway Fastify app.
 * Wires together auth, identity, trust store, proxy, and static file serving.
 * Provided by the entry point or test setup.
 *
 * @complexity N/A (data type)
 */
export interface GatewayOptions {
  staticDir: string;
  jwtSecret: string;
  authDb: AuthDb;
  identityService: IdentityService;
  trustStoreDb: TrustStoreDb;
  ownHashDomain: string;
  serviceMap: Record<string, string>;
  allowedInternalCidrs?: string[];
  /** When provided, the Fastify app binds with TLS using these PEM-encoded materials. */
  https?: { cert: string; key: string };
  /** Background Duck DNS refresh loop; routes use it to trigger out-of-band updates. */
  connectivityLoop?: ConnectivityLoop;
  /** Admin-managed SMTP service for outbound notifications. */
  notificationService?: NotificationService;
}

/**
 * Strip incoming x-peer-* headers to prevent spoofing, then inject
 * verified peer identity headers for authenticated peers.
 *
 * @complexity O(n) where n is number of headers
 */
function stripPeerHeaders(request: { headers: Record<string, unknown> }): void {
  for (const key of Object.keys(request.headers)) {
    if (key.startsWith('x-peer-')) {
      delete request.headers[key];
    }
  }
}

/**
 * Build the gateway Fastify app with auth, identity, trust store, static files, and proxy.
 * Factory function separating app construction from server startup.
 * Used by the entry point and tests.
 *
 * @complexity O(1)
 */
export function buildApp(options: GatewayOptions): FastifyInstance {
  // The FastifyInstance annotation widens the http|https overloads back into the
  // shared interface so downstream register/addHook/get calls type-check.
  const app: FastifyInstance = options.https
    ? Fastify({ https: { cert: options.https.cert, key: options.https.key } })
    : Fastify();

  app.register(cookie);
  app.register(jwt, { secret: options.jwtSecret });

  // Serve gateway admin client at /admin/
  app.register(fastifyStatic, {
    root: options.staticDir,
    prefix: '/admin/',
    wildcard: false,
  });

  // SPA fallback: serve index.html for /admin/* routes that don't match static files
  app.get('/admin/*', async (request, reply) => {
    return reply.sendFile('index.html', options.staticDir);
  });

  // Redirect root to admin UI
  app.get('/', async (request, reply) => {
    return reply.redirect('/admin/');
  });

  // Two proxy paths serve different traffic:
  //
  // 1. Outbound proxy (onRequest hook): Intercepts requests with Host: *.idknet
  //    from local services, signs them with Ed25519, and forwards to the peer's
  //    real endpoint. Skips requests to own hash domain.
  //
  // 2. Inbound router (onRequest hook): Catches requests with Host:
  //    <service>.<own-hash>.idknet, verifies peer signatures, and routes to
  //    the correct local service container with x-peer-* identity headers.
  //
  // 3. Service prefix proxies (/<service-name>): Local browser requests and
  //    gateway-proxied peer requests. Uses dual auth (peer signature OR JWT).
  //    Strips spoofed x-peer-* headers before auth, re-injects verified ones.
  app.register(registerOutboundProxy, {
    trustStoreDb: options.trustStoreDb,
    identityService: options.identityService,
    ownHashDomain: options.ownHashDomain,
  });

  app.register(registerInboundRouter, {
    ownHashDomain: options.ownHashDomain,
    serviceMap: options.serviceMap,
    trustStoreDb: options.trustStoreDb,
  });

  app.register(async function authPlugin(app) {
    await registerAuthRoutes(app, options.authDb, options.identityService);
  });

  app.register(async function identityPlugin(app) {
    await registerIdentityRoutes(
      app,
      options.identityService,
      options.trustStoreDb,
      options.connectivityLoop,
      options.notificationService,
    );
  });

  app.register(async function trustStorePlugin(app) {
    await registerTrustStoreRoutes(app, options.trustStoreDb, options.identityService, options.allowedInternalCidrs);
  });

  app.register(async function peerRpcPlugin(app) {
    await registerPeerRpcRoutes(app, options.trustStoreDb);
  });

  for (const [name, upstream] of Object.entries(options.serviceMap)) {
    app.register(async function serviceProxy(app) {
      const middleware = createDualAuthMiddleware(app, options.trustStoreDb);

      app.register(proxy, {
        upstream,
        prefix: `/${name}`,
        preHandler: async (request, reply) => {
          stripPeerHeaders(request);
          await middleware(request, reply);

          if (request.__verifiedPeer) {
            request.headers['x-peer-publickey'] = request.__verifiedPeer.publicKey;
            request.headers['x-peer-nickname'] = request.__verifiedPeer.nickname;
          }
        },
      });
    });
  }

  return app;
}
