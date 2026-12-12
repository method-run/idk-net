import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerEntryRoutes, type GuestbookDb } from './routes.js';

export interface GuestbookOptions {
  jwtSecret: string;
  staticDir: string;
  guestbookDb: GuestbookDb;
  /** Override peer guestbook URL for testing. In production, DNS resolves .idknet domains. */
  peerGuestbookUrlOverride?: string;
  /** The gateway's address on the Docker network. Defaults to http://gateway:8080. */
  gatewayUrl?: string;
}

/**
 * Build the guestbook Fastify app with JWT auth, API routes, and static files.
 * Factory function separating app construction from server startup.
 * Used by the entry point and tests.
 *
 * @complexity O(1)
 */
export function buildApp(options: GuestbookOptions) {
  const app = Fastify();

  app.register(cookie);
  app.register(jwt, { secret: options.jwtSecret });

  app.register(fastifyStatic, {
    root: options.staticDir,
  });

  app.register(async function apiRoutes(app) {
    await registerEntryRoutes(app, options.guestbookDb, options.peerGuestbookUrlOverride, options.gatewayUrl);
  });

  // SPA fallback: serve index.html for client-side routes
  app.setNotFoundHandler(async (request, reply) => {
    if (request.method === 'GET') {
      return reply.sendFile('index.html', options.staticDir);
    }

    return reply.status(404).send({ error: 'Not found' });
  });

  return app;
}
