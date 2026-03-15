import Fastify from 'fastify';
import proxy from '@fastify/http-proxy';
import fastifyStatic from '@fastify/static';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerAuthRoutes, type AuthDb } from './auth/routes.js';
import { createAuthMiddleware, createDualAuthMiddleware } from './auth/middleware.js';
import { registerIdentityRoutes } from './identity/routes.js';
import type { IdentityService } from './identity/service.js';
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
  guestbookUrl: string;
  staticDir: string;
  jwtSecret: string;
  authDb: AuthDb;
  identityService: IdentityService;
  trustStoreDb: TrustStoreDb;
  ownHashDomain: string;
  serviceMap: Record<string, string>;
  allowedInternalCidrs?: string[];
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
export function buildApp(options: GatewayOptions) {
  const app = Fastify();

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
  // 3. Protected prefix proxy (/guestbook): Local browser requests and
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
    await registerAuthRoutes(app, options.authDb);
  });

  app.register(async function identityPlugin(app) {
    await registerIdentityRoutes(app, options.identityService);
  });

  app.register(async function trustStorePlugin(app) {
    await registerTrustStoreRoutes(app, options.trustStoreDb, options.identityService, options.allowedInternalCidrs);
  });

  app.register(async function peerRpcPlugin(app) {
    await registerPeerRpcRoutes(app, options.trustStoreDb);
  });

  app.register(async function protectedProxy(app) {
    const middleware = createDualAuthMiddleware(app, options.trustStoreDb);

    app.register(proxy, {
      upstream: options.guestbookUrl,
      prefix: '/guestbook',
      preHandler: async (request, reply) => {
        // Strip spoofed peer headers before auth
        stripPeerHeaders(request);
        await middleware(request, reply);

        // Inject verified peer identity headers for downstream services
        if (request.__verifiedPeer) {
          request.headers['x-peer-publickey'] = request.__verifiedPeer.publicKey;
          request.headers['x-peer-nickname'] = request.__verifiedPeer.nickname;
        }
      },
    });
  });

  return app;
}
