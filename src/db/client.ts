import { drizzle, PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

export type Database = PostgresJsDatabase;

let db: Database | null = null;
let client: ReturnType<typeof postgres> | null = null;

export interface DatabaseConfig {
  connectionString: string;
  maxConnections?: number;
}

/**
 * Initialize database connection.
 * Call once at app startup.
 */
export function initDatabase(config: DatabaseConfig): Database {
  if (db) {
    throw new Error('Database already initialized');
  }

  client = postgres(config.connectionString, {
    max: config.maxConnections ?? 10,
  });

  db = drizzle(client);
  return db;
}

/**
 * Get the database instance.
 * Throws if not initialized.
 */
export function getDatabase(): Database {
  if (!db) {
    throw new Error('Database not initialized. Call initDatabase first.');
  }
  return db;
}

/**
 * Close database connection.
 * Call on shutdown.
 */
export async function closeDatabase(): Promise<void> {
  if (client) {
    await client.end();
    client = null;
    db = null;
  }
}

/**
 * Reset database state (for testing).
 */
export function resetDatabaseState(): void {
  client = null;
  db = null;
}
