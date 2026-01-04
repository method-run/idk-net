import { pgTable, text, timestamp, boolean, uuid, jsonb, index } from 'drizzle-orm/pg-core';

/**
 * Peer status in the trust workflow.
 * owner: node administrator with full access (registered during first boot)
 * pending → trusted/blocked (owner reviews) → can be changed later
 */
export type PeerStatus = 'pending' | 'trusted' | 'blocked' | 'owner';

/**
 * Access policy for service permissions.
 * allow_all: access all services except those in exceptions
 * allow_specific: access only services listed in exceptions
 */
export type AccessPolicy = 'allow_all' | 'allow_specific';

/**
 * Trusted peers table.
 * Stores known peers and their access permissions.
 * The trust store answers "do I know this peer?" and "what can they access?"
 */
export const trustedPeers = pgTable(
  'trusted_peers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    nickname: text('nickname').notNull(),
    publicKey: text('public_key').notNull().unique(),
    endpoints: jsonb('endpoints').notNull().$type<string[]>().default([]),
    email: text('email'),
    accessPolicy: text('access_policy').notNull().$type<AccessPolicy>().default('allow_all'),
    // Services to exclude (allow_all) or include (allow_specific)
    serviceExceptions: jsonb('service_exceptions').notNull().$type<string[]>().default([]),
    allowSharing: boolean('allow_sharing').notNull().default(true),
    status: text('status').notNull().$type<PeerStatus>().default('pending'),
    notes: text('notes'),
    addedAt: timestamp('added_at').defaultNow().notNull(),
    lastSeen: timestamp('last_seen'),
  },
  (table) => [
    index('idx_trusted_peers_public_key').on(table.publicKey),
    index('idx_trusted_peers_status').on(table.status),
  ]
);

/**
 * TypeScript type for a trusted peer record.
 */
export type TrustedPeer = typeof trustedPeers.$inferSelect;

/**
 * TypeScript type for inserting a trusted peer.
 */
export type NewTrustedPeer = typeof trustedPeers.$inferInsert;
