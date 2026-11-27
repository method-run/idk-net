import type { FastifyInstance, FastifyReply } from 'fastify';
import { hashPassword, verifyPassword } from './password.js';
import { authenticateSession } from './middleware.js';
import { SESSION_COOKIE } from '../constants.js';
import type { IdentityService } from '../identity/service.js';

// Session duration: 7 days in seconds.
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

export interface AuthDb {
  getCredentials(): Promise<{ username: string; passwordHash: string } | null>;
  createCredentials(username: string, passwordHash: string): Promise<void>;
  updatePassword(passwordHash: string): Promise<void>;
}

/**
 * Register authentication routes on the Fastify instance.
 * Handles first-boot setup, login/logout, and session status.
 * Used by buildApp to mount auth endpoints before proxy routes.
 *
 * @complexity O(1) per route registration
 */
export async function registerAuthRoutes(
  app: FastifyInstance,
  db: AuthDb,
  identityService: IdentityService,
): Promise<void> {

  function setSessionCookie(reply: FastifyReply, username: string) {
    const token = app.jwt.sign({ username }, { expiresIn: '7d' });
    reply.setCookie(SESSION_COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
  }

  app.get('/auth/status', async (request) => {
    const credentials = await db.getCredentials();
    const setup = credentials !== null;
    const loggedIn = setup && authenticateSession(app, request);
    // The app uses the scope to pick its screen: a password session ('admin')
    // gets the full dashboard, a trusted-device session ('device') gets the road
    // screen. A password session sets no scope claim, so it reads as 'admin'.
    const scope = loggedIn ? (request.user.scope ?? 'admin') : null;

    return { setup, loggedIn, scope };
  });

  app.post('/auth/setup', async (request, reply) => {
    const existing = await db.getCredentials();

    if (existing) {
      return reply.status(409).send({ error: 'Already set up' });
    }

    const { password, nickname } = request.body as { password: string; nickname?: string };

    // Match the change-password rule: an owner credential is the keys to the node.
    if (!password || password.length < 8) {
      return reply.status(400).send({ error: 'Password must be at least 8 characters' });
    }

    const passwordHash = await hashPassword(password);
    await db.createCredentials('owner', passwordHash);

    if (nickname?.trim()) {
      await identityService.updateNickname(nickname.trim());
    }

    // Auto-login so the admin isn't bounced back to /login after their fresh setup.
    setSessionCookie(reply, 'owner');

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

    setSessionCookie(reply, credentials.username);

    return { ok: true };
  });

  app.put('/auth/password', async (request, reply) => {
    // Require an existing session — only the current owner can change the password.
    if (!authenticateSession(app, request)) {
      return reply.status(401).send({ error: 'Unauthorized' });
    }

    const { password } = (request.body ?? {}) as { password?: string };

    if (!password || password.length < 8) {
      return reply.status(400).send({ error: 'Password must be at least 8 characters' });
    }

    const passwordHash = await hashPassword(password);
    await db.updatePassword(passwordHash);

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
