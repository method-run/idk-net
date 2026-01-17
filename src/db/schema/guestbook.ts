import { pgTable, text, timestamp, uuid, index } from 'drizzle-orm/pg-core';

/**
 * Guestbook entries table.
 * Stores signed messages from peers, with signatures for future verification.
 */
export const guestbookEntries = pgTable(
  'guestbook_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    peerNickname: text('peer_nickname').notNull(),
    peerPublicKey: text('peer_public_key').notNull(),
    message: text('message').notNull(),
    signature: text('signature').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_guestbook_created').on(table.createdAt)]
);

/**
 * TypeScript type for a guestbook entry record.
 */
export type GuestbookEntry = typeof guestbookEntries.$inferSelect;

/**
 * TypeScript type for inserting a guestbook entry.
 */
export type NewGuestbookEntry = typeof guestbookEntries.$inferInsert;
