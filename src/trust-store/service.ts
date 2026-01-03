import { eq, sql } from 'drizzle-orm';
import type { Database } from '@/db/client';
import {
  trustedPeers,
  type TrustedPeer,
  type PeerStatus,
  type AccessPolicy,
} from '@/db/schema';
import { parseContactCard, type ContactCard } from '@/identity/contact-card';

/**
 * Options when adding a peer to the trust store.
 */
export interface AddPeerOptions {
  notes?: string;
  status?: PeerStatus;
  accessPolicy?: AccessPolicy;
}

/**
 * Filters for listing peers.
 */
export interface ListPeersFilters {
  status?: PeerStatus;
  limit?: number;
  offset?: number;
}

/**
 * Result from listing peers with pagination info.
 */
export interface ListPeersResult {
  peers: TrustedPeer[];
  total: number;
}

/**
 * Fields that can be updated on a peer.
 */
export interface UpdatePeerFields {
  status?: PeerStatus;
  accessPolicy?: AccessPolicy;
  serviceExceptions?: string[];
  allowSharing?: boolean;
  notes?: string;
  endpoints?: string[];
}

/**
 * Trust store service interface.
 * Manages known peers and their access permissions.
 */
export interface TrustStoreService {
  addPeer(contactCard: ContactCard | string, options?: AddPeerOptions): Promise<TrustedPeer>;
  getPeerByPublicKey(publicKey: string): Promise<TrustedPeer | null>;
  listPeers(filters?: ListPeersFilters): Promise<ListPeersResult>;
  updatePeer(publicKey: string, updates: UpdatePeerFields): Promise<TrustedPeer | null>;
  removePeer(publicKey: string): Promise<boolean>;
  canAccessService(publicKey: string, serviceName: string): Promise<boolean>;
  updateLastSeen(publicKey: string): Promise<void>;
}

// Default pagination limit.
const DEFAULT_LIMIT = 50;
// Maximum pagination limit to prevent excessive queries.
const MAX_LIMIT = 200;

/**
 * Check if a peer can access a service based on their access policy.
 * Pure function - no I/O, fully testable in isolation.
 *
 * @complexity O(n) where n is serviceExceptions length
 */
function _checkAccessPolicy(
  peer: { status: PeerStatus; accessPolicy: AccessPolicy; serviceExceptions: string[] },
  serviceName: string
): boolean {
  if (peer.status !== 'trusted') {
    return false;
  }

  const isException = peer.serviceExceptions.includes(serviceName);

  if (peer.accessPolicy === 'allow_all') {
    // Allowed unless explicitly blocked
    return !isException;
  } else {
    // Blocked unless explicitly allowed
    return isException;
  }
}

/**
 * Create a trust store service for managing known peers.
 * Answers "do I know this peer?" and "what can they access?"
 *
 * @complexity O(1) - factory function, no I/O
 */
export function createTrustStoreService(db: Database): TrustStoreService {
  return {
    /**
     * Add a peer from their contact card.
     * Validates the card and stores peer with initial status.
     *
     * @complexity O(parseContactCard + dbInsert)
     */
    async addPeer(
      contactCardOrJson: ContactCard | string,
      options: AddPeerOptions = {}
    ): Promise<TrustedPeer> {
      const card =
        typeof contactCardOrJson === 'string'
          ? parseContactCard(contactCardOrJson)
          : contactCardOrJson;

      // Check for duplicate public key
      const existing = await db
        .select({ id: trustedPeers.id })
        .from(trustedPeers)
        .where(eq(trustedPeers.publicKey, card.public_key))
        .limit(1);

      if (existing.length > 0) {
        throw new Error('Peer with this public key already exists');
      }

      const [inserted] = await db
        .insert(trustedPeers)
        .values({
          nickname: card.nickname,
          publicKey: card.public_key,
          endpoints: card.endpoints,
          email: card.email,
          status: options.status ?? 'pending',
          accessPolicy: options.accessPolicy ?? 'allow_all',
          notes: options.notes,
        })
        .returning();

      return inserted;
    },

    /**
     * Look up a peer by their public key.
     * Optimized for frequent lookups (called on every authenticated request).
     *
     * @complexity O(1) - indexed query
     */
    async getPeerByPublicKey(publicKey: string): Promise<TrustedPeer | null> {
      const rows = await db
        .select()
        .from(trustedPeers)
        .where(eq(trustedPeers.publicKey, publicKey))
        .limit(1);

      return rows[0] ?? null;
    },

    /**
     * List peers with optional filters and pagination.
     * Returns peers and total count for UI pagination.
     *
     * @complexity O(n) where n is result set size
     */
    async listPeers(filters: ListPeersFilters = {}): Promise<ListPeersResult> {
      const limit = Math.min(filters.limit ?? DEFAULT_LIMIT, MAX_LIMIT);
      const offset = filters.offset ?? 0;

      // Build where clause
      const whereClause = filters.status
        ? eq(trustedPeers.status, filters.status)
        : undefined;

      // Get total count
      const countResult = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(trustedPeers)
        .where(whereClause);

      const total = countResult[0]?.count ?? 0;

      // Get paginated results
      let query = db.select().from(trustedPeers);

      if (whereClause) {
        query = query.where(whereClause) as typeof query;
      }

      const peers = await query.limit(limit).offset(offset);

      return { peers, total };
    },

    /**
     * Update a peer's status, permissions, or metadata.
     * Only updates provided fields (partial update).
     *
     * @complexity O(1) - indexed update
     */
    async updatePeer(
      publicKey: string,
      updates: UpdatePeerFields
    ): Promise<TrustedPeer | null> {
      // Filter out undefined values to get only provided fields
      const updateValues = Object.fromEntries(
        Object.entries(updates).filter(([, value]) => value !== undefined)
      );

      if (Object.keys(updateValues).length === 0) {
        return this.getPeerByPublicKey(publicKey);
      }

      const rows = await db
        .update(trustedPeers)
        .set(updateValues)
        .where(eq(trustedPeers.publicKey, publicKey))
        .returning();

      return rows[0] ?? null;
    },

    /**
     * Remove a peer from the trust store.
     * Idempotent - returns true even if peer didn't exist.
     *
     * @complexity O(1) - indexed delete
     */
    async removePeer(publicKey: string): Promise<boolean> {
      await db.delete(trustedPeers).where(eq(trustedPeers.publicKey, publicKey));

      return true;
    },

    /**
     * Check if a peer can access a specific service.
     * Delegates to pure checkAccessPolicy function after lookup.
     *
     * @complexity O(1) - indexed lookup + array search
     */
    async canAccessService(publicKey: string, serviceName: string): Promise<boolean> {
      const peer = await this.getPeerByPublicKey(publicKey);

      if (!peer) {
        return false;
      }

      return _checkAccessPolicy(peer, serviceName);
    },

    /**
     * Update the last_seen timestamp for a peer.
     * Called when receiving a valid request from a peer.
     *
     * @complexity O(1) - indexed update
     */
    async updateLastSeen(publicKey: string): Promise<void> {
      await db
        .update(trustedPeers)
        .set({ lastSeen: new Date() })
        .where(eq(trustedPeers.publicKey, publicKey));
    },
  };
}

// Implementation details exposed for unit testing
export const _test = { checkAccessPolicy: _checkAccessPolicy };
