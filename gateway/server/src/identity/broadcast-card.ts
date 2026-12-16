import { createHash } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { IdentityService } from './service.js';
import type { TrustStoreDb, TrustStorePeer } from '../db/trust-store-db.js';
import { pinnedRequest } from '../net/pinned-fetch.js';
import { primaryEndpoint, type ContactCard } from '../crypto/contact-card.js';
import { completePendingFriend, fetchFriendCard, sendInvite } from '../trust-store/invite.js';

const UPDATE_PATH = '/peer-rpc/contact-card-update';

// Cap so a hung peer doesn't stall the whole pass.
const PER_PEER_TIMEOUT_MS = 8_000;

// Wait after the 1st, 2nd, ... failed send. The last delay repeats.
export const CARD_RETRY_DELAYS_MS = [
  60_000, // 1 minute
  5 * 60_000,
  15 * 60_000,
  60 * 60_000,
  4 * 60 * 60_000,
  24 * 60 * 60_000,
];

// How often the loop looks for friends who are behind and due.
export const CARD_DELIVERY_INTERVAL_MS = 60_000;

// Errors are shown in the UI; keep them short.
const MAX_ERROR_LENGTH = 200;

// Peers with a send in flight, across overlapping passes in this process.
const inFlight = new Set<string>();

export interface BroadcastResult {
  attempted: number;
  succeeded: number;
  failed: number;
}

export interface CardDeliveryDeps {
  identityService: IdentityService;
  trustStoreDb: TrustStoreDb;
  log: FastifyBaseLogger;
}

/**
 * Hash the contact card, so a peer's confirmed digest shows whether they have the current card.
 * Any change to the card (address, CA, name) changes the digest, with no revision to keep in step.
 * Used by the delivery pass and by the peers list.
 *
 * @complexity O(n) in the card size
 */
export function cardDigest(card: ContactCard): string {
  return createHash('sha256').update(JSON.stringify(card)).digest('hex');
}

/**
 * Whether a trusted peer has not yet confirmed the card with this digest.
 *
 * @complexity O(1)
 */
export function isBehind(peer: TrustStorePeer, digest: string): boolean {
  return peer.status === 'trusted' && peer.cardConfirmedDigest !== digest;
}

// A friend whose door did not answer the invite gets the card again, as an invite. A friend
// whose node did not give its card gets a new fetch, then the invite.
function needsCard(peer: TrustStorePeer, digest: string): boolean {
  return isBehind(peer, digest) || peer.status === 'invite_failed' || peer.status === 'card_pending';
}

/**
 * Send the current contact card to each trusted peer who is behind and due, one send per peer.
 * A friend whose invite got no answer gets the card as an invite again; their answer sets
 * their status. A failure schedules the next try from CARD_RETRY_DELAYS_MS.
 * Used by the minute loop, by broadcastContactCard, and by "Send now" and Retry (onlyPeerId).
 *
 * @complexity O(n) where n is the number of peers, plus one round-trip per peer sent to
 */
export async function deliverCardOnce(
  deps: CardDeliveryDeps,
  options: {
    now?: Date;
    /** Send to this one peer if it needs the card, even when its next try is not due. */
    onlyPeerId?: string;
  } = {},
): Promise<BroadcastResult> {
  const { identityService, trustStoreDb, log } = deps;
  const now = options.now ?? new Date();
  const identity = await identityService.getIdentity();

  if (!identity) {
    log.warn('card delivery: no identity yet, skipping');
    return { attempted: 0, succeeded: 0, failed: 0 };
  }

  const card = identity.contactCard;
  const digest = cardDigest(card);
  const peers = await trustStoreDb.listPeers();
  const targets = peers.filter((peer) => {
    if (!needsCard(peer, digest) || inFlight.has(peer.id)) return false;
    if (options.onlyPeerId) return peer.id === options.onlyPeerId;

    return !peer.cardNextAttemptAt || peer.cardNextAttemptAt.getTime() <= now.getTime();
  });

  if (targets.length === 0) {
    return { attempted: 0, succeeded: 0, failed: 0 };
  }

  for (const peer of targets) inFlight.add(peer.id);

  // One signed card for this pass. Its issued_at lets the friend refuse an older card later.
  const body = JSON.stringify({ signedCard: await identityService.getSignedCard() });
  const nowFriends: string[] = [];

  try {
    const results = await Promise.all(
      targets.map(async (peer) => {
        if (peer.status === 'card_pending') {
          const error = await fetchAndInvite(deps, peer, nowFriends);

          if (error) {
            log.warn({ peer: peer.nodeCode, err: error }, 'card delivery: card fetch failed');
            await recordFailure(trustStoreDb, peer, error, now);
          }

          return error === null;
        }

        if (peer.status === 'invite_failed') {
          const answer = await sendInvite(
            identityService,
            { endpoint: primaryEndpoint(peer), nodeCaPem: peer.nodeCaCertPem, hashDomain: peer.hashDomain },
            log,
            PER_PEER_TIMEOUT_MS,
          );

          if (answer.status === 'invite_failed') {
            await recordFailure(trustStoreDb, peer, answer.error ?? 'No answer', now);
            return false;
          }

          // The status change clears the schedule. "Not yet" waits for the friend to add us.
          await trustStoreDb.updatePeer(peer.id, { status: answer.status });
          if (answer.status === 'trusted') nowFriends.push(peer.id);
          return true;
        }

        const error = await sendCardTo(peer, body, identityService);

        if (error === null) {
          await trustStoreDb.updatePeer(peer.id, {
            cardConfirmedDigest: digest,
            cardNextAttemptAt: null,
            cardFailedAttempts: 0,
            cardLastError: null,
          });
          return true;
        }

        log.warn({ peer: peer.hashDomain, err: error }, 'card delivery: send to peer failed');
        await recordFailure(trustStoreDb, peer, error, now);
        return false;
      }),
    );

    const succeeded = results.filter(Boolean).length;
    const failed = results.length - succeeded;

    log.info({ attempted: targets.length, succeeded, failed }, 'card delivery: contact card sent');
    return { attempted: targets.length, succeeded, failed };
  } finally {
    for (const peer of targets) inFlight.delete(peer.id);

    // A new friend has no card update yet: send it now, not at the next minute pass.
    for (const id of nowFriends) sendCardSoon({ identityService, trustStoreDb, log }, id);
  }
}

/**
 * Make every trusted peer due now, then send the card to each one who is behind.
 * Used after the owner changes the public endpoint or Duck DNS, and when the public IP
 * changes. Peers that fail stay in the retry schedule, so the minute loop catches them up.
 *
 * @complexity O(n) where n is the number of peers, plus one round-trip per peer behind
 */
export async function broadcastContactCard(
  identityService: IdentityService,
  trustStoreDb: TrustStoreDb,
  log: FastifyBaseLogger,
): Promise<BroadcastResult> {
  const peers = await trustStoreDb.listPeers();

  for (const peer of peers) {
    if (peer.status === 'trusted' && peer.cardNextAttemptAt) {
      await trustStoreDb.updatePeer(peer.id, { cardNextAttemptAt: null });
    }
  }

  return deliverCardOnce({ identityService, trustStoreDb, log });
}

/**
 * Make a peer in the retry schedule due now, because a call from them shows they are online.
 * Only a peer with failed sends can be waiting; a send that works clears the count.
 * Used by the inbound proxy and the peer RPC routes after a peer's signature checks out.
 *
 * @complexity O(1)
 */
export async function nudgeCardDelivery(trustStoreDb: TrustStoreDb, peer: TrustStorePeer): Promise<void> {
  if (peer.cardFailedAttempts > 0 && peer.cardNextAttemptAt) {
    await trustStoreDb.updatePeer(peer.id, { cardNextAttemptAt: null });
  }
}

/**
 * Send the card to one friend now, in the background, and log a failure. A failed send
 * stays in the retry schedule, so the minute loop catches up.
 * Used when a friendship becomes mutual, so both sides show "has your latest card" at once.
 *
 * @complexity O(n) in the number of peers, plus one round trip
 */
export function sendCardSoon(deps: CardDeliveryDeps, peerId: string): void {
  deliverCardOnce(deps, { onlyPeerId: peerId }).catch((err) => {
    deps.log.warn({ err }, 'card delivery: send to a new friend failed');
  });
}

/**
 * Run deliverCardOnce at boot and then every CARD_DELIVERY_INTERVAL_MS.
 * Used by the gateway entry point, next to the connectivity loop.
 *
 * @complexity O(1) to start; each pass is O(n) in the number of peers
 */
export function startCardDeliveryLoop(
  deps: CardDeliveryDeps,
  intervalMs: number = CARD_DELIVERY_INTERVAL_MS,
): { stop(): void } {
  const run = () => {
    deliverCardOnce(deps).catch((err) => {
      deps.log.error({ err }, 'card delivery: unexpected error');
    });
  };

  run();
  const timer = setInterval(run, intervalMs);
  timer.unref();

  return {
    stop() {
      clearInterval(timer);
    },
  };
}

// Returns null when the peer confirmed the card, else a short error for the UI.
async function sendCardTo(
  peer: TrustStorePeer,
  body: string,
  identityService: IdentityService,
): Promise<string | null> {
  const endpoint = primaryEndpoint(peer);

  if (!endpoint) {
    return 'Friend has no address';
  }

  try {
    // Sign each send, so a retry hours later is inside the receiver's time window.
    const headers: Record<string, string> = { ...(await identityService.signRequest('POST', UPDATE_PATH, body)) };
    const response = await pinnedRequest({
      url: new URL(`${endpoint}${UPDATE_PATH}`),
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body,
      nodeCaPem: peer.nodeCaCertPem ?? undefined,
      hashDomain: peer.hashDomain ?? undefined,
      timeoutMs: PER_PEER_TIMEOUT_MS,
    });

    if (response.status < 200 || response.status >= 300) {
      return `Friend answered ${response.status}`;
    }

    return null;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return message.slice(0, MAX_ERROR_LENGTH);
  }
}

// Fetch a card_pending friend's card from the address in their code, then invite them.
// Returns null when the card is saved, else a short error for the UI. Adds the friend
// to nowFriends when the invite finds them already mutual.
async function fetchAndInvite(
  deps: CardDeliveryDeps,
  peer: TrustStorePeer,
  nowFriends: string[],
): Promise<string | null> {
  const address = primaryEndpoint(peer);

  if (!address || !peer.nodeCode) return 'Friend has no address';

  const fetched = await fetchFriendCard(address, peer.nodeCode, PER_PEER_TIMEOUT_MS);

  if (!fetched.ok) return fetched.error.slice(0, MAX_ERROR_LENGTH);

  // The friend's own invite may have brought the card while this fetch was on the way.
  const current = await deps.trustStoreDb.getPeerById(peer.id);

  if (current?.status !== 'card_pending') return null;

  const result = await completePendingFriend(deps, current, fetched.card, fetched.issuedAt, PER_PEER_TIMEOUT_MS);

  if (!result.ok) return result.error;
  if (result.status === 'trusted') nowFriends.push(peer.id);

  return null;
}

// Wait the next delay from CARD_RETRY_DELAYS_MS; the last delay repeats.
async function recordFailure(
  trustStoreDb: TrustStoreDb,
  peer: TrustStorePeer,
  error: string,
  now: Date,
): Promise<void> {
  const failedAttempts = peer.cardFailedAttempts + 1;
  const delay = CARD_RETRY_DELAYS_MS[Math.min(failedAttempts, CARD_RETRY_DELAYS_MS.length) - 1];

  await trustStoreDb.updatePeer(peer.id, {
    cardNextAttemptAt: new Date(now.getTime() + delay),
    cardFailedAttempts: failedAttempts,
    cardLastError: error,
  });
}

/** The HTTP reply for a card sent now: whether the friend has your latest card. */
export type SendCardNowResult =
  | {
      statusCode: 200 | 502;
      body: { ok: boolean; cardUpToDate: boolean; cardLastError: string | null; cardNextAttemptAt: Date | null };
    }
  | { statusCode: 400 | 404; body: { error: string } };

/**
 * Send your current card to one trusted friend now, outside the retry schedule, and say
 * whether they have it. Used by POST /peers/:id/send-card and POST /device-rpc/peers/:id/send-card.
 *
 * @complexity O(1) plus one network round trip
 */
export async function sendCardNow(deps: CardDeliveryDeps, id: string): Promise<SendCardNowResult> {
  const peer = await deps.trustStoreDb.getPeerById(id);

  if (!peer) return { statusCode: 404, body: { error: 'Peer not found' } };

  if (peer.status !== 'trusted') {
    return { statusCode: 400, body: { error: `Cannot send a card to a peer with status '${peer.status}'` } };
  }

  await deliverCardOnce(deps, { onlyPeerId: id });

  const [updated, identity] = await Promise.all([
    deps.trustStoreDb.getPeerById(id),
    deps.identityService.getIdentity(),
  ]);
  const cardUpToDate = !!updated && !!identity && updated.cardConfirmedDigest === cardDigest(identity.contactCard);

  return {
    statusCode: cardUpToDate ? 200 : 502,
    body: {
      ok: cardUpToDate,
      cardUpToDate,
      cardLastError: updated?.cardLastError ?? null,
      cardNextAttemptAt: updated?.cardNextAttemptAt ?? null,
    },
  };
}
