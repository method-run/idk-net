import type { FastifyInstance } from 'fastify';
import { validateContactCard, type ContactCard } from '../crypto/contact-card.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';

// Cookie name matching gateway's session cookie.
const SESSION_COOKIE = 'idk_session';

/**
 * Register trust store API routes on the Fastify instance.
 * Provides CRUD for peers with JWT verification, plus internal lookup.
 * Used by buildApp to mount trust store endpoints.
 *
 * @complexity O(1) per route registration
 */
export async function registerTrustStoreRoutes(app: FastifyInstance, trustStoreDb: TrustStoreDb): Promise<void> {
  // Internal endpoint - no auth required (Docker network isolation)
  app.get('/internal/peers/:publicKey', async (request, reply) => {
    const { publicKey } = request.params as { publicKey: string };
    const peer = await trustStoreDb.getPeerByPublicKey(publicKey);

    if (!peer) {
      return reply.status(404).send({ error: 'Peer not found' });
    }

    return {
      id: peer.id,
      nickname: peer.nickname,
      publicKey: peer.publicKey,
      status: peer.status,
    };
  });

  // Protected routes with auth hook
  await app.register(async function protectedRoutes(app) {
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

    app.get('/peers', async () => {
      return trustStoreDb.listPeers();
    });

    app.post('/peers', async (request, reply) => {
      const { contactCard } = request.body as { contactCard: unknown };
      const errors = validateContactCard(contactCard);

      if (errors.length > 0) {
        return reply.status(400).send({ error: 'Invalid contact card', details: errors });
      }

      const card = contactCard as ContactCard;
      const existing = await trustStoreDb.getPeerByPublicKey(card.public_key);

      if (existing) {
        return reply.status(409).send({ error: 'Peer with this public key already exists' });
      }

      const peer = await trustStoreDb.addPeer({
        nickname: card.nickname,
        publicKey: card.public_key,
        endpoints: card.endpoints,
      });

      return reply.status(201).send(peer);
    });

    app.put('/peers/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const updates = request.body as { status?: string; nickname?: string; notes?: string | null };
      const peer = await trustStoreDb.updatePeer(id, updates);

      if (!peer) {
        return reply.status(404).send({ error: 'Peer not found' });
      }

      return peer;
    });

    app.delete('/peers/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const removed = await trustStoreDb.removePeer(id);

      if (!removed) {
        return reply.status(404).send({ error: 'Peer not found' });
      }

      return { ok: true };
    });
  });
}
