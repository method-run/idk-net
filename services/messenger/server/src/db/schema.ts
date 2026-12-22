import { pgTable, uuid, varchar, text, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';

/**
 * Stores the messages of each conversation, one conversation per friend.
 * Each node keeps its own copy: the messages you sent and the messages your friends sent you.
 * Used by the messenger routes through createMessengerDb.
 *
 * @complexity O(log n) per indexed query
 */
export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** The friend's 8-character hash domain. It names the conversation. */
    friendHashDomain: varchar('friend_hash_domain', { length: 8 }).notNull(),
    /** `sent` (you wrote it) or `received` (the friend wrote it). */
    direction: varchar('direction', { length: 16 }).notNull(),
    /** `delivered` or `not_delivered` for a sent message, `received` for a received one. */
    status: varchar('status', { length: 16 }).notNull(),
    /** Why the last delivery failed: `unreachable`, `no-messenger`, `refused`, or `busy`. Null otherwise. */
    failure: varchar('failure', { length: 16 }),
    body: text('body').notNull(),
    /** The friend's public key, from the gateway's verified header. Received messages only. */
    peerPublicKey: text('peer_public_key'),
    /** The id of the message on the friend's node. Received messages only. It stops a retry from storing a copy. */
    remoteId: uuid('remote_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('messages_friend_created_idx').on(table.friendHashDomain, table.createdAt),
    uniqueIndex('messages_friend_remote_id_idx').on(table.friendHashDomain, table.remoteId),
  ],
);
