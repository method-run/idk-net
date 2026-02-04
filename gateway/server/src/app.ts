import Fastify from 'fastify';
import proxy from '@fastify/http-proxy';
import fastifyStatic from '@fastify/static';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerAuthRoutes, type AuthDb } from './auth/routes.js';
import { createAuthMiddleware } from './auth/middleware.js';
import { registerIdentityRoutes } from './identity/routes.js';
import type { IdentityService } from './identity/service.js';
import { registerTrustStoreRoutes } from './trust-store/routes.js';
import type { TrustStoreDb } from './db/trust-store-db.js';

export interface GatewayOptions {
  guestbookUrl: string;
  staticDir: string;
  jwtSecret: string;
  authDb: AuthDb;
  identityService: IdentityService;
  trustStoreDb: TrustStoreDb;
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

  app.register(fastifyStatic, {
    root: options.staticDir,
  });

  app.register(async function authPlugin(app) {
    await registerAuthRoutes(app, options.authDb);
  });

  app.register(async function identityPlugin(app) {
    await registerIdentityRoutes(app, options.identityService);
  });

  app.register(async function trustStorePlugin(app) {
    await registerTrustStoreRoutes(app, options.trustStoreDb);
  });

  app.register(async function protectedProxy(app) {
    const middleware = createAuthMiddleware(app);

    app.register(proxy, {
      upstream: options.guestbookUrl,
      prefix: '/guestbook',
      preHandler: middleware,
    });
  });

  return app;
}
