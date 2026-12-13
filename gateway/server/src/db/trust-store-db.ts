import { eq, desc } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { trustedPeers } from './schema.js';
import type * as schema from './schema.js';

export type PeerStatus = 'trusted' | 'blocked' | 'pending_inbound' | 'invited' | 'invite_failed';

export interface TrustStorePeer {
  id: string;
  nickname: string;
  publicKey: string;
  hashDomain: string;
  endpoints: string[];
  tlsFingerprint: string | null;
  tlsCaCertPem: string | null;
  status: PeerStatus;
  notes: string | null;
  addedAt: Date;
  lastSeen: Date | null;
  /** Digest of our contact card that this peer last confirmed; null until the first confirm. */
  cardConfirmedDigest: string | null;
  /** When to send our card again; null means as soon as the peer is behind. */
  cardNextAttemptAt: Date | null;
  cardFailedAttempts: number;
  cardLastError: string | null;
}

/** The card-delivery fields of a peer, which only the card delivery code changes. */
export type CardDeliveryUpdate = Partial<
  Pick<TrustStorePeer, 'cardConfirmedDigest' | 'cardNextAttemptAt' | 'cardFailedAttempts' | 'cardLastError'>
>;

export interface TrustStoreDb {
  listPeers(): Promise<TrustStorePeer[]>;
  addPeer(data: {
    nickname: string;
    publicKey: string;
    hashDomain: string;
    endpoints: string[];
    tlsFingerprint?: string | null;
    tlsCaCertPem?: string | null;
    status?: PeerStatus;
    notes?: string | null;
  }): Promise<TrustStorePeer>;
  updatePeer(
    id: string,
    data: {
      status?: PeerStatus;
      nickname?: string;
      notes?: string | null;
      endpoints?: string[];
      tlsFingerprint?: string | null;
      tlsCaCertPem?: string | null;
    } & CardDeliveryUpdate,
  ): Promise<TrustStorePeer | null>;
  removePeer(id: string): Promise<boolean>;
  getPeerById(id: string): Promise<TrustStorePeer | null>;
  getPeerByPublicKey(publicKey: string): Promise<TrustStorePeer | null>;
  getPeerByHashDomain(hashDomain: string): Promise<TrustStorePeer | null>;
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
      const [peer] = await db.insert(trustedPeers).values(data).returning();
      return peer as TrustStorePeer;
    },

    async updatePeer(id, data) {
      const [peer] = await db.update(trustedPeers).set(data).where(eq(trustedPeers.id, id)).returning();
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
  };
}
