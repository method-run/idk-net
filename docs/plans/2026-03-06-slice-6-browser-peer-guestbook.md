# Slice 6: Browser Peer Guestbook Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A logged-in user can write in a trusted peer's guestbook from the browser, using the same transparent signing path that any federated service (Mastodon, etc.) would use.

**Architecture:** The guestbook service makes HTTP requests to `guestbook.<peer-hash>.idknet` to reach peers. DNS resolves to the local gateway, the outbound proxy signs and forwards. The receiving gateway's new inbound router recognizes its own hash domain and routes to the local guestbook. One path for all services.

**Tech Stack:** Fastify (backend), React (frontend), CoreDNS (DNS), @fastify/http-proxy (proxying), Vitest (tests)

---

## Task 1: Internal Peer List Endpoint

**Files:**
- Modify: `gateway/server/src/trust-store/routes.ts:70-108` (add endpoint in internal section)
- Modify: `gateway/server/src/trust-store/routes.test.ts` (add test)

**Step 1: Write the failing test**

Add to the end of `gateway/server/src/trust-store/routes.test.ts`:

```typescript
test('GET /internal/peers returns only trusted peers', async () => {
  const { app, trustStoreDb } = await buildTestApp();

  // Add peers with different statuses
  await trustStoreDb.addPeer({
    nickname: 'trusted-peer',
    publicKey: 'ed25519:trusted',
    hashDomain: 'aaaa1111',
    endpoints: ['http://example.com:8080'],
    status: 'trusted',
    notes: null,
  });
  await trustStoreDb.addPeer({
    nickname: 'invited-peer',
    publicKey: 'ed25519:invited',
    hashDomain: 'bbbb2222',
    endpoints: ['http://example.com:8081'],
    status: 'invited',
    notes: null,
  });
  await trustStoreDb.addPeer({
    nickname: 'pending-peer',
    publicKey: 'ed25519:pending',
    hashDomain: 'cccc3333',
    endpoints: ['http://example.com:8082'],
    status: 'pending_inbound',
    notes: null,
  });

  const response = await app.inject({
    method: 'GET',
    url: '/internal/peers',
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  const peers = response.json();
  expect(peers).toHaveLength(1);
  expect(peers[0].nickname).toBe('trusted-peer');
  expect(peers[0].hashDomain).toBe('aaaa1111');
  expect(peers[0].status).toBe('trusted');
  // Should NOT include sensitive fields
  expect(peers[0].publicKey).toBeUndefined();
  expect(peers[0].endpoints).toBeUndefined();
});
```

**Step 2: Run test to verify it fails**

Run: `npm run test -w gateway -- --run src/trust-store/routes.test.ts -t "internal/peers"`
Expected: FAIL (404 — route doesn't exist yet)

**Step 3: Write minimal implementation**

In `gateway/server/src/trust-store/routes.ts`, add this endpoint after the existing `/internal/resolve/:hashDomain` endpoint (after line 108, before the `// Protected routes` comment):

```typescript
  // Internal endpoint - no auth required (Docker network isolation)
  app.get('/internal/peers', async () => {
    const allPeers = await trustStoreDb.listPeers();
    return allPeers
      .filter(p => p.status === 'trusted')
      .map(p => ({ nickname: p.nickname, hashDomain: p.hashDomain, status: p.status }));
  });
```

**Step 4: Run test to verify it passes**

Run: `npm run test -w gateway -- --run src/trust-store/routes.test.ts -t "internal/peers"`
Expected: PASS

**Step 5: Run full gateway tests**

Run: `npm run test -w gateway -- --run`
Expected: All tests pass

**Step 6: Commit**

```bash
git add gateway/server/src/trust-store/routes.ts gateway/server/src/trust-store/routes.test.ts
git commit -m "feat: add GET /internal/peers endpoint for service peer discovery"
```

---

## Task 2: Inbound Host Routing

The receiving gateway needs to route requests with `Host: guestbook.<own-hash>.idknet` to the local guestbook container. The outbound proxy already skips own-hash-domain requests (passes them through). This inbound router catches them.

**Files:**
- Create: `gateway/server/src/proxy/inbound.ts`
- Create: `gateway/server/src/proxy/inbound.test.ts`
- Modify: `gateway/server/src/app.ts:15-23,46-99` (add options, register plugin)
- Modify: `gateway/server/src/index.ts` (pass service map)

**Step 1: Write the failing test**

Create `gateway/server/src/proxy/inbound.test.ts`:

```typescript
import { test, expect } from 'vitest';
import Fastify from 'fastify';
import { registerInboundRouter, _test } from './inbound.js';

const { parseInboundHost } = _test;

test('parseInboundHost extracts service and hash domain', () => {
  expect(parseInboundHost('guestbook.abcd1234.idknet')).toEqual({
    service: 'guestbook',
    hashDomain: 'abcd1234',
  });
});

test('parseInboundHost handles port in host header', () => {
  expect(parseInboundHost('guestbook.abcd1234.idknet:3001')).toEqual({
    service: 'guestbook',
    hashDomain: 'abcd1234',
  });
});

test('parseInboundHost returns null for bare hash domain (no service)', () => {
  expect(parseInboundHost('abcd1234.idknet')).toBeNull();
});

test('parseInboundHost returns null for non-idknet hosts', () => {
  expect(parseInboundHost('example.com')).toBeNull();
});

test('inbound router proxies to local service for own hash domain', async () => {
  // Create a fake upstream service
  const upstream = Fastify();
  upstream.post('/entries', async (request) => {
    return {
      ok: true,
      receivedBody: request.body,
      peerHeader: request.headers['x-peer-publickey'],
    };
  });
  await upstream.listen({ port: 0 });
  const upstreamPort = (upstream.server.address() as any).port;

  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    serviceMap: { guestbook: `http://localhost:${upstreamPort}` },
  });

  await app.ready();

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      Host: 'guestbook.abcd1234.idknet',
      'Content-Type': 'application/json',
      'x-peer-publickey': 'ed25519:testkey',
      'x-peer-nickname': 'test-peer',
    },
    payload: JSON.stringify({ body: 'Hello from peer' }),
  });

  await app.close();
  await upstream.close();

  expect(response.statusCode).toBe(200);
  const result = response.json();
  expect(result.ok).toBe(true);
  expect(result.peerHeader).toBe('ed25519:testkey');
});

test('inbound router skips non-own hash domain', async () => {
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    serviceMap: { guestbook: 'http://localhost:9999' },
  });

  // Add a fallback route
  app.get('/test', async () => ({ fallback: true }));

  await app.ready();

  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { Host: 'guestbook.other1234.idknet' },
  });

  await app.close();

  // Should pass through (outbound proxy would handle this, but it's not registered here)
  expect(response.statusCode).toBe(200);
  expect(response.json().fallback).toBe(true);
});

test('inbound router returns 502 for unknown service', async () => {
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    serviceMap: { guestbook: 'http://localhost:9999' },
  });

  await app.ready();

  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { Host: 'unknown.abcd1234.idknet' },
  });

  await app.close();

  expect(response.statusCode).toBe(502);
  expect(response.json().error).toBe('Unknown service: unknown');
});
```

**Step 2: Run test to verify it fails**

Run: `npm run test -w gateway -- --run src/proxy/inbound.test.ts`
Expected: FAIL (module not found)

**Step 3: Write minimal implementation**

Create `gateway/server/src/proxy/inbound.ts`:

```typescript
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';

const IDKNET_SUFFIX = '.idknet';

interface InboundRouterOptions {
  ownHashDomain: string;
  serviceMap: Record<string, string>;
}

/**
 * Parse the service name and hash domain from an inbound .idknet Host header.
 * Only matches hosts with a service subdomain (e.g. guestbook.abcd1234.idknet).
 * Used by the inbound router to identify which local service to proxy to.
 *
 * @complexity O(1)
 */
function _parseInboundHost(host: string): { service: string; hashDomain: string } | null {
  const hostOnly = host.split(':')[0];

  if (!hostOnly.endsWith(IDKNET_SUFFIX)) return null;

  const withoutSuffix = hostOnly.slice(0, -IDKNET_SUFFIX.length);
  const parts = withoutSuffix.split('.');

  if (parts.length !== 2) return null;

  return { service: parts[0], hashDomain: parts[1] };
}

/**
 * Fastify plugin that routes inbound requests with Host: <service>.<own-hash>.idknet
 * to the correct local service container. Peer identity headers (x-peer-*) are
 * preserved from upstream dualAuthMiddleware.
 * Used by the gateway to handle incoming peer-to-service requests.
 *
 * @complexity O(1) per request plus network round-trip
 */
async function inboundRouterPlugin(app: FastifyInstance, options: InboundRouterOptions): Promise<void> {
  const { ownHashDomain, serviceMap } = options;

  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const host = request.headers.host;

    if (!host) return;

    const parsed = _parseInboundHost(host);

    if (!parsed) return;

    if (parsed.hashDomain !== ownHashDomain) return;

    const serviceUrl = serviceMap[parsed.service];

    if (!serviceUrl) {
      return reply.status(502).send({ error: `Unknown service: ${parsed.service}` });
    }

    // Forward the request to the local service
    const targetUrl = `${serviceUrl}${request.url}`;
    const outboundHeaders: Record<string, string> = {
      'Content-Type': request.headers['content-type'] as string || 'application/json',
    };

    // Preserve peer identity headers from dualAuthMiddleware
    const peerPublicKey = request.headers['x-peer-publickey'] as string | undefined;
    const peerNickname = request.headers['x-peer-nickname'] as string | undefined;

    if (peerPublicKey) outboundHeaders['x-peer-publickey'] = peerPublicKey;
    if (peerNickname) outboundHeaders['x-peer-nickname'] = peerNickname;

    // Collect request body for non-GET/HEAD methods
    let body: string | null = null;

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const chunks: Buffer[] = [];

      for await (const chunk of request.raw) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }

      body = Buffer.concat(chunks).toString('utf-8');
    }

    try {
      const serviceResponse = await fetch(targetUrl, {
        method: request.method,
        headers: outboundHeaders,
        body,
      });

      reply.status(serviceResponse.status);

      for (const [key, value] of serviceResponse.headers.entries()) {
        if (key.toLowerCase() !== 'transfer-encoding') {
          reply.header(key, value);
        }
      }

      const responseBody = await serviceResponse.text();
      return reply.send(responseBody);
    } catch {
      return reply.status(502).send({ error: 'Failed to reach local service' });
    }
  });
}

export const registerInboundRouter = fp(inboundRouterPlugin, {
  name: 'inbound-router',
});

// Implementation details exposed for unit testing
export const _test = { parseInboundHost: _parseInboundHost };
```

**Step 4: Run tests to verify they pass**

Run: `npm run test -w gateway -- --run src/proxy/inbound.test.ts`
Expected: All pass

**Step 5: Wire into the gateway app**

Modify `gateway/server/src/app.ts`:

Add import at top (after existing proxy import):
```typescript
import { registerInboundRouter } from './proxy/inbound.js';
```

Add `serviceMap` to `GatewayOptions` interface:
```typescript
export interface GatewayOptions {
  guestbookUrl: string;
  staticDir: string;
  jwtSecret: string;
  authDb: AuthDb;
  identityService: IdentityService;
  trustStoreDb: TrustStoreDb;
  ownHashDomain: string;
  serviceMap: Record<string, string>;
}
```

Register the inbound router in `buildApp`, after the outbound proxy registration (after line 60):
```typescript
  app.register(registerInboundRouter, {
    ownHashDomain: options.ownHashDomain,
    serviceMap: options.serviceMap,
  });
```

**Step 6: Update gateway entry point**

Modify `gateway/server/src/index.ts` to pass `serviceMap`:

Where `buildApp` is called, add the `serviceMap` option:
```typescript
  const app = buildApp({
    guestbookUrl: GUESTBOOK_URL,
    staticDir: STATIC_DIR,
    jwtSecret: JWT_SECRET,
    authDb,
    identityService,
    trustStoreDb,
    ownHashDomain: identity.hashDomain,
    serviceMap: { guestbook: GUESTBOOK_URL },
  });
```

**Step 7: Update app.test.ts to pass serviceMap**

In `gateway/server/src/app.test.ts`, find where `buildApp` is called and add `serviceMap: {}` to the options.

**Step 8: Run full gateway tests**

Run: `npm run test -w gateway -- --run`
Expected: All tests pass

**Step 9: Commit**

```bash
git add gateway/server/src/proxy/inbound.ts gateway/server/src/proxy/inbound.test.ts \
  gateway/server/src/app.ts gateway/server/src/index.ts gateway/server/src/app.test.ts
git commit -m "feat: add inbound Host router for .idknet service requests"
```

---

## Task 3: Guestbook Server Proxy-to-Peer

When the guestbook receives a POST with `targetDomain`, it forwards the request to the peer's guestbook via `guestbook.<targetDomain>.idknet`.

**Files:**
- Modify: `services/guestbook/server/src/routes.ts:72-96` (add targetDomain handling)
- Modify: `services/guestbook/server/src/routes.test.ts` (add tests)
- Modify: `docker-compose.yml` (add GATEWAY_URL env var for guestbook — needed for future internal API calls but not strictly required for this task)

**Step 1: Write the failing test**

Add to the end of `services/guestbook/server/src/routes.test.ts`:

```typescript
test('POST /entries with targetDomain forwards to peer guestbook', async () => {
  // Create a fake peer guestbook
  const peerGuestbook = Fastify();
  peerGuestbook.post('/entries', async (request) => {
    const { body } = request.body as { body: string };
    return {
      id: 'peer-entry-1',
      author: 'remote-author',
      body,
      source: 'peer',
      peerPublicKey: 'ed25519:someone',
      createdAt: new Date().toISOString(),
    };
  });
  await peerGuestbook.listen({ port: 0 });
  const peerPort = (peerGuestbook.server.address() as any).port;

  // Override DNS resolution by pointing targetDomain to localhost
  const db = createMockDb();
  const app = buildApp({
    jwtSecret: JWT_SECRET,
    staticDir: '/tmp',
    guestbookDb: db,
    peerGuestbookUrlOverride: `http://localhost:${peerPort}`,
  });
  await app.ready();

  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: 'Hello peer!', targetDomain: 'abcd1234' },
  });

  await app.close();
  await peerGuestbook.close();

  expect(response.statusCode).toBe(200);
  const result = response.json();
  expect(result.body).toBe('Hello peer!');
  // Should NOT have created a local entry
  expect(db.entries).toHaveLength(0);
});

test('POST /entries without targetDomain creates local entry', async () => {
  const db = createMockDb();
  const app = buildApp({
    jwtSecret: JWT_SECRET,
    staticDir: '/tmp',
    guestbookDb: db,
  });
  await app.ready();

  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: 'Local entry' },
  });

  await app.close();

  expect(response.statusCode).toBe(201);
  expect(db.entries).toHaveLength(1);
  expect(db.entries[0].body).toBe('Local entry');
});
```

Note: The `buildApp` function and `createMockDb` function will need to be read from the existing test file to understand the exact patterns used. The `peerGuestbookUrlOverride` option lets us bypass DNS in tests.

**Step 2: Run test to verify it fails**

Run: `npm run test -w guestbook -- --run src/routes.test.ts -t "targetDomain"`
Expected: FAIL (option not recognized / behavior not implemented)

**Step 3: Update GuestbookOptions to accept peer URL override**

Modify `services/guestbook/server/src/app.ts` — add optional `peerGuestbookUrlOverride` to the options interface:

```typescript
export interface GuestbookOptions {
  jwtSecret: string;
  staticDir: string;
  guestbookDb: GuestbookDb;
  /** Override peer guestbook URL for testing. In production, DNS resolves .idknet domains. */
  peerGuestbookUrlOverride?: string;
}
```

Pass it through to `registerEntryRoutes`:
```typescript
await registerEntryRoutes(app, options.guestbookDb, options.peerGuestbookUrlOverride);
```

**Step 4: Add targetDomain forwarding to routes**

Modify `services/guestbook/server/src/routes.ts`:

Update the `registerEntryRoutes` signature to accept the override:
```typescript
export async function registerEntryRoutes(
  app: FastifyInstance,
  db: GuestbookDb,
  peerGuestbookUrlOverride?: string,
): Promise<void> {
```

In the `POST /entries` handler, add targetDomain forwarding before the existing local entry logic:

```typescript
  app.post('/entries', async (request, reply) => {
    const { body, targetDomain } = request.body as { body: string; targetDomain?: string };

    if (!body?.trim()) {
      return reply.status(400).send({ error: 'Body is required' });
    }

    // Forward to peer's guestbook if targetDomain is specified
    if (targetDomain) {
      const peerUrl = peerGuestbookUrlOverride || `http://guestbook.${targetDomain}.idknet:3001`;

      try {
        const peerResponse = await fetch(`${peerUrl}/entries`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ body }),
        });

        const peerBody = await peerResponse.text();
        reply.status(peerResponse.status);
        reply.header('Content-Type', 'application/json');
        return reply.send(peerBody);
      } catch {
        return reply.status(502).send({ error: 'Failed to reach peer guestbook' });
      }
    }

    // Existing local entry logic below...
```

**Step 5: Run tests to verify they pass**

Run: `npm run test -w guestbook -- --run src/routes.test.ts`
Expected: All tests pass (both new and existing)

**Step 6: Commit**

```bash
git add services/guestbook/server/src/routes.ts services/guestbook/server/src/routes.test.ts \
  services/guestbook/server/src/app.ts
git commit -m "feat: guestbook forwards entries to peer when targetDomain specified"
```

---

## Task 4: Guestbook Client Peer Selector

The guestbook React app gets a dropdown to pick a peer's guestbook.

**Files:**
- Modify: `services/guestbook/client/src/App.tsx` (add peer dropdown)

**Step 1: Update the guestbook client**

The browser fetches the peer list from the gateway's auth-protected `GET /peers` endpoint (not the internal one — the browser has the session cookie). The guestbook client is served at `/guestbook/` and the gateway is at `/`. So the peer list URL is `/peers` (relative to gateway root, not guestbook base).

Modify `services/guestbook/client/src/App.tsx`:

```typescript
import { useState, useEffect } from 'react';

interface Entry {
  id: string;
  author: string;
  body: string;
  source: string;
  createdAt: string;
}

interface Peer {
  id: string;
  nickname: string;
  hashDomain: string;
  status: string;
}

// Vite sets BASE_URL from the `base` config in vite.config.ts.
const API_BASE = import.meta.env.BASE_URL;

export function App() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [selectedPeer, setSelectedPeer] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function fetchEntries() {
    const response = await fetch(`${API_BASE}entries`);

    if (!response.ok) {
      setError('Failed to load entries');
      return;
    }

    const data = await response.json();
    setEntries(data);
  }

  async function fetchPeers() {
    try {
      const response = await fetch('/peers');

      if (!response.ok) return;

      const data: Peer[] = await response.json();
      setPeers(data.filter(p => p.status === 'trusted'));
    } catch {
      // Peers are optional — dropdown just won't show
    }
  }

  useEffect(() => {
    fetchEntries();
    fetchPeers();
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);

    try {
      const payload: { body: string; targetDomain?: string } = { body };

      if (selectedPeer) {
        payload.targetDomain = selectedPeer;
      }

      const response = await fetch(`${API_BASE}entries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const data = await response.json();
        setError(data.error || 'Failed to submit entry');
        return;
      }

      setBody('');

      if (selectedPeer) {
        const peerName = peers.find(p => p.hashDomain === selectedPeer)?.nickname || selectedPeer;
        setSuccess(`Entry posted to ${peerName}'s guestbook!`);
      } else {
        await fetchEntries();
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main>
      <h1>Guestbook</h1>

      {error && <p role="alert" style={{ color: 'red' }}>{error}</p>}
      {success && <p role="status" style={{ color: 'green' }}>{success}</p>}

      <form onSubmit={handleSubmit}>
        {peers.length > 0 && (
          <label>
            Post to:
            <select
              value={selectedPeer}
              onChange={(e) => { setSelectedPeer(e.target.value); setSuccess(''); }}
            >
              <option value="">My Guestbook</option>
              {peers.map((peer) => (
                <option key={peer.hashDomain} value={peer.hashDomain}>
                  {peer.nickname}'s Guestbook
                </option>
              ))}
            </select>
          </label>
        )}
        <textarea
          id="body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Write something..."
          required
        />
        <button type="submit" disabled={submitting}>
          {submitting ? 'Submitting...' : selectedPeer ? 'Send to Peer' : 'Sign Guestbook'}
        </button>
      </form>

      <section>
        <h2>Entries</h2>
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

**Step 2: Build the client to verify it compiles**

Run: `cd services/guestbook/client && npm run build`
Expected: Build succeeds

**Step 3: Commit**

```bash
git add services/guestbook/client/src/App.tsx
git commit -m "feat: add peer selector dropdown to guestbook UI"
```

---

## Task 5: Docker Compose + Integration Verification

**Files:**
- Modify: `docker-compose.yml` (add GATEWAY_URL to guestbook, if needed)

**Step 1: Run full test suites**

Run: `npm run test -w gateway -- --run && npm run test -w guestbook -- --run`
Expected: All tests pass in both workspaces

**Step 2: Rebuild and start both nodes**

```bash
# Node A
cd /path/to/wt-v2-architecture
docker compose build && docker compose down -v && docker compose up -d

# Node B (copy updated files first)
cd /path/to/wt-peer-test
# Sync code from v2-architecture branch
git merge v2-architecture --ff-only
docker compose build && docker compose down -v && docker compose up -d
```

**Step 3: Manual E2E test**

1. Open Node A (http://localhost:8082), set up account, log in
2. Open Node B (http://localhost:8083), set up account, log in
3. Exchange contact cards between both nodes (Settings page)
4. Complete the invite/accept handshake so both show "Trusted"
5. On Node A, go to the guestbook page
6. Select Node B from the peer dropdown
7. Write a message and submit
8. On Node B, go to the guestbook page — the entry from Node A should appear

**Step 4: Commit any final fixes**

```bash
git add -A
git commit -m "feat: slice 6 complete — browser peer guestbook"
```
