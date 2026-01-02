import { drizzle, PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

export type Database = PostgresJsDatabase;

let db: Database | null = null;
let client: ReturnType<typeof postgres> | null = null;

export interface DatabaseConfig {
  connectionString: string;
  maxConnections?: number;
}

// Reasonable default for a single-node application.
const DEFAULT_MAX_CONNECTIONS = 10;

/**
 * Initialize the database connection pool for the application.
 * Must be called once at startup before any database operations.
 * @complexity O(1) - creates connection pool, doesn't query
 */
export function initDatabase(config: DatabaseConfig): Database {
  if (db) {
    throw new Error('Database already initialized');
  }

  client = postgres(config.connectionString, {
    max: config.maxConnections ?? DEFAULT_MAX_CONNECTIONS,
  });

  db = drizzle(client);
  return db;
}

/**
 * Get the initialized database instance for queries.
 * Throws if called before initDatabase - catches wiring bugs early.
 * @complexity O(1)
 */
export function getDatabase(): Database {
  if (!db) {
    throw new Error('Database not initialized. Call initDatabase first.');
  }

  return db;
}

/**
 * Gracefully close database connections on shutdown.
 * Allows in-flight queries to complete before closing.
 * @complexity O(activeConnections)
 */
export async function closeDatabase(): Promise<void> {
  if (client) {
    await client.end();
    client = null;
    db = null;
  }
}

/**
 * Reset database module state between test files.
 * Allows each test file to initialize its own connection.
 * @complexity O(1)
 */
export function resetDatabaseState(): void {
  client = null;
  db = null;
}
