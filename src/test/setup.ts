import { sql } from 'drizzle-orm';
import { initDatabase, closeDatabase, resetDatabaseState } from '@/db/client';

const DATABASE_URL = process.env.DATABASE_URL;

/**
 * Global test setup - runs once before all test files.
 * Cleans database to ensure tests start with known state.
 * @complexity O(tableCount) - truncates each table
 */
export async function setup() {
  if (!DATABASE_URL) {
    console.log('No DATABASE_URL - skipping database setup');
    return;
  }

  // Ensure we're using a test database (safety check)
  if (!DATABASE_URL.includes('_test')) {
    console.warn(
      'WARNING: DATABASE_URL does not contain "_test". ' +
      'Consider using a dedicated test database to avoid data loss.'
    );
  }

  resetDatabaseState();
  const db = initDatabase({ connectionString: DATABASE_URL });

  // Truncate all tables before running tests
  await db.execute(sql`TRUNCATE node_identity, trusted_peers RESTART IDENTITY CASCADE`);

  console.log('Test database cleaned');
}

/**
 * Global test teardown - runs once after all test files.
 * Closes database connections to prevent hanging processes.
 * @complexity O(closeDatabase)
 */
export async function teardown() {
  await closeDatabase();
}
