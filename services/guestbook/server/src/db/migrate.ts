import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Two levels up from src/db/ to services/guestbook/server/
const MIGRATIONS_FOLDER = join(__dirname, '../../drizzle');

/**
 * Run Drizzle migrations against the guestbook database.
 * Called once on server startup before accepting connections.
 * Used by the guestbook entry point to ensure schema is up to date.
 *
 * @complexity O(n) where n is number of pending migrations
 */
export async function runMigrations(databaseUrl: string): Promise<void> {
  const sql = postgres(databaseUrl, { max: 1 });
  const db = drizzle(sql);

  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  await sql.end();
}
