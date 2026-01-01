import { pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Node identity table.
 * Stores the node's cryptographic identity.
 * Only one row should exist per node.
 */
export const nodeIdentity = pgTable('node_identity', {
  id: serial('id').primaryKey(),
  nickname: text('nickname').notNull(),
  publicKey: text('public_key').notNull().unique(),
  // Private key encrypted with AES-256-GCM
  privateKeyEncrypted: text('private_key_encrypted').notNull(),
  // IV used for encryption (base64 encoded)
  encryptionIv: text('encryption_iv').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
