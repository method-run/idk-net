import type { FastifyInstance, FastifyRequest } from 'fastify';
import { validateContactCard, type ContactCard } from '../crypto/contact-card.js';
import { verifySignature } from '../crypto/verification.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { IdentityService } from '../identity/service.js';
import { OWN_CARD_ERROR } from '../trust-store/invite.js';
import { nudgeCardDelivery } from '../identity/broadcast-card.js';

/**
 * Retrieve the raw request body captured by the custom content-type parser.
 * Returns the exact bytes sent over the wire for signature verification.
 * Used by peer-rpc route handlers to avoid JSON re-serialization mismatches.
 *
 * @complexity O(1)
 */
function getRawBody(request: FastifyRequest): string {
  return (request as FastifyRequest & { rawBody: string }).rawBody;
}

/**
 * Register peer-rpc routes for receiving invites and acceptances from other nodes.
 * These are unauthenticated endpoints that verify request signatures inline.
 * Used by buildApp to mount inter-node communication endpoints.
 *
 * @complexity O(1) per route registration
 */
export async function registerPeerRpcRoutes(
  app: FastifyInstance,
  trustStoreDb: TrustStoreDb,
  /** Lets the invite route refuse an invite from this node itself. Omitted in tests that do not need it. */
  identityService?: IdentityService,
): Promise<void> {
  // Capture raw body for signature verification — avoids JSON re-serialization mismatches
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    (req as FastifyRequest & { rawBody: string }).rawBody = body as string;

    try {
      done(null, JSON.parse(body as string));
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  app.post('/peer-rpc/invite', async (request, reply) => {
    const { contactCard, note } = request.body as { contactCard: unknown; note?: string };
    const errors = validateContactCard(contactCard);

    if (errors.length > 0) {
      return reply.status(400).send({ error: 'Invalid contact card', details: errors });
    }

    const card = contactCard as ContactCard;

    // Self-proving: verify the signature against the public key in the contact card
    const result = await verifySignature(
      request.method,
      request.url,
      getRawBody(request),
      request.headers['x-idk-signature'] as string | undefined,
      card.public_key,
    );

    if (!result.valid) {
      return reply.status(401).send({ error: 'Invalid signature', reason: result.reason });
    }

    const own = await identityService?.getIdentity();

    // A node never befriends itself. The sender's own checks refuse this first, so
    // this guards against an older or a modified node.
    if (own && own.publicKey === card.public_key) {
      return reply.status(400).send({ error: OWN_CARD_ERROR });
    }

    const existing = await trustStoreDb.getPeerByPublicKey(card.public_key);

    if (existing) {
      // If we already accepted this peer, tell the sender so they can update to trusted
      if (existing.status === 'trusted') {
        return reply.status(200).send({ ok: true, mutual: true });
      }

      return reply.status(409).send({ error: 'Peer already exists' });
    }

    await trustStoreDb.addPeer({
      nickname: card.nickname,
      publicKey: card.public_key,
      hashDomain: card.hash_domain,
      endpoints: card.endpoints,
      tlsFingerprint: card.tls_fingerprint ?? null,
      tlsCaCertPem: card.tls_ca ?? null,
      status: 'pending_inbound',
      notes: note ?? null,
    });

    return reply.status(200).send({ ok: true });
  });

  app.post('/peer-rpc/contact-card-update', async (request, reply) => {
    const { contactCard } = request.body as { contactCard: unknown };
    const errors = validateContactCard(contactCard);

    if (errors.length > 0) {
      return reply.status(400).send({ error: 'Invalid contact card', details: errors });
    }

    const card = contactCard as ContactCard;

    // Verify the update is signed by the same key we already trust.
    const result = await verifySignature(
      request.method,
      request.url,
      getRawBody(request),
      request.headers['x-idk-signature'] as string | undefined,
      card.public_key,
    );

    if (!result.valid) {
      return reply.status(401).send({ error: 'Invalid signature', reason: result.reason });
    }

    const existing = await trustStoreDb.getPeerByPublicKey(card.public_key);

    if (!existing) {
      // We only accept updates from peers we already know — this isn't a way
      // to slip into the trust store. Use /peer-rpc/invite for that.
      return reply.status(404).send({ error: 'Not a trusted peer' });
    }

    if (existing.status !== 'trusted' && existing.status !== 'invited') {
      // Blocked or pending peers don't get to update their endpoint while waiting.
      return reply.status(403).send({ error: `Peer status '${existing.status}' does not accept updates` });
    }

    if (existing.hashDomain !== card.hash_domain) {
      // hash_domain derives deterministically from public_key, so a mismatch
      // means the sender is malformed or attempting key confusion. Reject.
      return reply.status(400).send({ error: 'hash_domain does not match stored value for this public_key' });
    }

    // Apply the diff. Nickname can change, endpoints can change, TLS fingerprint
    // can change (e.g., peer rotated their cert). public_key + hash_domain are
    // identity-defining and locked.
    await trustStoreDb.updatePeer(existing.id, {
      nickname: card.nickname,
      endpoints: card.endpoints,
      tlsFingerprint: card.tls_fingerprint ?? null,
      tlsCaCertPem: card.tls_ca ?? null,
    });

    // The friend is online, and may now be at a new address: send them our card soon if
    // they are waiting for a retry.
    await nudgeCardDelivery(trustStoreDb, existing);

    return reply.status(200).send({ ok: true });
  });

  app.post('/peer-rpc/accept', async (request, reply) => {
    const { publicKey } = request.body as { publicKey: string };

    if (!publicKey || typeof publicKey !== 'string') {
      return reply.status(400).send({ error: 'Missing publicKey' });
    }

    // Verify signature against the claimed public key
    const result = await verifySignature(
      request.method,
      request.url,
      getRawBody(request),
      request.headers['x-idk-signature'] as string | undefined,
      publicKey,
    );

    if (!result.valid) {
      return reply.status(401).send({ error: 'Invalid signature', reason: result.reason });
    }

    const peer = await trustStoreDb.getPeerByPublicKey(publicKey);

    if (!peer) {
      return reply.status(404).send({ error: 'Peer not found' });
    }

    if (peer.status !== 'invited') {
      return reply.status(400).send({ error: `Cannot accept peer with status '${peer.status}'` });
    }

    await trustStoreDb.updatePeer(peer.id, { status: 'trusted' });

    return reply.status(200).send({ ok: true });
  });
}
