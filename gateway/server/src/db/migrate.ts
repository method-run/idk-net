import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

/**
 * Run Drizzle migrations against the gateway database.
 * Called once on server startup before accepting connections.
 * Used by the gateway entry point to ensure schema is up to date.
 *
 * @complexity O(n) where n is number of pending migrations
 */
export async function runMigrations(databaseUrl: string): Promise<void> {
  const sql = postgres(databaseUrl, { max: 1 });
  const db = drizzle(sql);

  await migrate(db, { migrationsFolder: './drizzle' });
  await sql.end();
}
