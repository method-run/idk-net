import type { FastifyInstance } from 'fastify';
import { hashPassword, verifyPassword } from './password.js';

// Cookie name for the session JWT token.
const SESSION_COOKIE = 'idk_session';

// Session duration: 7 days in seconds.
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

export interface AuthDb {
  getCredentials(): Promise<{ username: string; passwordHash: string } | null>;
  createCredentials(username: string, passwordHash: string): Promise<void>;
}

/**
 * Register authentication routes on the Fastify instance.
 * Handles first-boot setup, login/logout, and session status.
 * Used by buildApp to mount auth endpoints before proxy routes.
 *
 * @complexity O(1) per route registration
 */
export async function registerAuthRoutes(app: FastifyInstance, db: AuthDb): Promise<void> {
  app.get('/auth/status', async (request, reply) => {
    const credentials = await db.getCredentials();
    const setup = credentials !== null;
    let loggedIn = false;

    if (setup) {
      try {
        const cookie = request.cookies[SESSION_COOKIE];

        if (cookie) {
          app.jwt.verify(cookie);
          loggedIn = true;
        }
      } catch {
        // Invalid or expired token
      }
    }

    return { setup, loggedIn };
  });

  app.post('/auth/setup', async (request, reply) => {
    const existing = await db.getCredentials();

    if (existing) {
      return reply.status(409).send({ error: 'Already set up' });
    }

    const { password } = request.body as { password: string };
    const passwordHash = await hashPassword(password);
    await db.createCredentials('owner', passwordHash);

    return { ok: true };
  });

  app.post('/auth/login', async (request, reply) => {
    const credentials = await db.getCredentials();

    if (!credentials) {
      return reply.status(401).send({ error: 'Not set up' });
    }

    const { password } = request.body as { password: string };
    const valid = await verifyPassword(password, credentials.passwordHash);

    if (!valid) {
      return reply.status(401).send({ error: 'Invalid password' });
    }

    const token = app.jwt.sign(
      { username: credentials.username },
      { expiresIn: '7d' },
    );

    reply.setCookie(SESSION_COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      maxAge: SESSION_MAX_AGE_SECONDS,
    });

    return { ok: true };
  });

  app.post('/auth/logout', async (_request, reply) => {
    reply.clearCookie(SESSION_COOKIE, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
    });

    return { ok: true };
  });
}
