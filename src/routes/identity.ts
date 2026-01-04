import { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { IdentityService } from '@/identity/identity';
import type { TrustStoreService } from '@/trust-store';
import { generateContactCard } from '@/identity/contact-card';
import { isPrivateIp } from '@/utils/network';

export interface IdentityRoutesOptions {
  identityService: IdentityService;
  trustStore: TrustStoreService;
  endpoints: string[];
}

/**
 * Owner contact card submitted during first boot.
 */
interface OwnerContactCard {
  public_key: string;
  nickname: string;
}

/**
 * Validated first boot request data.
 */
interface ValidatedFirstBootRequest {
  nickname: string;
  ownerCard: OwnerContactCard;
}

/**
 * Validation error with HTTP-friendly code and message.
 */
class ValidationError extends Error {
  constructor(
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'ValidationError';
  }
}

/**
 * Require request to come from private/local network.
 * First boot setup must happen on local network for security.
 *
 * @complexity O(1)
 */
function requirePrivateNetwork(request: FastifyRequest): void {
  if (!isPrivateIp(request.ip)) {
    throw new ValidationError('LOCAL_NETWORK_REQUIRED', 'Setup must be performed from local network');
  }
}

/**
 * Validate first boot request body.
 * Ensures nickname and owner contact card are present and valid.
 *
 * @complexity O(1)
 */
function validateFirstBootRequest(
  body: { nickname?: string; owner_contact_card?: OwnerContactCard } | undefined
): ValidatedFirstBootRequest {
  const { nickname, owner_contact_card } = body ?? {};

  if (!nickname || typeof nickname !== 'string') {
    throw new ValidationError('INVALID_NICKNAME', 'Nickname is required');
  }

  if (!owner_contact_card) {
    throw new ValidationError('OWNER_REQUIRED', 'Owner contact card is required for first boot');
  }

  if (!owner_contact_card.public_key || typeof owner_contact_card.public_key !== 'string') {
    throw new ValidationError('INVALID_OWNER', 'Owner public_key is required');
  }

  if (!owner_contact_card.nickname || typeof owner_contact_card.nickname !== 'string') {
    throw new ValidationError('INVALID_OWNER', 'Owner nickname is required');
  }

  return { nickname, ownerCard: owner_contact_card };
}

/**
 * Register owner in trust store during first boot.
 *
 * @complexity O(1) - single DB insert
 */
async function registerOwner(trustStore: TrustStoreService, ownerCard: OwnerContactCard): Promise<void> {
  await trustStore.addPeer(
    {
      version: 1,
      nickname: ownerCard.nickname,
      public_key: ownerCard.public_key,
      endpoints: [],
    },
    { status: 'owner' }
  );
}

/**
 * Send validation error as HTTP 400/403 response.
 *
 * @complexity O(1)
 */
function sendValidationError(reply: FastifyReply, error: ValidationError): void {
  const status = error.code === 'LOCAL_NETWORK_REQUIRED' ? 403 : 400;
  reply.status(status).send({ error: { code: error.code, message: error.message } });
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
  const { identityService, trustStore, endpoints } = opts;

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

  app.post<{ Body: { nickname?: string; owner_contact_card?: OwnerContactCard } }>(
    '/identity',
    async (request, reply) => {
      // Validate request
      try {
        requirePrivateNetwork(request);
      } catch (err) {
        if (err instanceof ValidationError) {
          return sendValidationError(reply, err);
        }

        throw err;
      }

      let validated: ValidatedFirstBootRequest;

      try {
        validated = validateFirstBootRequest(request.body);
      } catch (err) {
        if (err instanceof ValidationError) {
          return sendValidationError(reply, err);
        }

        throw err;
      }

      // Create identity and register owner
      try {
        const identity = await identityService.createIdentity(validated.nickname);
        await registerOwner(trustStore, validated.ownerCard);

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

        if (error.message.includes('Invalid nickname') || error.message.includes('Nickname')) {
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
