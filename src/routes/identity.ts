import { FastifyPluginAsync } from 'fastify';
import type { IdentityService } from '@/identity/identity';
import { generateContactCard } from '@/identity/contact-card';

export interface IdentityRoutesOptions {
  identityService: IdentityService;
  endpoints: string[];
}

/**
 * Identity management API routes.
 * Exposes node identity for first-boot setup and peer discovery.
 * @complexity O(identityService methods) - delegates to service layer
 */
const identityRoutes: FastifyPluginAsync<IdentityRoutesOptions> = async (
  app,
  opts
) => {
  const { identityService, endpoints } = opts;

  app.get('/identity', async (_request, reply) => {
    const identity = await identityService.getIdentity();

    if (!identity) {
      return reply.status(404).send({
        error: {
          code: 'NO_IDENTITY',
          message: 'Node identity has not been created yet',
        },
      });
    }

    return {
      nickname: identity.nickname,
      public_key: identity.publicKey,
      endpoints,
      created_at: identity.createdAt.toISOString(),
    };
  });

  app.post<{ Body: { nickname?: string } }>(
    '/identity',
    async (request, reply) => {
      const { nickname } = request.body ?? {};

      if (!nickname || typeof nickname !== 'string') {
        return reply.status(400).send({
          error: {
            code: 'INVALID_NICKNAME',
            message: 'Nickname is required',
          },
        });
      }

      try {
        const identity = await identityService.createIdentity(nickname);
        return reply.status(201).send({
          nickname: identity.nickname,
          public_key: identity.publicKey,
          created_at: identity.createdAt.toISOString(),
        });
      } catch (err) {
        const error = err as Error;

        if (error.message.includes('already exists')) {
          return reply.status(409).send({
            error: {
              code: 'IDENTITY_EXISTS',
              message: 'Node identity already exists',
            },
          });
        }
        if (
          error.message.includes('Invalid nickname') ||
          error.message.includes('Nickname')
        ) {
          return reply.status(400).send({
            error: {
              code: 'INVALID_NICKNAME',
              message: error.message,
            },
          });
        }

        throw err;
      }
    }
  );

  app.get('/identity/contact-card', async (_request, reply) => {
    const identity = await identityService.getIdentity();

    if (!identity) {
      return reply.status(404).send({
        error: {
          code: 'NO_IDENTITY',
          message: 'Node identity has not been created yet',
        },
      });
    }

    const card = generateContactCard(identity, endpoints);
    return card;
  });
};

export default identityRoutes;
