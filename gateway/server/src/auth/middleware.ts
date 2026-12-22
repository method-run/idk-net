import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { TrustedDevicesDb } from '../db/trusted-devices-db.js';
import { SESSION_COOKIE } from '../constants.js';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    /**
     * `scope` tells a password session ('admin', the default when absent) from a
     * trusted-device session ('device'). The service path proxy accepts both. Routes that
     * only you may use check the scope.
     */
    user: { username: string; scope?: 'admin' | 'device'; deviceId?: string };
  }
}

/**
 * Verify the idk_session cookie and attach the user to the request.
 * The single source of truth for "is this a valid owner session"; callers decide
 * how to reject (redirect vs 401). Returns true on success, false on missing/invalid.
 * Used by requireSession, requireSessionJson, the dual-auth fallback, and the
 * identity routes' open-GET exception.
 *
 * @complexity O(1) per request (JWT verify is constant time)
 */
export function authenticateSession(app: FastifyInstance, request: FastifyRequest): boolean {
  const cookie = request.cookies[SESSION_COOKIE];

  if (!cookie) return false;

  try {
    request.user = app.jwt.verify<{ username: string }>(cookie);
    return true;
  } catch {
    return false;
  }
}

/**
 * Verify the session cookie, and accept only a password session. A trusted device's
 * session is refused, so a lost phone can not change your password, your friends, your
 * services, or your node. Used by every admin route. The device's own actions are on the
 * public door, under /device-rpc.
 *
 * @complexity O(1) per request
 */
export function authenticatePasswordSession(app: FastifyInstance, request: FastifyRequest): boolean {
  return authenticateSession(app, request) && request.user.scope !== 'device';
}

/**
 * Verify the session cookie, as authenticateSession does. For a trusted device's session,
 * also check that the device is still enrolled, so removing a device ends its session at
 * once, not when the cookie runs out. Used where device sessions reach your services: the
 * service proxies and the service door.
 *
 * @complexity O(1) per request, plus one database read for a device session
 */
export async function authenticateLiveSession(
  app: FastifyInstance,
  request: FastifyRequest,
  trustedDevicesDb: Pick<TrustedDevicesDb, 'isActive'>,
): Promise<boolean> {
  if (!authenticateSession(app, request)) return false;
  if (request.user.scope !== 'device') return true;

  const deviceId = request.user.deviceId;

  if (!deviceId) return false;

  try {
    return await trustedDevicesDb.isActive(deviceId);
  } catch {
    return false;
  }
}

/**
 * onRequest hook requiring a password session, REDIRECTING to / on failure.
 * For browser/SPA-facing routes where the SPA renders the login page.
 *
 * @complexity O(1) per request
 */
export function requireSession(app: FastifyInstance) {
  return async function requireSessionHook(request: FastifyRequest, reply: FastifyReply) {
    if (!authenticatePasswordSession(app, request)) {
      return reply.redirect('/');
    }
  };
}

/**
 * onRequest hook requiring a password session, returning 401 JSON on failure.
 * For admin API routes consumed by fetch(), where a redirect would be the wrong shape.
 *
 * @complexity O(1) per request
 */
export function requireSessionJson(app: FastifyInstance) {
  return async function requireSessionJsonHook(request: FastifyRequest, reply: FastifyReply) {
    if (!authenticatePasswordSession(app, request)) {
      return reply.status(401).send({ error: 'Unauthorized' });
    }
  };
}

/**
 * preHandler that requires your own live session: a password session, or a trusted device
 * that is still enrolled. Redirects to / on failure. Used on the service path proxy on both
 * doors. A friend's node never uses that path: it reaches an app by name, through the
 * inbound router, which checks the services table, the refused paths, and the limits.
 *
 * @complexity O(1) per request, plus one database read for a device session
 */
export function createSessionMiddleware(app: FastifyInstance, trustedDevicesDb: Pick<TrustedDevicesDb, 'isActive'>) {
  return async function sessionMiddleware(request: FastifyRequest, reply: FastifyReply) {
    if (!(await authenticateLiveSession(app, request, trustedDevicesDb))) {
      return reply.redirect('/');
    }
  };
}
