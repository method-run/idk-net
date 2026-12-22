import { and, desc, eq, inArray } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { messages } from './schema.js';
import type { DeliveryFailure, Message, MessageStatus, MessengerDb } from '../types.js';
import type * as schema from './schema.js';

/**
 * Map a table row to a Message.
 *
 * @complexity O(1)
 */
function toMessage(row: typeof messages.$inferSelect): Message {
  return {
    id: row.id,
    friendHashDomain: row.friendHashDomain,
    direction: row.direction as Message['direction'],
    status: row.status as MessageStatus,
    failure: (row.failure as DeliveryFailure | null) ?? null,
    body: row.body,
    peerPublicKey: row.peerPublicKey,
    createdAt: row.createdAt,
  };
}

// Two messages with the same time keep one order: the id breaks the tie.
const NEWEST_FIRST = [desc(messages.createdAt), desc(messages.id)];

/**
 * Create a Drizzle-backed MessengerDb adapter.
 * Turns the MessengerDb interface into Drizzle ORM queries.
 * Used by the entry point to wire the real database into buildApp.
 *
 * @complexity O(1)
 */
export function createMessengerDb(db: PostgresJsDatabase<typeof schema>): MessengerDb {
  return {
    async listMessages(friendHashDomain, limit) {
      const rows = await db
        .select()
        .from(messages)
        .where(eq(messages.friendHashDomain, friendHashDomain))
        .orderBy(...NEWEST_FIRST)
        .limit(limit);

      return rows.reverse().map(toMessage);
    },

    async latestMessages() {
      const rows = await db
        .selectDistinctOn([messages.friendHashDomain])
        .from(messages)
        .orderBy(messages.friendHashDomain, ...NEWEST_FIRST);

      return rows.map(toMessage);
    },

    async createSent(friendHashDomain, body) {
      const [row] = await db
        .insert(messages)
        .values({ friendHashDomain, direction: 'sent', status: 'not_delivered', body })
        .returning();

      return toMessage(row);
    },

    async getSent(friendHashDomain, id) {
      const [row] = await db
        .select()
        .from(messages)
        .where(
          and(eq(messages.id, id), eq(messages.friendHashDomain, friendHashDomain), eq(messages.direction, 'sent')),
        );

      return row ? toMessage(row) : null;
    },

    async setStatus(id, status, failure) {
      const [row] = await db.update(messages).set({ status, failure }).where(eq(messages.id, id)).returning();

      return row ? toMessage(row) : null;
    },

    async createReceived(friendHashDomain, peerPublicKey, remoteId, body) {
      // A retry from the friend's node sends the same id again. The update changes nothing,
      // so the first copy stays, and returning() gives it back.
      const [row] = await db
        .insert(messages)
        .values({ friendHashDomain, direction: 'received', status: 'received', body, peerPublicKey, remoteId })
        .onConflictDoUpdate({
          target: [messages.friendHashDomain, messages.remoteId],
          set: { remoteId },
        })
        .returning();

      return toMessage(row);
    },

    async trimConversation(friendHashDomain, keep) {
      const oldest = db
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.friendHashDomain, friendHashDomain))
        .orderBy(...NEWEST_FIRST)
        .offset(keep);

      await db.delete(messages).where(inArray(messages.id, oldest));
    },
  };
}
