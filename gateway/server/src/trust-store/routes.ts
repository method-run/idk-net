import type { FastifyInstance } from 'fastify';
import { validateContactCard, type ContactCard } from '../crypto/contact-card.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { PeerStatus } from '../db/trust-store-db.js';
import type { IdentityService } from '../identity/service.js';
import { SESSION_COOKIE } from '../constants.js';
import { isInternalCaller } from '../internal-guard.js';

const INVITE_PATH = '/peer-rpc/invite';

type InviteStatus = Extract<PeerStatus, 'invited' | 'trusted' | 'invite_failed'>;

/**
 * Send a signed invite to a peer's endpoint and return the resulting status.
 * Returns 'trusted' if the peer already accepted (mutual flag), 'invited' on
 * success, or 'invite_failed' on network/identity errors.
 * Used by POST /peers and POST /peers/:id/retry.
 *
 * @complexity O(1) plus network round-trip
 */
async function _sendInvite(
  identityService: IdentityService,
  endpoint: string | undefined,
  note?: string,
): Promise<InviteStatus> {
  if (!endpoint) return 'invite_failed';

  try {
    const identity = await identityService.getIdentity();

    if (!identity) return 'invite_failed';

    const bodyObj: { contactCard: typeof identity.contactCard; note?: string } = {
      contactCard: identity.contactCard,
    };

    if (note) {
      bodyObj.note = note;
    }

    const inviteBody = JSON.stringify(bodyObj);
    const headers = await identityService.signRequest('POST', INVITE_PATH, inviteBody);

    const res = await fetch(`${endpoint}${INVITE_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: inviteBody,
    });

    if (!res.ok) return 'invite_failed';

    const resBody = await res.json() as { ok: boolean; mutual?: boolean };

    // Remote peer already accepted — connection is mutually trusted
    if (resBody.mutual) return 'trusted';

    return 'invited';
  } catch {
    return 'invite_failed';
  }
}

/**
 * Register trust store API routes on the Fastify instance.
 * Provides CRUD for peers with JWT verification, plus internal lookup.
 * Used by buildApp to mount trust store endpoints.
 *
 * @complexity O(1) per route registration
 */
export async function registerTrustStoreRoutes(
  app: FastifyInstance,
  trustStoreDb: TrustStoreDb,
  identityService: IdentityService,
  allowedInternalCidrs: string[] = [],
): Promise<void> {
  // Internal endpoints — restricted to Docker network and loopback callers
  await app.register(async function internalRoutes(app) {
    app.addHook('onRequest', async (request, reply) => {
      if (!isInternalCaller(request.ip, allowedInternalCidrs)) {
        return reply.status(403).send({ error: 'Forbidden — internal endpoint' });
      }
    });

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

      const endpoint = peer.endpoints[0];

      if (!endpoint) {
        return reply.status(404).send({ error: 'Peer has no endpoints' });
      }

      return { endpoint, publicKey: peer.publicKey, nickname: peer.nickname };
    });

    app.get('/internal/peers', async () => {
      const allPeers = await trustStoreDb.listPeers();
      return allPeers
        .filter(p => p.status === 'trusted')
        .map(p => ({ nickname: p.nickname, hashDomain: p.hashDomain, status: p.status }));
    });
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
        request.user = decoded;
      } catch {
        return reply.status(401).send({ error: 'Unauthorized' });
      }
    });

    app.get('/peers', async () => {
      return trustStoreDb.listPeers();
    });

    app.post('/peers', async (request, reply) => {
      const { contactCard, note } = request.body as { contactCard: unknown; note?: string };
      const errors = validateContactCard(contactCard);

      if (errors.length > 0) {
        return reply.status(400).send({ error: 'Invalid contact card', details: errors });
      }

      const card = contactCard as ContactCard;
      const existing = await trustStoreDb.getPeerByPublicKey(card.public_key);

      if (existing) {
        return reply.status(409).send({ error: 'Peer with this public key already exists' });
      }

      const inviteResult = await _sendInvite(identityService, card.endpoints[0], note);

      const peer = await trustStoreDb.addPeer({
        nickname: card.nickname,
        publicKey: card.public_key,
        hashDomain: card.hash_domain,
        endpoints: card.endpoints,
        status: inviteResult,
        notes: note ?? null,
      });

      return reply.status(201).send(peer);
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
      const endpoint = peer.endpoints[0];

      if (endpoint) {
        try {
          const identity = await identityService.getIdentity();

          if (identity) {
            const acceptBody = JSON.stringify({ publicKey: identity.publicKey });
            const acceptPath = '/peer-rpc/accept';
            const headers = await identityService.signRequest('POST', acceptPath, acceptBody);

            await fetch(`${endpoint}${acceptPath}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...headers },
              body: acceptBody,
            });
          }
        } catch {
          // Best-effort notification — peer is already trusted locally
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

      const endpoint = peer.endpoints[0];

      if (!endpoint) {
        return reply.status(400).send({ error: 'Peer has no endpoints' });
      }

      const newStatus = await _sendInvite(identityService, endpoint, peer.notes ?? undefined);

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
