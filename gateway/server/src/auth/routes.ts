import type { FastifyInstance, FastifyReply } from 'fastify';
import { hashPassword, verifyPassword } from './password.js';
import { authenticatePasswordSession, authenticateSession } from './middleware.js';
import { SESSION_COOKIE } from '../constants.js';
import type { IdentityService } from '../identity/service.js';
import { createLoginLimiter, type LoginLimiter } from './login-limiter.js';

// Session duration: 7 days in seconds.
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const NOT_A_TUNNEL_DEVICE =
  'This device is not on your tunnel now. Add it again in Settings, or sign in on your home network.';

export interface AuthRouteOptions {
  /** Tests inject a limiter with their own clock. */
  loginLimiter?: LoginLimiter;
}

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
  options: AuthRouteOptions = {},
): Promise<void> {
  const loginLimiter = options.loginLimiter ?? createLoginLimiter();

  function setSessionCookie(
    reply: FastifyReply,
    username: string,
    /** The tunnel device you signed in through. The session then works only through its tunnel. */
    tunnelDeviceId?: string,
  ) {
    const token = app.jwt.sign(tunnelDeviceId ? { username, tunnelDeviceId } : { username }, { expiresIn: '7d' });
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

    // Auto-login so the admin isn't bounced back to /login after their fresh setup. Every
    // password cookie made on the tunnel is tied to its device, this one too.
    setSessionCookie(reply, 'owner', request.tunnelDevice?.id);

    return { ok: true };
  });

  app.post('/auth/login', async (request, reply) => {
    // Too many wrong passwords from this address: say how long to wait, and do
    // not check the password at all, so a guesser learns nothing from timing.
    const retryAfterMs = loginLimiter.retryAfterMs(request.ip);

    if (retryAfterMs > 0) {
      const minutes = Math.ceil(retryAfterMs / 60_000);
      reply.header('Retry-After', String(Math.ceil(retryAfterMs / 1000)));

      return reply.status(429).send({
        error: `Too many attempts. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
      });
    }

    // On the tunnel, but from an address with no active device: a device you just revoked,
    // before the tunnel drops it, or a failed lookup. A cookie made now would be tied to
    // nothing, so refuse.
    if (request.onTunnel && !request.tunnelDevice) {
      return reply.status(403).send({ error: NOT_A_TUNNEL_DEVICE });
    }

    const credentials = await db.getCredentials();

    if (!credentials) {
      loginLimiter.recordFailure(request.ip);
      return reply.status(401).send({ error: 'Not set up' });
    }

    const { password } = request.body as { password: string };
    const valid = await verifyPassword(password, credentials.passwordHash);

    if (!valid) {
      loginLimiter.recordFailure(request.ip);
      return reply.status(401).send({ error: 'Invalid password' });
    }

    loginLimiter.clear(request.ip);
    setSessionCookie(reply, credentials.username, request.tunnelDevice?.id);

    return { ok: true };
  });

  app.put('/auth/password', async (request, reply) => {
    // Only a password session may change the password, never a trusted device's session.
    if (!authenticatePasswordSession(app, request)) {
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
