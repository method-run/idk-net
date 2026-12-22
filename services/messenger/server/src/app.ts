import Fastify, { type FastifyServerOptions } from 'fastify';
import fastifyStatic from '@fastify/static';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerMessengerRoutes, type MessengerRouteOptions } from './routes.js';
import type { MessengerDb } from './types.js';

// The page loads only its own files, and no other site may show it in a frame.
const CONTENT_SECURITY_POLICY = "default-src 'self'; frame-ancestors 'none'";

// Warnings and errors only: a line for each request would repeat the gateway's own lines.
const LOG_LEVEL = 'warn';

export interface MessengerOptions extends MessengerRouteOptions {
  jwtSecret: string;
  staticDir: string;
  messengerDb: MessengerDb;
  /** Fastify's logger. Defaults to warnings and errors on stdout. Tests turn it off. */
  logger?: FastifyServerOptions['logger'];
}

/**
 * Build the messenger Fastify app with JWT auth, API routes, and static files.
 * Keeps app construction apart from server startup.
 * Used by the entry point and tests.
 *
 * @complexity O(1)
 */
export function buildApp(options: MessengerOptions) {
  const app = Fastify({ logger: options.logger ?? { level: LOG_LEVEL }, disableRequestLogging: true });

  app.register(cookie);
  app.register(jwt, { secret: options.jwtSecret });

  app.register(fastifyStatic, {
    root: options.staticDir,
  });

  app.addHook('onSend', async (_request, reply) => {
    reply.header('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  });

  // A request error keeps its own status and text, such as 413 for a large body. Any other
  // error is logged, and the caller gets plain text: never a database message.
  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    if (error.statusCode && error.statusCode < 500) {
      return reply.status(error.statusCode).send({ error: error.message });
    }

    request.log.error({ err: error }, 'request failed');
    return reply.status(500).send({ error: 'The request failed' });
  });

  app.register(async function apiRoutes(app) {
    await registerMessengerRoutes(app, options.messengerDb, {
      friendMessengerUrlOverride: options.friendMessengerUrlOverride,
      gatewayUrl: options.gatewayUrl,
      gatewayIp: options.gatewayIp,
      now: options.now,
    });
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
