import { eq, desc } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { trustedPeers } from './schema.js';
import { isUniqueViolation } from './errors.js';
import type * as schema from './schema.js';

/**
 * card_pending: you scanned or pasted their node code, but their node did not give its card,
 * so you have no keys yet; the card delivery loop fetches it on the retry schedule.
 * invited: you have their card, and their node has not added yours yet.
 * trusted: both of you added each other. invite_failed: their door did not answer the invite,
 * so the card delivery loop sends it again on the retry schedule.
 */
export type PeerStatus = 'trusted' | 'blocked' | 'invited' | 'invite_failed' | 'card_pending';

export interface TrustStorePeer {
  id: string;
  nickname: string;
  /** Null while card_pending. */
  publicKey: string | null;
  /** Null while card_pending. */
  hashDomain: string | null;
  endpoints: string[];
  status: PeerStatus;
  /** The status before a block, which unblock gives back; null when not blocked. */
  statusBeforeBlock: PeerStatus | null;
  notes: string | null;
  addedAt: Date;
  lastSeen: Date | null;
  /** Digest of our contact card that this peer last confirmed; null until the first confirm. */
  cardConfirmedDigest: string | null;
  /** When to send our card again; null means as soon as the peer is behind. */
  cardNextAttemptAt: Date | null;
  cardFailedAttempts: number;
  cardLastError: string | null;
  /** The node code that you scanned or pasted for this friend. */
  nodeCode: string | null;
  /** The friend's ML-DSA-87 key, from their card. Their requests must carry a signature by it. */
  mldsaPublicKey: string | null;
  /** The friend's node CA (ML-DSA-87). Calls to their door pin it. */
  nodeCaCertPem: string | null;
  /** When the friend signed the card you hold. An update must be newer. */
  cardIssuedAt: Date | null;
}

/** The fields that a friend's card v4 sets. */
export interface PeerCardFields {
  nodeCode?: string | null;
  mldsaPublicKey?: string | null;
  nodeCaCertPem?: string | null;
  cardIssuedAt?: Date | null;
}

/** The card-delivery fields of a peer, which only the card delivery code changes. */
export type CardDeliveryUpdate = Partial<
  Pick<TrustStorePeer, 'cardConfirmedDigest' | 'cardNextAttemptAt' | 'cardFailedAttempts' | 'cardLastError'>
>;

/**
 * Add a cleared retry schedule to an update that changes the status. One schedule serves
 * the invite before the friendship and the card updates after it, so each status starts
 * with fresh delays. Used by updatePeer in the real adapter and in the test mock.
 *
 * @complexity O(1)
 */
export function withScheduleReset<T extends { status?: PeerStatus } & CardDeliveryUpdate>(data: T): T {
  if (data.status === undefined) return data;

  return { cardNextAttemptAt: null, cardFailedAttempts: 0, cardLastError: null, ...data };
}

// The index that keeps each friend's node name unique (migration 0031).
const HASH_DOMAIN_INDEX = 'trusted_peers_hash_domain_unique';

/** Another friend already has this node name (`<hash>.idknet`). Callers answer 409. */
export class FriendNameTakenError extends Error {
  constructor() {
    super("Another friend's node already has this name");
    this.name = 'FriendNameTakenError';
  }
}

/**
 * Run one write, and turn a clash on the node-name index into FriendNameTakenError.
 * The callers check the name first; this covers two saves at the same moment.
 *
 * @complexity O(1) plus the write
 */
async function _guardName<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (isUniqueViolation(err, HASH_DOMAIN_INDEX)) throw new FriendNameTakenError();
    throw err;
  }
}

export interface TrustStoreDb {
  listPeers(): Promise<TrustStorePeer[]>;
  addPeer(
    data: {
      nickname: string;
      publicKey: string | null;
      hashDomain: string | null;
      endpoints: string[];
      status?: PeerStatus;
      notes?: string | null;
    } & PeerCardFields,
  ): Promise<TrustStorePeer>;
  updatePeer(
    id: string,
    data: {
      status?: PeerStatus;
      statusBeforeBlock?: PeerStatus | null;
      nickname?: string;
      notes?: string | null;
      endpoints?: string[];
      hashDomain?: string;
      publicKey?: string;
    } & CardDeliveryUpdate &
      PeerCardFields,
  ): Promise<TrustStorePeer | null>;
  removePeer(id: string): Promise<boolean>;
  getPeerById(id: string): Promise<TrustStorePeer | null>;
  getPeerByPublicKey(publicKey: string): Promise<TrustStorePeer | null>;
  getPeerByHashDomain(hashDomain: string): Promise<TrustStorePeer | null>;
  getPeerByNodeCode(nodeCode: string): Promise<TrustStorePeer | null>;
}

/**
 * Create a Drizzle-backed TrustStoreDb adapter.
 * Translates the TrustStoreDb interface into Drizzle ORM queries.
 * Used by the entry point to wire the real database into the trust store routes.
 *
 * @complexity O(1)
 */
export function createTrustStoreDb(db: PostgresJsDatabase<typeof schema>): TrustStoreDb {
  return {
    // Drizzle infers status as string from varchar; we cast since app logic constrains values.
    async listPeers() {
      return db.select().from(trustedPeers).orderBy(desc(trustedPeers.addedAt)) as Promise<TrustStorePeer[]>;
    },

    async addPeer(data) {
      const [peer] = await _guardName(() => db.insert(trustedPeers).values(data).returning());
      return peer as TrustStorePeer;
    },

    async updatePeer(id, data) {
      const [peer] = await _guardName(() =>
        db.update(trustedPeers).set(withScheduleReset(data)).where(eq(trustedPeers.id, id)).returning(),
      );
      return (peer as TrustStorePeer) ?? null;
    },

    async removePeer(id) {
      const result = await db.delete(trustedPeers).where(eq(trustedPeers.id, id)).returning();
      return result.length > 0;
    },

    async getPeerById(id) {
      const rows = await db.select().from(trustedPeers).where(eq(trustedPeers.id, id)).limit(1);
      return (rows[0] as TrustStorePeer) ?? null;
    },

    async getPeerByPublicKey(publicKey) {
      const rows = await db.select().from(trustedPeers).where(eq(trustedPeers.publicKey, publicKey)).limit(1);
      return (rows[0] as TrustStorePeer) ?? null;
    },

    async getPeerByHashDomain(hashDomain) {
      const rows = await db.select().from(trustedPeers).where(eq(trustedPeers.hashDomain, hashDomain)).limit(1);
      return (rows[0] as TrustStorePeer) ?? null;
    },

    async getPeerByNodeCode(nodeCode) {
      const rows = await db.select().from(trustedPeers).where(eq(trustedPeers.nodeCode, nodeCode)).limit(1);
      return (rows[0] as TrustStorePeer) ?? null;
    },
  };
}
