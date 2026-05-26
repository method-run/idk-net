import { pgTable, uuid, varchar, text, timestamp, jsonb } from 'drizzle-orm/pg-core';

/**
 * Stores hashed credentials for the node owner.
 * Single-row table for first-boot password setup and login verification.
 * Used by auth routes to validate login attempts.
 *
 * @complexity O(1) per query (single row)
 */
export const ownerCredentials = pgTable('owner_credentials', {
  id: uuid('id').primaryKey().defaultRandom(),
  username: varchar('username', { length: 255 }).notNull().default('owner'),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Stores the node's Ed25519 cryptographic identity.
 * Single-row table — key pair generated on first boot.
 * Used by the identity service to sign requests and generate contact cards.
 *
 * @complexity O(1) per query (single row)
 */
export const nodeIdentity = pgTable('node_identity', {
  id: uuid('id').primaryKey().defaultRandom(),
  nickname: varchar('nickname', { length: 64 }).notNull().default('my-node'),
  publicKey: text('public_key').notNull().unique(),
  hashDomain: varchar('hash_domain', { length: 8 }).notNull().default(''),
  privateKeyEncrypted: text('private_key_encrypted').notNull(),
  encryptionIv: text('encryption_iv').notNull(),
  nodeUrl: text('node_url'),
  tlsCertPem: text('tls_cert_pem'),
  tlsKeyEncrypted: text('tls_key_encrypted'),
  tlsKeyIv: text('tls_key_iv'),
  tlsFingerprint: text('tls_fingerprint'),
  // DuckDNS dynamic DNS integration (optional, admin opt-in). Token is encrypted
  // at rest with the same AEAD as the Ed25519 and TLS private keys.
  duckdnsHostname: text('duckdns_hostname'),
  duckdnsTokenEncrypted: text('duckdns_token_encrypted'),
  duckdnsTokenIv: text('duckdns_token_iv'),
  duckdnsLastCheckedAt: timestamp('duckdns_last_checked_at', { withTimezone: true }),
  duckdnsLastSuccessAt: timestamp('duckdns_last_success_at', { withTimezone: true }),
  duckdnsLastError: text('duckdns_last_error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Stores peers that the node owner has added to the trust store.
 * Each peer is identified by their Ed25519 public key.
 * Used by the trust store routes for peer CRUD and by auth middleware for access checks (Slice 5).
 *
 * @complexity O(1) per query (indexed on public_key)
 */
export const trustedPeers = pgTable('trusted_peers', {
  id: uuid('id').primaryKey().defaultRandom(),
  nickname: varchar('nickname', { length: 64 }).notNull(),
  publicKey: text('public_key').notNull().unique(),
  hashDomain: varchar('hash_domain', { length: 8 }).notNull().default(''),
  endpoints: jsonb('endpoints').notNull().$type<string[]>().default([]),
  status: varchar('status', { length: 20 }).notNull().default('trusted'),
  notes: text('notes'),
  addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeen: timestamp('last_seen', { withTimezone: true }),
  tlsFingerprint: text('tls_fingerprint'),
});
