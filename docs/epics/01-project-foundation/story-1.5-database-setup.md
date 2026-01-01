# Story 1.5: Database Setup

**Epic:** 01 - Project Foundation
**Estimated Effort:** 1-2 days

---

## Description

Set up PostgreSQL database connectivity with a type-safe query builder (Drizzle ORM) and migration system.

---

## Approach: TDD

1. Write test that tries to connect to database → Red
2. Add connection code → Green
3. Write test that runs a query → Red
4. Add query builder → Green
5. Write test that uses migrations → Red
6. Add migration system → Green

---

## Tasks

### Task 1.5.1: Install Database Dependencies (0.25 days)

**Input:** Docker environment with PostgreSQL
**Output:** Database libraries installed

**Dependencies:**
```json
{
  "dependencies": {
    "drizzle-orm": "^0.29.0",
    "postgres": "^3.4.0"
  },
  "devDependencies": {
    "drizzle-kit": "^0.20.0"
  }
}
```

**Test (TDD):**
```typescript
// Verify imports work
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
```

**Acceptance Criteria:**
- [ ] Drizzle ORM installed
- [ ] PostgreSQL driver installed
- [ ] TypeScript types work

---

### Task 1.5.2: Create Database Connection Module (0.5 days)

**Input:** Database dependencies
**Output:** Database client with connection management

**Interface Requirements:**
```typescript
// src/db/client.ts

import { drizzle, PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

export type Database = PostgresJsDatabase;

let db: Database | null = null;
let client: postgres.Sql | null = null;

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
```

**Test (TDD):**
```typescript
// src/db/client.test.ts
import { initDatabase, getDatabase, closeDatabase } from './client';

describe('Database Client', () => {
  const testConnectionString = process.env.DATABASE_URL
    || 'postgres://idk:idk@localhost:5432/idk_test';

  afterEach(async () => {
    await closeDatabase();
  });

  it('initializes database connection', () => {
    const db = initDatabase({ connectionString: testConnectionString });
    expect(db).toBeDefined();
  });

  it('throws if initialized twice', () => {
    initDatabase({ connectionString: testConnectionString });
    expect(() => initDatabase({ connectionString: testConnectionString }))
      .toThrow('Database already initialized');
  });

  it('getDatabase returns instance after init', () => {
    initDatabase({ connectionString: testConnectionString });
    const db = getDatabase();
    expect(db).toBeDefined();
  });

  it('getDatabase throws before init', () => {
    expect(() => getDatabase()).toThrow('Database not initialized');
  });

  it('can run a simple query', async () => {
    const db = initDatabase({ connectionString: testConnectionString });
    const result = await db.execute('SELECT 1 as num');
    expect(result[0].num).toBe(1);
  });
});
```

**Acceptance Criteria:**
- [ ] `initDatabase()` creates connection
- [ ] `getDatabase()` returns instance
- [ ] `closeDatabase()` cleans up
- [ ] Queries execute successfully
- [ ] Connection pooling works

---

### Task 1.5.3: Create Migration System (0.5 days)

**Input:** Database client
**Output:** Migration tooling with Drizzle Kit

**Interface Requirements:**
```typescript
// drizzle.config.ts
import type { Config } from 'drizzle-kit';

export default {
  schema: './src/db/schema/*.ts',
  out: './src/db/migrations',
  driver: 'pg',
  dbCredentials: {
    connectionString: process.env.DATABASE_URL!,
  },
} satisfies Config;
```

```json
// package.json scripts
{
  "scripts": {
    "db:generate": "drizzle-kit generate:pg",
    "db:migrate": "tsx src/db/migrate.ts",
    "db:studio": "drizzle-kit studio"
  }
}
```

```typescript
// src/db/migrate.ts
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { initDatabase, closeDatabase } from './client';

async function runMigrations() {
  const db = initDatabase({
    connectionString: process.env.DATABASE_URL!,
  });

  console.log('Running migrations...');
  await migrate(db, { migrationsFolder: './src/db/migrations' });
  console.log('Migrations complete.');

  await closeDatabase();
}

runMigrations().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
```

**Test (TDD):**
```bash
# Test 1: Generate migration from schema
npm run db:generate
# Expected: Creates migration file in src/db/migrations/

# Test 2: Run migrations
npm run db:migrate
# Expected: "Migrations complete." message

# Test 3: Migrations are idempotent
npm run db:migrate
# Expected: No errors, no duplicate changes
```

**Acceptance Criteria:**
- [ ] `npm run db:generate` creates migrations from schema
- [ ] `npm run db:migrate` applies migrations
- [ ] Migrations are tracked in `drizzle_migrations` table
- [ ] Running migrations twice is safe

---

### Task 1.5.4: Create Initial Schema (0.25 days)

**Input:** Migration system
**Output:** First migration proving system works

**Interface Requirements:**
```typescript
// src/db/schema/meta.ts
import { pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * System metadata table.
 * Used to verify database connectivity and schema version.
 */
export const systemMeta = pgTable('system_meta', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});
```

**Test (TDD):**
```typescript
// src/db/schema/meta.test.ts
import { eq } from 'drizzle-orm';
import { initDatabase, closeDatabase, getDatabase } from '../client';
import { systemMeta } from './meta';

describe('System Meta Schema', () => {
  beforeAll(async () => {
    initDatabase({
      connectionString: process.env.DATABASE_URL!
    });
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it('can insert and read metadata', async () => {
    const db = getDatabase();

    // Insert
    await db.insert(systemMeta).values({
      key: 'test_key',
      value: 'test_value',
    }).onConflictDoUpdate({
      target: systemMeta.key,
      set: { value: 'test_value' },
    });

    // Read
    const result = await db
      .select()
      .from(systemMeta)
      .where(eq(systemMeta.key, 'test_key'));

    expect(result).toHaveLength(1);
    expect(result[0].value).toBe('test_value');
  });
});
```

**Acceptance Criteria:**
- [ ] Schema defined in TypeScript
- [ ] Migration generated from schema
- [ ] Table created in database
- [ ] CRUD operations work

---

### Task 1.5.5: Add Database Reset Script (0.25 days)

**Input:** Migration system
**Output:** Script to reset database for development

**Interface Requirements:**
```typescript
// src/db/reset.ts
import postgres from 'postgres';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { drizzle } from 'drizzle-orm/postgres-js';

async function resetDatabase() {
  const connectionString = process.env.DATABASE_URL!;

  // Connect to postgres db to drop/create
  const adminUrl = connectionString.replace(/\/[^/]+$/, '/postgres');
  const adminClient = postgres(adminUrl);

  const dbName = new URL(connectionString).pathname.slice(1);

  console.log(`Dropping database ${dbName}...`);
  await adminClient.unsafe(`DROP DATABASE IF EXISTS "${dbName}"`);

  console.log(`Creating database ${dbName}...`);
  await adminClient.unsafe(`CREATE DATABASE "${dbName}"`);

  await adminClient.end();

  // Run migrations on fresh db
  const client = postgres(connectionString);
  const db = drizzle(client);

  console.log('Running migrations...');
  await migrate(db, { migrationsFolder: './src/db/migrations' });

  await client.end();
  console.log('Database reset complete.');
}

resetDatabase().catch((err) => {
  console.error('Reset failed:', err);
  process.exit(1);
});
```

```json
// package.json
{
  "scripts": {
    "db:reset": "tsx src/db/reset.ts"
  }
}
```

**Test (TDD):**
```bash
# Test: Reset and migrate fresh
npm run db:reset
# Expected: Database dropped, created, migrations applied
```

**Acceptance Criteria:**
- [ ] `npm run db:reset` drops and recreates database
- [ ] Migrations run on fresh database
- [ ] Works even if database doesn't exist yet

---

## Definition of Done

- [ ] All tasks completed
- [ ] All tests pass
- [ ] Database connects from app
- [ ] Migrations work
- [ ] Reset script works
- [ ] Schema is type-safe
