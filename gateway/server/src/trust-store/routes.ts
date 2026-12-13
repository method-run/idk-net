import type { FastifyInstance } from 'fastify';
import { primaryEndpoint } from '../crypto/contact-card.js';
import { inviteFriend, sendInvite, sendSignedPeerRpc } from './invite.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { IdentityService } from '../identity/service.js';
import { requireSessionJson } from '../auth/middleware.js';
import { requireInternalCaller } from '../internal-guard.js';
import { cardDigest, deliverCardOnce } from '../identity/broadcast-card.js';

const ACCEPT_PATH = '/peer-rpc/accept';

/**
 * Register the internal trust-store routes (Docker-network-only lookups).
 * Used by buildPeerApp on the peer listener. Lives separately from the admin
 * routes so the admin listener doesn't need to host /internal/* (which is for
 * gateway-internal Docker services, not admin operations).
 *
 * @complexity O(1) per route registration
 */
export async function registerTrustStoreInternalRoutes(
  app: FastifyInstance,
  trustStoreDb: TrustStoreDb,
  allowedInternalCidrs: string[] = [],
): Promise<void> {
  await app.register(async function internalRoutes(app) {
    app.addHook('onRequest', requireInternalCaller(allowedInternalCidrs));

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

    app.get('/internal/resolve/:hashDomain', async (request, reply) => {
      const { hashDomain } = request.params as { hashDomain: string };
      const peer = await trustStoreDb.getPeerByHashDomain(hashDomain);

      if (!peer) {
        return reply.status(404).send({ error: 'Peer not found' });
      }

      if (peer.status !== 'trusted') {
        return reply.status(403).send({ error: `Peer status is '${peer.status}', not trusted` });
      }

      const endpoint = primaryEndpoint(peer);

      if (!endpoint) {
        return reply.status(404).send({ error: 'Peer has no endpoints' });
      }

      return { endpoint, publicKey: peer.publicKey, nickname: peer.nickname };
    });

    app.get('/internal/peers', async () => {
      const allPeers = await trustStoreDb.listPeers();
      return allPeers
        .filter((p) => p.status === 'trusted')
        .map((p) => ({ nickname: p.nickname, hashDomain: p.hashDomain, status: p.status }));
    });
  });
}

/**
 * Register the admin-facing trust-store routes (/peers/* CRUD).
 * Used by buildAdminApp on the admin listener. Session-cookie gated.
 *
 * @complexity O(1) per route registration
 */
export async function registerTrustStoreAdminRoutes(
  app: FastifyInstance,
  trustStoreDb: TrustStoreDb,
  identityService: IdentityService,
): Promise<void> {
  await app.register(async function protectedRoutes(app) {
    app.addHook('onRequest', requireSessionJson(app));

    app.get('/peers', async () => {
      const [peers, identity] = await Promise.all([trustStoreDb.listPeers(), identityService.getIdentity()]);
      const digest = identity ? cardDigest(identity.contactCard) : null;

      return peers.map((peer) => ({ ...peer, cardUpToDate: digest !== null && peer.cardConfirmedDigest === digest }));
    });

    // Send your current card to one friend now, outside the retry schedule.
    app.post('/peers/:id/send-card', async (request, reply) => {
      const { id } = request.params as { id: string };
      const peer = await trustStoreDb.getPeerById(id);

      if (!peer) {
        return reply.status(404).send({ error: 'Peer not found' });
      }

      if (peer.status !== 'trusted') {
        return reply.status(400).send({ error: `Cannot send a card to a peer with status '${peer.status}'` });
      }

      await deliverCardOnce({ identityService, trustStoreDb, log: request.log }, { onlyPeerId: id });

      const [updated, identity] = await Promise.all([trustStoreDb.getPeerById(id), identityService.getIdentity()]);
      const cardUpToDate = !!updated && !!identity && updated.cardConfirmedDigest === cardDigest(identity.contactCard);

      return reply.status(cardUpToDate ? 200 : 502).send({
        ok: cardUpToDate,
        cardUpToDate,
        cardLastError: updated?.cardLastError ?? null,
        cardNextAttemptAt: updated?.cardNextAttemptAt ?? null,
      });
    });

    app.post('/peers', async (request, reply) => {
      const { contactCard, note } = request.body as { contactCard: unknown; note?: string };
      const result = await inviteFriend({ identityService, trustStoreDb, log: request.log }, contactCard, note);

      return reply.status(result.statusCode).send(result.body);
    });

    app.put('/peers/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { nickname?: string; notes?: string | null };
      const updates: { nickname?: string; notes?: string | null } = {};

      if (body.nickname !== undefined) updates.nickname = body.nickname;
      if (body.notes !== undefined) updates.notes = body.notes;

      const peer = await trustStoreDb.updatePeer(id, updates);

      if (!peer) {
        return reply.status(404).send({ error: 'Peer not found' });
      }

      return peer;
    });

    app.post('/peers/:id/accept', async (request, reply) => {
      const { id } = request.params as { id: string };
      const peer = await trustStoreDb.getPeerById(id);

      if (!peer) {
        return reply.status(404).send({ error: 'Peer not found' });
      }

      if (peer.status !== 'pending_inbound') {
        return reply.status(400).send({ error: `Cannot accept peer with status '${peer.status}'` });
      }

      await trustStoreDb.updatePeer(id, { status: 'trusted' });

      // Notify the inviter that we accepted
      const endpoint = primaryEndpoint(peer);

      if (endpoint) {
        const identity = await identityService.getIdentity();

        if (identity) {
          try {
            await sendSignedPeerRpc({
              identityService,
              endpoint,
              path: ACCEPT_PATH,
              body: JSON.stringify({ publicKey: identity.publicKey }),
              tlsFingerprint: peer.tlsFingerprint ?? undefined,
              caCertPem: peer.tlsCaCertPem ?? undefined,
              hashDomain: peer.hashDomain || undefined,
              log: request.log,
            });
          } catch {
            // Best-effort notification — peer is already trusted locally. Error already logged.
          }
        }
      }

      return { ok: true };
    });

    app.post('/peers/:id/retry', async (request, reply) => {
      const { id } = request.params as { id: string };
      const peer = await trustStoreDb.getPeerById(id);

      if (!peer) {
        return reply.status(404).send({ error: 'Peer not found' });
      }

      if (peer.status !== 'invite_failed' && peer.status !== 'invited') {
        return reply.status(400).send({ error: `Cannot retry peer with status '${peer.status}'` });
      }

      const endpoint = primaryEndpoint(peer);

      if (!endpoint) {
        return reply.status(400).send({ error: 'Peer has no endpoints' });
      }

      const newStatus = await sendInvite(
        identityService,
        endpoint,
        request.log,
        peer.notes ?? undefined,
        peer.tlsFingerprint ?? undefined,
        peer.tlsCaCertPem ?? undefined,
        peer.hashDomain || undefined,
      );

      if (newStatus === 'invite_failed') {
        return reply.status(502).send({ error: 'Invite delivery failed' });
      }

      await trustStoreDb.updatePeer(id, { status: newStatus });
      return { ok: true, status: newStatus };
    });

    app.post('/peers/:id/block', async (request, reply) => {
      const { id } = request.params as { id: string };
      const peer = await trustStoreDb.getPeerById(id);

      if (!peer) {
        return reply.status(404).send({ error: 'Peer not found' });
      }

      if (peer.status !== 'trusted' && peer.status !== 'pending_inbound') {
        return reply.status(400).send({ error: `Cannot block peer with status '${peer.status}'` });
      }

      await trustStoreDb.updatePeer(id, { status: 'blocked' });
      return { ok: true };
    });

    app.post('/peers/:id/unblock', async (request, reply) => {
      const { id } = request.params as { id: string };
      const peer = await trustStoreDb.getPeerById(id);

      if (!peer) {
        return reply.status(404).send({ error: 'Peer not found' });
      }

      if (peer.status !== 'blocked') {
        return reply.status(400).send({ error: `Cannot unblock peer with status '${peer.status}'` });
      }

      await trustStoreDb.updatePeer(id, { status: 'trusted' });
      return { ok: true };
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
