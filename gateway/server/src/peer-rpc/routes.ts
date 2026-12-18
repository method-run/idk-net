import type { FastifyInstance, FastifyRequest } from 'fastify';
import { openSignedCard, type ContactCard } from '../crypto/contact-card.js';
import { isNodeCode } from '../crypto/node-code.js';
import { nodeSignatureHeaders, verifyNodeRequest } from '../crypto/verification.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { IdentityService } from '../identity/service.js';
import {
  CARD_PATH,
  NAME_TAKEN_ERROR,
  OWN_CARD_ERROR,
  hashDomainClash,
  saveUnlessNameTaken,
} from '../trust-store/invite.js';
import { nudgeCardDelivery, sendCardSoon } from '../identity/broadcast-card.js';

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
 * Register peer-rpc routes: the card fetch, invites, and card updates from friends' nodes.
 * These are unauthenticated endpoints that check the card and the request signatures inline.
 * Used by buildApp to mount inter-node communication endpoints.
 *
 * @complexity O(1) per route registration
 */
export async function registerPeerRpcRoutes(
  app: FastifyInstance,
  trustStoreDb: TrustStoreDb,
  /** Serves this node's card, and lets the invite route refuse this node itself. Omitted in tests that do not need it. */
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

  // A friend's node fetches the card here after its owner scanned or pasted this node's
  // code. The door answers only for its own node code, so a stranger who knows only the
  // address gets no card.
  app.get(`${CARD_PATH}/:nodeCode`, async (request, reply) => {
    const { nodeCode } = request.params as { nodeCode: string };
    const own = await identityService?.getIdentity();

    if (!identityService || !own || !isNodeCode(nodeCode) || nodeCode !== own.nodeCode) {
      return reply.status(404).send({ error: 'Not found' });
    }

    return reply.status(200).send(await identityService.getSignedCard());
  });

  // A friend's node sends its card here after its owner scanned or pasted this node's code.
  // The door accepts it only when this node's owner did the same for that node: the friend
  // is then stored with the same node code, with or without their card. Else the answer is "not yet", and
  // the door stores nothing.
  app.post('/peer-rpc/invite', async (request, reply) => {
    const opened = await openSignedCard((request.body as { signedCard?: unknown } | undefined)?.signedCard);

    if (!opened.ok) return reply.status(400).send({ error: opened.error, details: opened.details });

    const { card, nodeCode, issuedAt } = opened;
    const result = await verifyCardHolderRequest(request, card);

    if (!result.valid) return reply.status(401).send({ error: 'Invalid signature', reason: result.reason });

    const own = await identityService?.getIdentity();

    // A node never befriends itself. The sender's own checks refuse this first, so
    // this guards against an older or a modified node.
    if (own && own.nodeCode === nodeCode) return reply.status(400).send({ error: OWN_CARD_ERROR });

    const existing = await trustStoreDb.getPeerByNodeCode(nodeCode);

    if (existing?.status === 'trusted') return reply.status(200).send({ ok: true, mutual: true });

    if (!existing || existing.status === 'blocked') {
      // Not yet: the owner has not scanned this node. A blocked node gets the same answer.
      return reply.status(202).send({ ok: true, mutual: false });
    }

    // A friend you scanned while their node was offline has no card yet: their node name
    // must not be another friend's or yours (see hashDomainClash). The reply names no one:
    // the owner's nickname for a friend stays on this node.
    if (existing.status === 'card_pending') {
      const clash = await hashDomainClash({ trustStoreDb, identityService }, card.hash_domain, existing.id);

      if (clash) {
        request.log.warn({ peerId: existing.id }, clash);
        return reply.status(409).send({ error: NAME_TAKEN_ERROR });
      }
    }

    // A friend you scanned while their node was offline has no card yet. The node code
    // matched the keys in this card, so the card is theirs: store its keys too.
    const keys =
      existing.status === 'card_pending'
        ? { publicKey: card.public_key, hashDomain: card.hash_domain, mldsaPublicKey: card.mldsa_public_key }
        : {};

    const saved = await saveUnlessNameTaken(() =>
      trustStoreDb.updatePeer(existing.id, {
        status: 'trusted',
        ...keys,
        ...cardFields(card, issuedAt, existing.cardIssuedAt),
      }),
    );

    if (!saved) return reply.status(409).send({ error: NAME_TAKEN_ERROR });

    // The friendship is mutual now: send our card at once, not at the next minute pass.
    if (identityService) sendCardSoon({ identityService, trustStoreDb, log: request.log }, existing.id);

    return reply.status(200).send({ ok: true, mutual: true });
  });

  app.post('/peer-rpc/contact-card-update', async (request, reply) => {
    const opened = await openSignedCard((request.body as { signedCard?: unknown } | undefined)?.signedCard);

    if (!opened.ok) return reply.status(400).send({ error: opened.error, details: opened.details });

    const { card, nodeCode, issuedAt } = opened;
    const existing = await trustStoreDb.getPeerByNodeCode(nodeCode);

    if (!existing) {
      // We only accept updates from friends we already know — this isn't a way
      // to slip into the trust store. Use /peer-rpc/invite for that.
      return reply.status(404).send({ error: 'Not a trusted peer' });
    }

    const result = await verifyCardHolderRequest(request, card);

    if (!result.valid) return reply.status(401).send({ error: 'Invalid signature', reason: result.reason });

    if (existing.status !== 'trusted' && existing.status !== 'invited') {
      // Blocked peers don't get to update their endpoint.
      return reply.status(403).send({ error: `Peer status '${existing.status}' does not accept updates` });
    }

    if (existing.cardIssuedAt && issuedAt.getTime() <= existing.cardIssuedAt.getTime()) {
      // An older or the same card: confirm, so the sender stops sending it, but keep ours.
      return reply.status(200).send({ ok: true, stale: true });
    }

    // The node code fixes both keys and the hash domain. The rest can change.
    await trustStoreDb.updatePeer(existing.id, cardFields(card, issuedAt, existing.cardIssuedAt));

    // The friend is online, and may now be at a new address: send them our card soon if
    // they are waiting for a retry.
    await nudgeCardDelivery(trustStoreDb, existing);

    return reply.status(200).send({ ok: true });
  });

  // Check a request from the node that holds a card: both signatures, by the card's keys.
  function verifyCardHolderRequest(request: FastifyRequest, card: ContactCard) {
    return verifyNodeRequest(request.method, request.url, getRawBody(request), nodeSignatureHeaders(request.headers), {
      ed25519PublicKey: card.public_key,
      mldsaPublicKey: card.mldsa_public_key,
    });
  }
}

// The stored fields that a newer card replaces. An older card changes nothing.
function cardFields(card: ContactCard, issuedAt: Date, storedIssuedAt: Date | null) {
  if (storedIssuedAt && issuedAt.getTime() <= storedIssuedAt.getTime()) return {};

  return {
    nickname: card.nickname,
    endpoints: card.endpoints,
    nodeCaCertPem: card.node_ca,
    cardIssuedAt: issuedAt,
  };
}
