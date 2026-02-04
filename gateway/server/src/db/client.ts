import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.js';

/**
 * Create a Drizzle ORM client connected to the gateway database.
 * Returns both the db instance and a close function for cleanup.
 * Used by buildApp to inject the database dependency.
 *
 * @complexity O(1)
 */
export function createDbClient(databaseUrl: string) {
  const sql = postgres(databaseUrl);
  const db = drizzle(sql, { schema });

  return {
    db,
    close: () => sql.end(),
  };
}
