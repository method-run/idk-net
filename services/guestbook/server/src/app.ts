import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerEntryRoutes, type GuestbookDb } from './routes.js';
import type { TrustClient } from './trust-client.js';

export interface GuestbookOptions {
  jwtSecret: string;
  staticDir: string;
  guestbookDb: GuestbookDb;
  trustClient?: TrustClient;
}

// Symbol for storing raw body on request (avoids property conflicts).
export const RAW_BODY = Symbol('rawBody');

declare module 'fastify' {
  interface FastifyRequest {
    [RAW_BODY]?: string;
  }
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

  // Custom JSON parser that preserves raw body for signature verification.
  // The raw body is stored on request[RAW_BODY] before parsing.
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string' },
    (request, payload, done) => {
      request[RAW_BODY] = payload as string;

      try {
        const parsed = payload ? JSON.parse(payload as string) : undefined;
        done(null, parsed);
      } catch (err) {
        done(err as Error, undefined);
      }
    }
  );

  app.register(fastifyStatic, {
    root: options.staticDir,
  });

  app.register(async function apiRoutes(app) {
    await registerEntryRoutes(app, options.guestbookDb, options.trustClient ?? null);
  });

  return app;
}
