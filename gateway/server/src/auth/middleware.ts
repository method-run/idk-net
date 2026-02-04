import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';

// Cookie name for the session JWT token.
const SESSION_COOKIE = 'idk_session';

/**
 * Create an onRequest hook that verifies the idk_session cookie.
 * Redirects unauthenticated requests to /login instead of returning 401.
 * Used on proxy routes to protect downstream services.
 *
 * @complexity O(1) per request (JWT verify is constant time)
 */
export function createAuthMiddleware(app: FastifyInstance) {
  return async function authMiddleware(request: FastifyRequest, reply: FastifyReply) {
    try {
      const cookie = request.cookies[SESSION_COOKIE];

      if (!cookie) {
        return reply.redirect('/login');
      }

      const decoded = app.jwt.verify<{ username: string }>(cookie);
      (request as any).user = decoded;
    } catch {
      return reply.redirect('/login');
    }
  };
}
