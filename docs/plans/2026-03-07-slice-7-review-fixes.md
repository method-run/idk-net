# Slice 7: Review Fixes + Code Quality Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Address all must-fix and should-fix items from the Slice 6 review findings.

**Architecture:** Fix-oriented slice. No new features — only hardening, accessibility, code quality, and documentation improvements identified in `docs/plans/2026-03-07-slice-6-review-findings.md`.

**Tech Stack:** TypeScript, Fastify, React, Vitest

---

## Context

**Test commands:**
- Gateway tests: `cd gateway/server && npx vitest run`
- Guestbook server tests: `cd services/guestbook/server && npx vitest run`
- TypeScript check (gateway): `cd gateway/server && npx tsc --noEmit`
- TypeScript check (guestbook): `cd services/guestbook/server && npx tsc --noEmit`

**No client test infrastructure:** The React guestbook client (`services/guestbook/client/`) has no test setup. Client changes are manual-only.

**Conventions:** See `CLAUDE.md` for doc comment format, `_test` export pattern, blank line rules.

---

### Task 1: Reject unsigned inbound requests (C1)

The inbound router currently forwards requests to local services even when `x-idk-signature` and `x-idk-publickey` headers are absent. Any request with a `.idknet` Host header reaches the downstream service unauthenticated. Add an `else` branch that returns 401.

**Files:**
- Modify: `gateway/server/src/proxy/inbound.ts:81-106`
- Modify: `gateway/server/src/proxy/inbound.test.ts`

**Step 1: Write the failing test**

Add this test to `gateway/server/src/proxy/inbound.test.ts`:

```typescript
test('inbound router rejects request without signature headers', async () => {
  const mockDb = createMockTrustStoreDb();

  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    serviceMap: { guestbook: 'http://localhost:9999' },
    trustStoreDb: mockDb,
  });
  await app.ready();

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      Host: 'guestbook.abcd1234.idknet',
      'Content-Type': 'application/json',
    },
    payload: JSON.stringify({ body: 'Hello' }),
  });

  await app.close();

  expect(response.statusCode).toBe(401);
  expect(response.json().error).toBe('Missing peer signature');
});
```

**Step 2: Run test to verify it fails**

Run: `cd gateway/server && npx vitest run src/proxy/inbound.test.ts`
Expected: FAIL — request currently passes through to the service (connection refused to port 9999 → 502, not 401)

**Step 3: Implement the fix**

In `gateway/server/src/proxy/inbound.ts`, add an `else` branch after the signature verification block (after line 106):

```typescript
    if (signatureHeader && publicKeyHeader) {
      // ... existing verification code ...
    } else {
      return reply.status(401).send({ error: 'Missing peer signature' });
    }
```

**Step 4: Run tests to verify they pass**

Run: `cd gateway/server && npx vitest run src/proxy/inbound.test.ts`
Expected: All tests PASS (including the new one)

**Step 5: Commit**

```bash
git add gateway/server/src/proxy/inbound.ts gateway/server/src/proxy/inbound.test.ts
git commit -m "fix: reject unsigned requests in inbound router (C1)"
```

---

### Task 2: Client error handling (I7, I8)

Two client issues: (1) `response.json()` in the error path of `handleSubmit` can throw on non-JSON responses (HTML error page, empty 502). (2) `fetchEntries` has no try/catch — network failures show "No entries yet" instead of an error.

**Files:**
- Modify: `services/guestbook/client/src/App.tsx`

**Step 1: Add error state for entries loading**

Add a new state variable after the existing ones (around line 28):

```typescript
const [loadError, setLoadError] = useState(false);
```

**Step 2: Wrap fetchEntries in try/catch**

Replace the `fetchEntries` function (lines 30-40):

```typescript
  async function fetchEntries() {
    try {
      const response = await fetch(`${API_BASE}entries`);

      if (!response.ok) {
        setLoadError(true);
        return;
      }

      const data = await response.json();
      setEntries(data);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }
```

**Step 3: Wrap response.json() in handleSubmit error path**

Replace the error handling in `handleSubmit` (lines 79-81):

```typescript
      if (!response.ok) {
        try {
          const data = await response.json();
          setError(data.error || 'Failed to submit entry');
        } catch {
          setError('Failed to submit entry');
        }
        return;
      }
```

**Step 4: Show error state distinct from empty state**

Replace the entries section JSX (lines 134-150):

```typescript
      <section>
        <h2>Entries</h2>
        {loadError ? (
          <p role="alert">Error: Failed to load entries. Please try refreshing.</p>
        ) : entries.length === 0 ? (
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
```

**Step 5: Verify TypeScript compiles**

Run: `cd services/guestbook/client && npx tsc --noEmit`
Expected: No errors

**Step 6: Commit**

```bash
git add services/guestbook/client/src/App.tsx
git commit -m "fix: add error handling for fetchEntries and response.json (I7, I8)"
```

---

### Task 3: Client accessibility fixes (I9, I10)

Two accessibility issues: (1) textarea has no `<label>` or `aria-label` (WCAG 2.1 SC 1.3.1). (2) Error/success messages use color only (WCAG 1.4.1).

**Files:**
- Modify: `services/guestbook/client/src/App.tsx`

**Step 1: Add accessible label to textarea**

Add a `<label>` element before the textarea (around line 122):

```typescript
        <label htmlFor="body">Your message</label>
        <textarea
          id="body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Write something..."
          required
        />
```

**Step 2: Add text prefixes to error/success messages**

Replace the error/success message rendering (lines 102-103):

```typescript
      {error && <p role="alert" style={{ color: 'red' }}>Error: {error}</p>}
      {success && <p role="status" style={{ color: 'green' }}>Success: {success}</p>}
```

**Step 3: Verify TypeScript compiles**

Run: `cd services/guestbook/client && npx tsc --noEmit`
Expected: No errors

**Step 4: Commit**

```bash
git add services/guestbook/client/src/App.tsx
git commit -m "fix: add accessible label to textarea, text prefixes to messages (I9, I10)"
```

---

### Task 4: Extract collectRequestBody with size limit (C3, I2, I1)

Body collection code (`Buffer.concat(chunks)`) is duplicated across 3 files with no size limit. Extract a shared utility and add a max body size check.

**Files:**
- Create: `gateway/server/src/proxy/body.ts`
- Create: `gateway/server/src/proxy/body.test.ts`
- Modify: `gateway/server/src/proxy/inbound.ts:66-74`
- Modify: `gateway/server/src/proxy/outbound.ts:78-86`
- Modify: `gateway/server/src/auth/middleware.ts:65-71`

**Step 1: Write the failing tests**

Create `gateway/server/src/proxy/body.test.ts`:

```typescript
import { test, expect } from 'vitest';
import { Readable } from 'node:stream';
import { _test } from './body.js';

const { collectBody } = _test;

test('collectBody reads stream into string', async () => {
  const stream = Readable.from([Buffer.from('hello '), Buffer.from('world')]);
  const result = await collectBody(stream);
  expect(result).toBe('hello world');
});

test('collectBody returns empty string for empty stream', async () => {
  const stream = Readable.from([]);
  const result = await collectBody(stream);
  expect(result).toBe('');
});

test('collectBody throws when body exceeds max size', async () => {
  const bigChunk = Buffer.alloc(2 * 1024 * 1024); // 2MB
  const stream = Readable.from([bigChunk]);
  await expect(collectBody(stream)).rejects.toThrow('Body too large');
});

test('collectBody respects custom max size', async () => {
  const chunk = Buffer.alloc(100);
  const stream = Readable.from([chunk]);
  await expect(collectBody(stream, 50)).rejects.toThrow('Body too large');
});

test('collectBody allows body under max size', async () => {
  const chunk = Buffer.from('small');
  const stream = Readable.from([chunk]);
  const result = await collectBody(stream, 1024);
  expect(result).toBe('small');
});
```

**Step 2: Run tests to verify they fail**

Run: `cd gateway/server && npx vitest run src/proxy/body.test.ts`
Expected: FAIL — file doesn't exist yet

**Step 3: Implement collectBody utility**

Create `gateway/server/src/proxy/body.ts`:

```typescript
// Default max body size for proxy body accumulation (1 MB).
const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

/**
 * Read a Node.js readable stream into a UTF-8 string with size limit.
 * Prevents unbounded memory usage from large request bodies.
 * Used by inbound/outbound proxies and auth middleware for body collection.
 *
 * @complexity O(n) where n is body length
 */
async function _collectBody(
  stream: AsyncIterable<Buffer | string>,
  /** Maximum allowed body size in bytes. */
  maxBytes: number = DEFAULT_MAX_BODY_BYTES,
): Promise<string> {
  const chunks: Buffer[] = [];
  let totalLength = 0;

  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalLength += buffer.length;

    if (totalLength > maxBytes) {
      throw new Error('Body too large');
    }

    chunks.push(buffer);
  }

  return Buffer.concat(chunks).toString('utf-8');
}

export { _collectBody as collectBody };

// Implementation details exposed for unit testing
export const _test = { collectBody: _collectBody };
```

**Step 4: Run tests to verify they pass**

Run: `cd gateway/server && npx vitest run src/proxy/body.test.ts`
Expected: All 5 tests PASS

**Step 5: Update inbound.ts to use collectBody**

In `gateway/server/src/proxy/inbound.ts`:

1. Add import at top:
```typescript
import { collectBody } from './body.js';
```

2. Replace lines 66-74 (the body collection block):
```typescript
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      try {
        body = await collectBody(request.raw);
      } catch {
        return reply.status(413).send({ error: 'Request body too large' });
      }
    }
```

**Step 6: Update outbound.ts to use collectBody**

In `gateway/server/src/proxy/outbound.ts`:

1. Add import at top:
```typescript
import { collectBody } from './body.js';
```

2. Replace lines 78-86 (the body collection block):
```typescript
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      try {
        body = await collectBody(request.raw);
      } catch {
        return reply.status(413).send({ error: 'Request body too large' });
      }
    }
```

**Step 7: Update middleware.ts to use collectBody**

In `gateway/server/src/auth/middleware.ts`:

1. Add import at top (replace `Readable` import):
```typescript
import { collectBody } from '../proxy/body.js';
```

2. Replace lines 63-71 (the stream consumption block inside the `request.body instanceof Readable` branch):
```typescript
        } else if (request.body instanceof Readable) {
          // @fastify/http-proxy sets body to the raw stream — consume it
          rawBody = await collectBody(request.body);
          // Replace consumed stream with parsed object so reply-from
          // can re-serialize it without double-encoding
          try {
            request.body = JSON.parse(rawBody);
          } catch {
            request.body = rawBody;
          }
```

Note: Keep the `Readable` import from `node:stream` — it's still used for the `instanceof` check.

**Step 8: Run all gateway tests**

Run: `cd gateway/server && npx vitest run`
Expected: All tests PASS

**Step 9: Commit**

```bash
git add gateway/server/src/proxy/body.ts gateway/server/src/proxy/body.test.ts gateway/server/src/proxy/inbound.ts gateway/server/src/proxy/outbound.ts gateway/server/src/auth/middleware.ts
git commit -m "refactor: extract collectRequestBody with 1MB size limit (C3, I2, I1)"
```

---

### Task 5: Type safety, routing docs, and doc comments (I4, I5, I11, I12)

Four small cleanup items: (1) Add `user` to FastifyRequest module augmentation. (2) Add routing comment block in `app.ts`. (3) Add doc comments to exported interfaces. (4) Fix complexity annotation on outbound proxy.

**Files:**
- Modify: `gateway/server/src/auth/middleware.ts:14-18`
- Modify: `gateway/server/src/auth/middleware.ts:37,119`
- Modify: `gateway/server/src/app.ts:16-25,58-104`
- Modify: `gateway/server/src/proxy/outbound.ts:47-48`
- Modify: `services/guestbook/server/src/routes.ts:13-16`

**Step 1: Add user to FastifyRequest module augmentation**

In `gateway/server/src/auth/middleware.ts`, update the module augmentation (lines 14-18):

```typescript
declare module 'fastify' {
  interface FastifyRequest {
    __verifiedPeer?: VerifiedPeer;
    user?: { username: string };
  }
}
```

**Step 2: Remove (request as any) casts**

In the same file, replace `(request as any).user = decoded;` on line 37:

```typescript
      request.user = decoded;
```

And on line 119:

```typescript
      request.user = decoded;
```

**Step 3: Also fix the cast in trust-store/routes.ts**

In `gateway/server/src/trust-store/routes.ts`, line 129, replace:
```typescript
        (request as any).user = decoded;
```
with:
```typescript
        request.user = decoded;
```

**Step 4: Verify TypeScript compiles**

Run: `cd gateway/server && npx tsc --noEmit`
Expected: No errors

**Step 5: Add routing comment block in app.ts**

In `gateway/server/src/app.ts`, add a comment block before the outbound proxy registration (before line 58):

```typescript
  // Two proxy paths serve different traffic:
  //
  // 1. Outbound proxy (onRequest hook): Intercepts requests with Host: *.idknet
  //    from local services, signs them with Ed25519, and forwards to the peer's
  //    real endpoint. Skips requests to own hash domain.
  //
  // 2. Inbound router (onRequest hook): Catches requests with Host:
  //    <service>.<own-hash>.idknet, verifies peer signatures, and routes to
  //    the correct local service container with x-peer-* identity headers.
  //
  // 3. Protected prefix proxy (/guestbook): Local browser requests and
  //    gateway-proxied peer requests. Uses dual auth (peer signature OR JWT).
  //    Strips spoofed x-peer-* headers before auth, re-injects verified ones.
```

**Step 6: Add doc comments to exported interfaces**

In `gateway/server/src/app.ts`, add doc comment to GatewayOptions (before line 16):

```typescript
/**
 * Configuration for building the gateway Fastify app.
 * Wires together auth, identity, trust store, proxy, and static file serving.
 * Provided by the entry point or test setup.
 *
 * @complexity N/A (data type)
 */
export interface GatewayOptions {
```

In `services/guestbook/server/src/routes.ts`, add doc comment to GuestbookDb (before line 13):

```typescript
/**
 * Database adapter for guestbook entry storage.
 * Abstracts Drizzle ORM queries behind a testable interface.
 * Implemented by createGuestbookDb, mocked in tests.
 *
 * @complexity N/A (interface)
 */
export interface GuestbookDb {
```

In `gateway/server/src/auth/middleware.ts`, add doc comment to VerifiedPeer (before line 9):

```typescript
/**
 * Peer identity after Ed25519 signature verification.
 * Attached to the request by dual auth middleware for downstream use.
 * Read by proxy preHandler to inject x-peer-* headers.
 *
 * @complexity N/A (data type)
 */
export interface VerifiedPeer {
```

**Step 7: Fix outbound proxy complexity annotation**

In `gateway/server/src/proxy/outbound.ts`, replace the doc comment on `outboundProxyPlugin` (lines 42-48):

```typescript
/**
 * Fastify plugin that intercepts requests with Host: *.idknet headers,
 * resolves the peer, signs the request, and proxies to the peer's real endpoint.
 * Requests to own hash domain pass through for normal inbound routing.
 * Used by the gateway to enable transparent peer-to-peer communication.
 *
 * @complexity O(n) per request where n is body length, plus network round-trip
 */
```

**Step 8: Run all tests to verify nothing broke**

Run: `cd gateway/server && npx vitest run`
Run: `cd services/guestbook/server && npx vitest run`
Expected: All tests PASS

**Step 9: Commit**

```bash
git add gateway/server/src/auth/middleware.ts gateway/server/src/app.ts gateway/server/src/proxy/outbound.ts gateway/server/src/trust-store/routes.ts services/guestbook/server/src/routes.ts
git commit -m "fix: type safety, routing docs, and doc comments (I4, I5, I11, I12)"
```

---

### Task 6: Final verification

**Step 1: Run all gateway tests**

Run: `cd gateway/server && npx vitest run`
Expected: All tests PASS

**Step 2: Run all guestbook server tests**

Run: `cd services/guestbook/server && npx vitest run`
Expected: All tests PASS

**Step 3: TypeScript check — gateway**

Run: `cd gateway/server && npx tsc --noEmit`
Expected: No errors

**Step 4: TypeScript check — guestbook server**

Run: `cd services/guestbook/server && npx tsc --noEmit`
Expected: No errors

**Step 5: TypeScript check — guestbook client**

Run: `cd services/guestbook/client && npx tsc --noEmit`
Expected: No errors

**Step 6: Update review findings checklist**

In `docs/plans/2026-03-07-slice-6-review-findings.md`, mark the completed items:
- [x] C1, I7, I8, I9, I10 (must-fix)
- [x] C3/I2, I1, I4, I5, I11/I12 (should-fix)

**Step 7: Update HANDOFF.md**

Update the HANDOFF to reflect Slice 7 completion. Add commits and update "What to do next" to point at Slice 8.
