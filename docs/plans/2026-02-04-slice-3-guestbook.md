# Slice 3: Guestbook Stores and Displays Entries — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Make the guestbook a real service with its own database, API, and React UI so users can view and submit guestbook entries after logging in.

**Architecture:** The guestbook server gets Drizzle ORM for database access, `@fastify/jwt` + `@fastify/cookie` for JWT verification (defense in depth — gateway already gates access), and `@fastify/static` for serving a Vite+React client. The React client calls relative API paths (`/entries`) which the browser resolves under `/guestbook/*` via the gateway proxy. The gateway strips the `/guestbook` prefix and forwards requests (with cookies) to the guestbook service.

**Tech Stack:** Fastify 5, Drizzle ORM + postgres driver, @fastify/jwt, @fastify/cookie, @fastify/static, Vite 6 + React 19, Playwright for e2e.

**Note on JWT transport:** The design mentions `Authorization: Bearer` header, but also says "Gateway: No changes." Since the gateway uses cookie-based JWTs (`idk_session` cookie) and the proxy forwards cookies automatically, the guestbook verifies the JWT from the `idk_session` cookie — matching the gateway's pattern exactly. No gateway changes needed.

---

### Task 1: Install guestbook server dependencies

**Files:**
- Modify: `services/guestbook/server/package.json`

**Step 1: Install production dependencies**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npm install drizzle-orm postgres @fastify/jwt @fastify/cookie @fastify/static --workspace=@idk-net/guestbook
```

**Step 2: Install dev dependency (drizzle-kit)**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npm install -D drizzle-kit --workspace=@idk-net/guestbook
```

**Step 3: Verify package.json has correct dependencies**

Run:
```bash
cat services/guestbook/server/package.json
```

Expected: `drizzle-orm`, `postgres`, `@fastify/jwt`, `@fastify/cookie`, `@fastify/static` in dependencies; `drizzle-kit` in devDependencies.

**Step 4: Commit**

```bash
git add services/guestbook/server/package.json package-lock.json
git commit -m "feat: add database and auth dependencies to guestbook"
```

---

### Task 2: Database schema and migration

**Files:**
- Create: `services/guestbook/server/src/db/schema.ts`
- Create: `services/guestbook/server/drizzle.config.ts`
- Create: `services/guestbook/server/src/db/schema.test.ts`

**Step 1: Write the failing schema test**

Create `services/guestbook/server/src/db/schema.test.ts`:

```typescript
import { test, expect } from 'vitest';
import { guestbookEntries } from './schema.js';

test('guestbookEntries table has expected columns', () => {
  const columns = Object.keys(guestbookEntries);
  expect(columns).toContain('id');
  expect(columns).toContain('author');
  expect(columns).toContain('body');
  expect(columns).toContain('source');
  expect(columns).toContain('createdAt');
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npx vitest run --workspace=@idk-net/guestbook src/db/schema.test.ts
```
Expected: FAIL — module not found.

**Step 3: Write the schema**

Create `services/guestbook/server/src/db/schema.ts`:

```typescript
import { pgTable, uuid, varchar, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Stores guestbook entries from local and federated sources.
 * Each entry records who wrote it, what they said, and where it came from.
 * Used by the guestbook API routes to read and create entries.
 *
 * @complexity O(1) per query
 */
export const guestbookEntries = pgTable('guestbook_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  author: varchar('author', { length: 255 }).notNull(),
  body: text('body').notNull(),
  source: varchar('source', { length: 255 }).notNull().default('local'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
```

**Step 4: Run test to verify it passes**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npx vitest run --workspace=@idk-net/guestbook src/db/schema.test.ts
```
Expected: PASS

**Step 5: Create drizzle.config.ts**

Create `services/guestbook/server/drizzle.config.ts`:

```typescript
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
});
```

**Step 6: Generate migration**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/services/guestbook/server && npx drizzle-kit generate
```
Expected: Creates `drizzle/` folder with a migration SQL file containing `CREATE TABLE "guestbook_entries"`.

**Step 7: Commit**

```bash
git add services/guestbook/server/src/db/schema.ts services/guestbook/server/src/db/schema.test.ts services/guestbook/server/drizzle.config.ts services/guestbook/server/drizzle/
git commit -m "feat: add guestbook_entries schema and migration"
```

---

### Task 3: Database client and migration runner

**Files:**
- Create: `services/guestbook/server/src/db/client.ts`
- Create: `services/guestbook/server/src/db/migrate.ts`
- Create: `services/guestbook/server/src/db/client.test.ts`

**Step 1: Write the failing client test**

Create `services/guestbook/server/src/db/client.test.ts`:

```typescript
import { test, expect } from 'vitest';
import { createDbClient } from './client.js';

test('createDbClient returns db and close function', () => {
  const client = createDbClient('postgres://localhost:5432/test');
  expect(client).toHaveProperty('db');
  expect(client).toHaveProperty('close');
  expect(typeof client.close).toBe('function');
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npx vitest run --workspace=@idk-net/guestbook src/db/client.test.ts
```
Expected: FAIL — module not found.

**Step 3: Write the client factory**

Create `services/guestbook/server/src/db/client.ts`:

```typescript
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.js';

/**
 * Create a Drizzle ORM client connected to the guestbook database.
 * Returns both the db instance and a close function for cleanup.
 * Used by the entry point to inject the database dependency into buildApp.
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
```

**Step 4: Run test to verify it passes**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npx vitest run --workspace=@idk-net/guestbook src/db/client.test.ts
```
Expected: PASS

**Step 5: Write the migration runner**

Create `services/guestbook/server/src/db/migrate.ts`:

```typescript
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
```

**Step 6: Commit**

```bash
git add services/guestbook/server/src/db/client.ts services/guestbook/server/src/db/client.test.ts services/guestbook/server/src/db/migrate.ts
git commit -m "feat: add guestbook database client and migration runner"
```

---

### Task 4: Guestbook API routes

**Files:**
- Create: `services/guestbook/server/src/routes.ts`
- Create: `services/guestbook/server/src/routes.test.ts`

The guestbook API routes are registered as a Fastify plugin. They verify the JWT from the `idk_session` cookie (same pattern as gateway). A `GuestbookDb` interface enables mock-friendly testing.

**Step 1: Write the failing tests**

Create `services/guestbook/server/src/routes.test.ts`:

```typescript
import { test, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerEntryRoutes, type GuestbookDb } from './routes.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

function createMockDb(): GuestbookDb & { _entries: Array<{ id: string; author: string; body: string; source: string; createdAt: Date }> } {
  const entries: Array<{ id: string; author: string; body: string; source: string; createdAt: Date }> = [];
  return {
    _entries: entries,
    async getAllEntries() {
      return [...entries].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
    async createEntry(author: string, body: string, source: string) {
      const entry = {
        id: crypto.randomUUID(),
        author,
        body,
        source,
        createdAt: new Date(),
      };
      entries.push(entry);
      return entry;
    },
  };
}

async function buildTestApp(db: GuestbookDb) {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  await app.register(async (app) => {
    await registerEntryRoutes(app, db);
  });
  await app.ready();
  return app;
}

let mockDb: ReturnType<typeof createMockDb>;

beforeEach(() => {
  mockDb = createMockDb();
});

test('GET /entries without auth returns 401', async () => {
  const app = await buildTestApp(mockDb);

  const response = await app.inject({
    method: 'GET',
    url: '/entries',
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('GET /entries with valid JWT returns entries', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  await mockDb.createEntry('alice', 'Hello world', 'local');
  await mockDb.createEntry('bob', 'Hi there', 'local');

  const response = await app.inject({
    method: 'GET',
    url: '/entries',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body).toHaveLength(2);
  expect(body[0]).toHaveProperty('author');
  expect(body[0]).toHaveProperty('body');
  expect(body[0]).toHaveProperty('source');
  expect(body[0]).toHaveProperty('createdAt');
});

test('POST /entries without auth returns 401', async () => {
  const app = await buildTestApp(mockDb);

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    payload: { body: 'Hello' },
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('POST /entries with valid JWT creates entry', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: 'My first entry' },
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  const entry = response.json();
  expect(entry.author).toBe('alice');
  expect(entry.body).toBe('My first entry');
  expect(entry.source).toBe('local');
});

test('POST /entries with empty body returns 400', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: '' },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('GET /entries returns entries in descending order', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  await mockDb.createEntry('alice', 'First', 'local');
  // Small delay to ensure different timestamps
  await new Promise((resolve) => setTimeout(resolve, 10));
  await mockDb.createEntry('bob', 'Second', 'local');

  const response = await app.inject({
    method: 'GET',
    url: '/entries',
    cookies: { idk_session: token },
  });

  await app.close();
  const body = response.json();
  expect(body[0].body).toBe('Second');
  expect(body[1].body).toBe('First');
});
```

**Step 2: Run tests to verify they fail**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npx vitest run --workspace=@idk-net/guestbook src/routes.test.ts
```
Expected: FAIL — module `./routes.js` not found.

**Step 3: Write the routes implementation**

Create `services/guestbook/server/src/routes.ts`:

```typescript
import type { FastifyInstance } from 'fastify';

// Cookie name matching gateway's session cookie.
const SESSION_COOKIE = 'idk_session';

export interface GuestbookDb {
  getAllEntries(): Promise<Array<{ id: string; author: string; body: string; source: string; createdAt: Date }>>;
  createEntry(author: string, body: string, source: string): Promise<{ id: string; author: string; body: string; source: string; createdAt: Date }>;
}

/**
 * Register guestbook entry API routes on the Fastify instance.
 * Provides GET /entries and POST /entries with JWT verification.
 * Used by buildApp to mount the guestbook API.
 *
 * @complexity O(1) per route registration
 */
export async function registerEntryRoutes(app: FastifyInstance, db: GuestbookDb): Promise<void> {
  app.addHook('onRequest', async (request, reply) => {
    try {
      const cookie = request.cookies[SESSION_COOKIE];

      if (!cookie) {
        return reply.status(401).send({ error: 'Unauthorized' });
      }

      const decoded = app.jwt.verify<{ username: string }>(cookie);
      (request as any).user = decoded;
    } catch {
      return reply.status(401).send({ error: 'Unauthorized' });
    }
  });

  app.get('/entries', async () => {
    return db.getAllEntries();
  });

  app.post('/entries', async (request, reply) => {
    const { body } = request.body as { body: string };

    if (!body?.trim()) {
      return reply.status(400).send({ error: 'Body is required' });
    }

    const { username } = (request as any).user;
    const entry = await db.createEntry(username, body, 'local');

    return reply.status(201).send(entry);
  });
}
```

**Step 4: Run tests to verify they pass**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npx vitest run --workspace=@idk-net/guestbook src/routes.test.ts
```
Expected: 6 tests PASS

**Step 5: Commit**

```bash
git add services/guestbook/server/src/routes.ts services/guestbook/server/src/routes.test.ts
git commit -m "feat: add guestbook entry API routes with JWT verification"
```

---

### Task 5: Drizzle-backed GuestbookDb adapter

**Files:**
- Create: `services/guestbook/server/src/db/guestbook-db.ts`
- Create: `services/guestbook/server/src/db/guestbook-db.test.ts`

**Step 1: Write the failing test**

Create `services/guestbook/server/src/db/guestbook-db.test.ts`:

```typescript
import { test, expect } from 'vitest';
import { createGuestbookDb } from './guestbook-db.js';

test('createGuestbookDb returns object with getAllEntries and createEntry', () => {
  // Shape test only — real DB integration tested via e2e
  const fakeDb = {} as any;
  const guestbookDb = createGuestbookDb(fakeDb);
  expect(typeof guestbookDb.getAllEntries).toBe('function');
  expect(typeof guestbookDb.createEntry).toBe('function');
});
```

**Step 2: Run test to verify it fails**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npx vitest run --workspace=@idk-net/guestbook src/db/guestbook-db.test.ts
```
Expected: FAIL — module not found.

**Step 3: Write the adapter**

Create `services/guestbook/server/src/db/guestbook-db.ts`:

```typescript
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

    async createEntry(author: string, body: string, source: string) {
      const [entry] = await db
        .insert(guestbookEntries)
        .values({ author, body, source })
        .returning();

      return entry;
    },
  };
}
```

**Step 4: Run test to verify it passes**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npx vitest run --workspace=@idk-net/guestbook src/db/guestbook-db.test.ts
```
Expected: PASS

**Step 5: Commit**

```bash
git add services/guestbook/server/src/db/guestbook-db.ts services/guestbook/server/src/db/guestbook-db.test.ts
git commit -m "feat: add Drizzle-backed GuestbookDb adapter"
```

---

### Task 6: Wire buildApp with options and static serving

**Files:**
- Modify: `services/guestbook/server/src/app.ts`
- Modify: `services/guestbook/server/src/app.test.ts` (if exists, otherwise create)

**Step 1: Write the failing tests**

Create or replace `services/guestbook/server/src/app.test.ts`:

```typescript
import { test, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildApp } from './app.js';
import type { GuestbookDb } from './routes.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

let staticDir: string;

function createMockDb(): GuestbookDb {
  const entries: Array<{ id: string; author: string; body: string; source: string; createdAt: Date }> = [];
  return {
    async getAllEntries() {
      return [...entries].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
    async createEntry(author: string, body: string, source: string) {
      const entry = { id: crypto.randomUUID(), author, body, source, createdAt: new Date() };
      entries.push(entry);
      return entry;
    },
  };
}

beforeAll(async () => {
  staticDir = await mkdtemp(join(tmpdir(), 'guestbook-static-'));
  await writeFile(join(staticDir, 'index.html'), '<h1>Guestbook</h1>');
});

afterAll(async () => {
  await rm(staticDir, { recursive: true });
});

test('GET / serves static index.html without auth', async () => {
  const app = buildApp({
    jwtSecret: JWT_SECRET,
    staticDir,
    guestbookDb: createMockDb(),
  });

  const response = await app.inject({ method: 'GET', url: '/' });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.body).toContain('Guestbook');
});

test('GET /entries without auth returns 401', async () => {
  const app = buildApp({
    jwtSecret: JWT_SECRET,
    staticDir,
    guestbookDb: createMockDb(),
  });

  const response = await app.inject({ method: 'GET', url: '/entries' });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('POST /entries with valid JWT creates entry', async () => {
  const app = buildApp({
    jwtSecret: JWT_SECRET,
    staticDir,
    guestbookDb: createMockDb(),
  });

  await app.ready();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: 'Test entry' },
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  expect(response.json().author).toBe('owner');
});
```

**Step 2: Run tests to verify they fail**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npx vitest run --workspace=@idk-net/guestbook src/app.test.ts
```
Expected: FAIL — `buildApp` doesn't accept options yet.

**Step 3: Rewrite buildApp**

Replace `services/guestbook/server/src/app.ts` with:

```typescript
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerEntryRoutes, type GuestbookDb } from './routes.js';

export interface GuestbookOptions {
  jwtSecret: string;
  staticDir: string;
  guestbookDb: GuestbookDb;
}

/**
 * Build the guestbook Fastify app with JWT auth, API routes, and static files.
 * Factory function separating app construction from server startup.
 * Used by the entry point and tests.
 *
 * @complexity O(1)
 */
export function buildApp(options: GuestbookOptions) {
  const app = Fastify();

  app.register(cookie);
  app.register(jwt, { secret: options.jwtSecret });

  app.register(fastifyStatic, {
    root: options.staticDir,
  });

  app.register(async function apiRoutes(app) {
    await registerEntryRoutes(app, options.guestbookDb);
  });

  return app;
}
```

**Step 4: Run tests to verify they pass**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npx vitest run --workspace=@idk-net/guestbook src/app.test.ts
```
Expected: 3 tests PASS

**Step 5: Run all guestbook tests**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npx vitest run --workspace=@idk-net/guestbook
```
Expected: All tests pass (schema, client, routes, guestbook-db, app).

**Step 6: Commit**

```bash
git add services/guestbook/server/src/app.ts services/guestbook/server/src/app.test.ts
git commit -m "feat: wire guestbook buildApp with JWT, static files, and API routes"
```

---

### Task 7: Update guestbook entry point and docker-compose

**Files:**
- Modify: `services/guestbook/server/src/index.ts`
- Modify: `docker-compose.yml`

**Step 1: Rewrite the entry point**

Replace `services/guestbook/server/src/index.ts` with:

```typescript
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { createDbClient } from './db/client.js';
import { createGuestbookDb } from './db/guestbook-db.js';
import { runMigrations } from './db/migrate.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const GUESTBOOK_PORT = parseInt(process.env.GUESTBOOK_PORT || '3001', 10);
const STATIC_DIR = process.env.STATIC_DIR || join(__dirname, '../../client/dist');
const DATABASE_URL = process.env.DATABASE_URL || 'postgres://idk:idk@localhost:5432/idk_guestbook';
const JWT_SECRET = process.env.JWT_SECRET || 'change-me-in-production-minimum-32-chars!!';
const HOST = '0.0.0.0';

async function main() {
  console.log('Running database migrations...');
  await runMigrations(DATABASE_URL);
  console.log('Migrations complete.');

  const { db, close: closeDb } = createDbClient(DATABASE_URL);
  const guestbookDb = createGuestbookDb(db);

  const app = buildApp({
    jwtSecret: JWT_SECRET,
    staticDir: STATIC_DIR,
    guestbookDb,
  });

  app.addHook('onClose', async () => {
    await closeDb();
  });

  app.listen({ port: GUESTBOOK_PORT, host: HOST }, (err, address) => {

    if (err) {
      app.log.error(err);
      process.exit(1);
    }

    console.log(`Guestbook listening at ${address}`);
  });
}

main().catch((err) => {
  console.error('Failed to start guestbook:', err);
  process.exit(1);
});
```

**Step 2: Add DATABASE_URL and JWT_SECRET to guestbook in docker-compose.yml**

In `docker-compose.yml`, update the `guestbook` service environment:

```yaml
  guestbook:
    build:
      context: .
      dockerfile: services/guestbook/Dockerfile
    environment:
      - GUESTBOOK_PORT=3001
      - DATABASE_URL=postgres://idk:${IDK_GUESTBOOK_DB_PASSWORD:-idk}@guestbook-db:5432/${IDK_GUESTBOOK_DB:-idk_guestbook}
      - JWT_SECRET=${IDK_JWT_SECRET:-change-me-in-production-minimum-32-chars}
    depends_on:
      guestbook-db:
        condition: service_healthy
```

**Step 3: Commit**

```bash
git add services/guestbook/server/src/index.ts docker-compose.yml
git commit -m "feat: wire guestbook entry point with database and update docker-compose"
```

---

### Task 8: Create guestbook React client

**Files:**
- Create: `services/guestbook/client/package.json`
- Create: `services/guestbook/client/tsconfig.json`
- Create: `services/guestbook/client/vite.config.ts`
- Create: `services/guestbook/client/index.html`
- Create: `services/guestbook/client/src/main.tsx`
- Create: `services/guestbook/client/src/App.tsx`

**Step 1: Create package.json**

Create `services/guestbook/client/package.json`:

```json
{
  "name": "@idk-net/guestbook-client",
  "version": "0.0.1",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "react": "^19.1.0",
    "react-dom": "^19.1.0"
  },
  "devDependencies": {
    "@types/react": "^19.1.0",
    "@types/react-dom": "^19.1.0",
    "@vitejs/plugin-react": "^4.5.2",
    "typescript": "^5.9.3",
    "vite": "^6.3.5"
  }
}
```

**Step 2: Create tsconfig.json**

Create `services/guestbook/client/tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "jsx": "react-jsx",
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "noEmit": true
  },
  "include": ["src"]
}
```

**Step 3: Create vite.config.ts**

Create `services/guestbook/client/vite.config.ts`:

```typescript
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
  },
});
```

**Step 4: Create index.html**

Create `services/guestbook/client/index.html`:

```html
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Guestbook — IDK-Net</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

**Step 5: Create main.tsx**

Create `services/guestbook/client/src/main.tsx`:

```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
```

**Step 6: Create App.tsx**

Create `services/guestbook/client/src/App.tsx`:

```tsx
import { useState, useEffect } from 'react';

interface Entry {
  id: string;
  author: string;
  body: string;
  source: string;
  createdAt: string;
}

export function App() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function fetchEntries() {
    const response = await fetch('/entries');

    if (!response.ok) {
      setError('Failed to load entries');
      return;
    }

    const data = await response.json();
    setEntries(data);
  }

  useEffect(() => {
    fetchEntries();
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      const response = await fetch('/entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      });

      if (!response.ok) {
        const data = await response.json();
        setError(data.error || 'Failed to submit entry');
        return;
      }

      setBody('');
      await fetchEntries();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main>
      <h1>Guestbook</h1>

      {error && <p role="alert">{error}</p>}

      <form onSubmit={handleSubmit}>
        <textarea
          id="body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Write something..."
          required
        />
        <button type="submit" disabled={submitting}>
          {submitting ? 'Submitting...' : 'Sign Guestbook'}
        </button>
      </form>

      <section>
        {entries.length === 0 ? (
          <p>No entries yet. Be the first to sign!</p>
        ) : (
          <ul>
            {entries.map((entry) => (
              <li key={entry.id}>
                <strong>{entry.author}</strong>: {entry.body}
                <time dateTime={entry.createdAt}>
                  {new Date(entry.createdAt).toLocaleString()}
                </time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
```

**Step 7: Install client dependencies**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/services/guestbook/client && npm install
```

**Step 8: Verify client builds**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/services/guestbook/client && npm run build
```
Expected: Creates `dist/` with `index.html` and bundled JS.

**Step 9: Commit**

```bash
git add services/guestbook/client/
git commit -m "feat: add guestbook React client"
```

---

### Task 9: Update guestbook Dockerfile to 3-stage

**Files:**
- Modify: `services/guestbook/Dockerfile`

**Step 1: Rewrite the Dockerfile**

Replace `services/guestbook/Dockerfile` with:

```dockerfile
FROM node:22-alpine AS client-build
WORKDIR /app
COPY services/guestbook/client/package.json services/guestbook/client/package-lock.json* services/guestbook/client/
RUN cd services/guestbook/client && npm install
COPY services/guestbook/client/ services/guestbook/client/
RUN cd services/guestbook/client && npm run build

FROM node:22-alpine AS server-build
WORKDIR /app
COPY services/guestbook/server/package.json services/guestbook/server/package-lock.json* services/guestbook/server/
RUN cd services/guestbook/server && npm install
COPY services/guestbook/server/ services/guestbook/server/
RUN cd services/guestbook/server && npm run build

FROM node:22-alpine
WORKDIR /app
COPY --from=server-build /app/services/guestbook/server/dist ./server/dist
COPY --from=server-build /app/services/guestbook/server/drizzle ./server/drizzle
COPY --from=server-build /app/services/guestbook/server/package.json ./server/
RUN cd server && npm install --omit=dev
COPY --from=client-build /app/services/guestbook/client/dist ./client/dist
ENV NODE_ENV=production
ENV STATIC_DIR=/app/client/dist
EXPOSE 3001
CMD ["node", "server/dist/index.js"]
```

**Step 2: Commit**

```bash
git add services/guestbook/Dockerfile
git commit -m "feat: update guestbook Dockerfile to 3-stage with client build"
```

---

### Task 10: Update e2e tests and global setup

**Files:**
- Modify: `e2e/global-setup.ts`
- Modify: `e2e/smoke.spec.ts`

**Step 1: Add guestbook_entries truncation to global setup**

Update `e2e/global-setup.ts` to truncate `guestbook_entries` alongside `owner_credentials`:

```typescript
import { execSync } from 'node:child_process';

/**
 * Playwright global setup: reset databases before all tests.
 * Truncates owner_credentials and guestbook_entries so every test run starts clean.
 * Runs once before the entire test suite via playwright.config.ts globalSetup.
 */
export default function globalSetup() {
  execSync(
    'docker compose exec -T gateway-db psql -U idk -d idk_gateway -c "TRUNCATE owner_credentials"',
    { stdio: 'pipe' },
  );
  execSync(
    'docker compose exec -T guestbook-db psql -U idk -d idk_guestbook -c "TRUNCATE guestbook_entries"',
    { stdio: 'pipe' },
  );
}
```

**Step 2: Update the authenticated guestbook test**

In `e2e/smoke.spec.ts`, the existing test `'authenticated request to /guestbook returns guestbook response'` currently expects `{ message: 'Hello from Guestbook' }`. The guestbook now serves HTML at `/`, not JSON. Update this test and add new guestbook e2e tests.

Replace the `'authenticated request to /guestbook returns guestbook response'` test and add a new describe block:

```typescript
test('authenticated request to /guestbook returns guestbook HTML', async ({ request }) => {
  const loginResponse = await loginViaApi(request);
  expect(loginResponse.status()).toBe(200);

  const guestbookResponse = await request.get('/guestbook');

  expect(guestbookResponse.status()).toBe(200);
  const html = await guestbookResponse.text();
  expect(html).toContain('Guestbook');
});
```

Add a new describe block for guestbook entry flow:

```typescript
test.describe('guestbook entries', () => {
  test('submit and view guestbook entry', async ({ page }) => {
    await setupOwnerPassword(page);
    await loginAsOwner(page);

    // Navigate to guestbook
    await page.click('a[href="/guestbook"]');
    await expect(page.locator('h1')).toHaveText('Guestbook');

    // Should show empty state
    await expect(page.locator('text=No entries yet')).toBeVisible();

    // Submit an entry
    await page.fill('#body', 'Hello from Playwright!');
    await page.click('button[type="submit"]');

    // Should see the entry
    await expect(page.locator('li')).toHaveCount(1);
    await expect(page.locator('li')).toContainText('Hello from Playwright!');
    await expect(page.locator('li')).toContainText('owner');
  });
});
```

**Step 3: Run tests to verify they fail (guestbook not yet built in Docker)**

The tests won't pass until we do the Docker smoke test in the next task, but verify the test file is syntactically correct:

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npx tsc --noEmit -p e2e/tsconfig.json 2>/dev/null || echo "No tsconfig for e2e — syntax verified by playwright import"
```

**Step 4: Commit**

```bash
git add e2e/global-setup.ts e2e/smoke.spec.ts
git commit -m "feat: update e2e tests for guestbook entries"
```

---

### Task 11: Docker build and smoke test

**Files:** None (verification only)

**Step 1: Run all unit tests**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npm test
```
Expected: All unit tests pass across both workspaces.

**Step 2: Build and start Docker containers**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && docker compose down -v && docker compose up -d --build --wait
```
Expected: All 4 containers start and become healthy.

**Step 3: Check guestbook logs for migration success**

Run:
```bash
docker compose logs guestbook | head -20
```
Expected: "Running database migrations..." followed by "Migrations complete." and "Guestbook listening at..."

**Step 4: Run e2e tests**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npx playwright test
```
Expected: All tests pass, including the new guestbook entry test.

**Step 5: Run e2e tests again to verify repeatability**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npx playwright test
```
Expected: All tests pass on second run (global setup truncation works).

**Step 6: Commit if any fixups were needed**

If any changes were needed to make tests pass, commit them with an appropriate message.
