import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { ownerCredentials } from './schema.js';
import type { AuthDb } from '../auth/routes.js';
import type * as schema from './schema.js';

/**
 * Create an AuthDb adapter backed by Drizzle ORM.
 * Translates auth route operations into database queries.
 * Used by the entry point to connect auth routes to real Postgres.
 *
 * @complexity O(1) per operation
 */
export function createAuthDb(db: PostgresJsDatabase<typeof schema>): AuthDb {
  return {
    async getCredentials() {
      const rows = await db.select().from(ownerCredentials).limit(1);

      if (rows.length === 0) {
        return null;
      }

      return {
        username: rows[0].username,
        passwordHash: rows[0].passwordHash,
      };
    },

    async createCredentials(username: string, passwordHash: string) {
      await db.insert(ownerCredentials).values({ username, passwordHash });
    },

    async updatePassword(passwordHash: string) {
      const rows = await db.select({ id: ownerCredentials.id }).from(ownerCredentials).limit(1);

      if (rows.length > 0) {
        await db.update(ownerCredentials).set({ passwordHash }).where(eq(ownerCredentials.id, rows[0].id));
      }
    },
  };
}
