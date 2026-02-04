import type { FastifyInstance } from 'fastify';
import type { IdentityService } from './service.js';

// Cookie name matching gateway's session cookie.
const SESSION_COOKIE = 'idk_session';

/**
 * Register identity API routes on the Fastify instance.
 * Provides GET /identity and PUT /identity/nickname with JWT verification.
 * Used by buildApp to mount identity endpoints.
 *
 * @complexity O(1) per route registration
 */
export async function registerIdentityRoutes(app: FastifyInstance, identityService: IdentityService): Promise<void> {
  app.addHook('onRequest', async (request, reply) => {
    try {
      const cookie = request.cookies[SESSION_COOKIE];

      if (!cookie) {
        return reply.status(401).send({ error: 'Unauthorized' });
      }

      const decoded = app.jwt.verify<{ username: string }>(cookie);
      (request as any).user = decoded;
    } catch {
      return reply.status(401).send({ error: 'Unauthorized' });
    }
  });

  app.get('/identity', async () => {
    return identityService.getIdentity();
  });

  app.put('/identity/nickname', async (request, reply) => {
    const { nickname } = request.body as { nickname: string };

    if (!nickname?.trim()) {
      return reply.status(400).send({ error: 'Nickname is required' });
    }

    await identityService.updateNickname(nickname.trim());

    return { ok: true };
  });
}
