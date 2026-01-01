# Story 1.3: Set Up Fastify Application Shell

**Epic:** 01 - Project Foundation
**Estimated Effort:** 1 day

---

## Description

Create a minimal Fastify server with an app factory pattern (for testability), health check endpoint, and graceful shutdown handling.

---

## Approach: TDD

1. Write test for health endpoint → Red
2. Create minimal app → Green
3. Write test for app factory → Refactor
4. Add graceful shutdown tests
5. Iterate

---

## Tasks

### Task 1.3.1: Create App Factory (0.5 days)

**Input:** Project with Vitest from Story 1.2
**Output:** Fastify app factory function

**Interface Requirements:**
```typescript
// src/app.ts

import Fastify, { FastifyInstance } from 'fastify';

export interface AppOptions {
  logger?: boolean;
}

/**
 * Create a new Fastify application instance.
 * Uses factory pattern for testability - each test gets fresh instance.
 */
export async function createApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? false,
  });

  // Register routes
  await app.register(import('./routes/health'));

  return app;
}
```

```typescript
// src/routes/health.ts
import { FastifyPluginAsync } from 'fastify';

const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get('/health', async () => {
    return { status: 'ok' };
  });
};

export default healthRoutes;
```

**Test (TDD):**
```typescript
// src/app.test.ts
import { createApp } from './app';

describe('App Factory', () => {
  it('creates a Fastify instance', async () => {
    const app = await createApp();
    expect(app).toBeDefined();
    expect(typeof app.listen).toBe('function');
    await app.close();
  });

  it('creates independent instances', async () => {
    const app1 = await createApp();
    const app2 = await createApp();
    expect(app1).not.toBe(app2);
    await app1.close();
    await app2.close();
  });
});
```

**Acceptance Criteria:**
- [ ] `createApp()` returns Fastify instance
- [ ] Each call creates new instance (isolated)
- [ ] Logger option works
- [ ] App can be closed cleanly

---

### Task 1.3.2: Implement Health Check Endpoint (0.25 days)

**Input:** App factory from 1.3.1
**Output:** Working `/health` endpoint

**Interface Requirements:**
```typescript
// GET /health
// Response: 200 OK
{
  "status": "ok",
  "timestamp": "2025-01-01T12:00:00.000Z",
  "version": "0.0.1"
}
```

**Test (TDD):**
```typescript
// src/routes/health.test.ts
import { createApp } from '@/app';

describe('GET /health', () => {
  it('returns 200 with status ok', async () => {
    const app = await createApp();

    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(200);

    const body = JSON.parse(response.body);
    expect(body.status).toBe('ok');
    expect(body.timestamp).toBeDefined();
    expect(body.version).toBeDefined();

    await app.close();
  });
});
```

**Acceptance Criteria:**
- [ ] `GET /health` returns 200
- [ ] Response includes `status: "ok"`
- [ ] Response includes timestamp
- [ ] Response includes version from package.json

---

### Task 1.3.3: Add Graceful Shutdown (0.25 days)

**Input:** App with health check
**Output:** Clean shutdown on SIGTERM/SIGINT

**Interface Requirements:**
```typescript
// src/index.ts (entry point)
import { createApp } from './app';

async function main() {
  const app = await createApp({ logger: true });

  const shutdown = async (signal: string) => {
    app.log.info(`Received ${signal}, shutting down...`);
    await app.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  const port = parseInt(process.env.PORT || '3000', 10);
  await app.listen({ port, host: '0.0.0.0' });
}

main().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
```

**Test (TDD):**
```typescript
// This is harder to unit test, but we can test the app closes cleanly
describe('Graceful Shutdown', () => {
  it('closes without hanging connections', async () => {
    const app = await createApp();
    await app.listen({ port: 0 }); // Random port

    // Verify it's listening
    const address = app.addresses()[0];
    expect(address).toBeDefined();

    // Close should resolve, not hang
    await expect(app.close()).resolves.not.toThrow();
  });
});
```

**Acceptance Criteria:**
- [ ] `npm run dev` starts server
- [ ] Ctrl+C triggers graceful shutdown
- [ ] Shutdown logs message
- [ ] Process exits with code 0 on clean shutdown

---

## API Summary

| Method | Path | Auth | Response |
|--------|------|------|----------|
| GET | `/health` | No | `{ status, timestamp, version }` |

---

## Definition of Done

- [ ] All tasks completed
- [ ] All tests pass
- [ ] `npm run dev` starts server on PORT
- [ ] `GET /health` returns 200 with expected body
- [ ] Ctrl+C shuts down cleanly
- [ ] App factory pattern enables isolated testing
