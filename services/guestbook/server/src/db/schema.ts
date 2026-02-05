import { pgTable, uuid, varchar, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Stores guestbook entries from local and federated sources.
 * Each entry records who wrote it, what they said, and where it came from.
 * Used by the guestbook API routes to read and create entries.
 *
 * @complexity O(1) per query
 */
export const guestbookEntries = pgTable('guestbook_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  author: varchar('author', { length: 255 }).notNull(),
  body: text('body').notNull(),
  source: varchar('source', { length: 255 }).notNull().default('local'),
  peerPublicKey: text('peer_public_key'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
