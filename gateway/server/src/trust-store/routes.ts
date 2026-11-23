import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { primaryEndpoint, validateContactCard, type ContactCard } from '../crypto/contact-card.js';
import { pinnedRequest } from '../net/pinned-fetch.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { PeerStatus } from '../db/trust-store-db.js';
import type { IdentityService } from '../identity/service.js';
import { requireSessionJson } from '../auth/middleware.js';
import { isInternalCaller } from '../internal-guard.js';

const INVITE_PATH = '/peer-rpc/invite';
const ACCEPT_PATH = '/peer-rpc/accept';

type InviteStatus = Extract<PeerStatus, 'invited' | 'trusted' | 'invite_failed'>;

interface SignedPeerRpcOptions {
  identityService: IdentityService;
  endpoint: string;
  path: string;
  /** Already-stringified JSON body, exactly as it will be signed and sent. */
  body: string;
  /** Peer's TLS cert SHA-256 fingerprint. When set on an HTTPS endpoint, the request pins it. */
  tlsFingerprint?: string;
  /** Peer's personal CA cert (PEM). Preferred over tlsFingerprint (rotation-proof). */
  caCertPem?: string;
  log: FastifyBaseLogger;
}

/**
 * Sign and send a peer-RPC request, returning the response status and raw body.
 * Centralizes the sign + pin + log pattern used by invite and accept-back.
 * Used by `sendInvite` and the accept-back block inside POST /peers/:id/accept.
 *
 * @complexity O(1) plus network round-trip and response body size
 */
async function sendSignedPeerRpc(options: SignedPeerRpcOptions): Promise<{ status: number; body: string }> {
  const { identityService, endpoint, path, body, tlsFingerprint, caCertPem, log } = options;
  const headers = await identityService.signRequest('POST', path, body);
  const url = new URL(`${endpoint}${path}`);

  try {
    return await pinnedRequest({
      url,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body,
      tlsFingerprint,
      caCertPem,
    });
  } catch (err) {
    log.warn({ endpoint, path, err }, 'signed peer-RPC failed');
    throw err;
  }
}

/**
 * Send a signed invite to a peer's endpoint and return the resulting status.
 * Returns 'trusted' if the peer already accepted (mutual flag), 'invited' on
 * success, or 'invite_failed' on network/identity errors.
 * Used by POST /peers and POST /peers/:id/retry.
 *
 * @complexity O(1) plus network round-trip
 */
async function sendInvite(
  identityService: IdentityService,
  endpoint: string | undefined,
  log: FastifyBaseLogger,
  note?: string,
  /** Peer's TLS cert SHA-256 fingerprint. When set on an HTTPS endpoint, the request pins it. */
  tlsFingerprint?: string,
  /** Peer's personal CA cert (PEM). Preferred over tlsFingerprint (rotation-proof). */
  caCertPem?: string,
): Promise<InviteStatus> {
  if (!endpoint) return 'invite_failed';

  const identity = await identityService.getIdentity();

  if (!identity) return 'invite_failed';

  const bodyObj: { contactCard: typeof identity.contactCard; note?: string } = {
    contactCard: identity.contactCard,
  };

  if (note) {
    bodyObj.note = note;
  }

  try {
    const result = await sendSignedPeerRpc({
      identityService,
      endpoint,
      path: INVITE_PATH,
      body: JSON.stringify(bodyObj),
      tlsFingerprint,
      caCertPem,
      log,
    });

    if (result.status < 200 || result.status >= 300) {
      log.warn({ endpoint, status: result.status }, 'invite returned non-2xx');
      return 'invite_failed';
    }

    let resBody: { ok: boolean; mutual?: boolean };

    try {
      resBody = JSON.parse(result.body) as { ok: boolean; mutual?: boolean };
    } catch {
      log.warn({ endpoint, bodyPreview: result.body.slice(0, 200) }, 'invite response is not valid JSON');
      return 'invite_failed';
    }

    // Remote peer already accepted — connection is mutually trusted
    if (resBody.mutual) return 'trusted';

    return 'invited';
  } catch {
    // Error already logged by sendSignedPeerRpc
    return 'invite_failed';
  }
}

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

      const endpoint = primaryEndpoint(peer);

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

      const inviteResult = await sendInvite(identityService, primaryEndpoint(card), request.log, note, card.tls_fingerprint, card.tls_ca);

      const peer = await trustStoreDb.addPeer({
        nickname: card.nickname,
        publicKey: card.public_key,
        hashDomain: card.hash_domain,
        endpoints: card.endpoints,
        tlsFingerprint: card.tls_fingerprint ?? null,
        tlsCaCertPem: card.tls_ca ?? null,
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

      const newStatus = await sendInvite(identityService, endpoint, request.log, peer.notes ?? undefined, peer.tlsFingerprint ?? undefined, peer.tlsCaCertPem ?? undefined);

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
