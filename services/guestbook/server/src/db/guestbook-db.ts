import { desc } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { guestbookEntries } from './schema.js';
import type { GuestbookDb } from '../routes.js';
import type * as schema from './schema.js';

/**
 * Create a Drizzle-backed GuestbookDb adapter.
 * Translates the GuestbookDb interface into Drizzle ORM queries.
 * Used by the entry point to wire the real database into buildApp.
 *
 * @complexity O(1)
 */
export function createGuestbookDb(db: PostgresJsDatabase<typeof schema>): GuestbookDb {
  return {
    async getAllEntries() {
      const rows = await db
        .select()
        .from(guestbookEntries)
        .orderBy(desc(guestbookEntries.createdAt));

      return rows;
    },

    async createEntry(author: string, body: string, source: string, peerPublicKey: string | null) {
      const [entry] = await db
        .insert(guestbookEntries)
        .values({ author, body, source, peerPublicKey })
        .returning();

      return entry;
    },
  };
}
