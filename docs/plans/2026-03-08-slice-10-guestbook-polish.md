# Slice 10: Guestbook Polish Implementation Plan

> **Status: COMPLETED** — All tasks implemented and merged. Kept for historical context. Do not re-execute.

**Goal:** Make the guestbook a complete, usable service with peer entry viewing, route-based navigation, loading/success states, and rate limiting.

**Architecture:** New server endpoint fetches peer entries via `.idknet` signing path. Client gets a new TanStack Router route for viewing peer guestbooks. Rate limiting uses in-memory map. Peer selector dropdown replaced with peer list links.

**Tech Stack:** Fastify, TanStack Router, React 19, Vitest

---

### Task 1: Server — Rate Limiting on POST /entries

**Files:**
- Modify: `services/guestbook/server/src/routes.ts` (add rate limit check)
- Modify: `services/guestbook/server/src/routes.test.ts` (add rate limit tests)

**Step 1: Write failing tests**

Add to `services/guestbook/server/src/routes.test.ts`:

```typescript
test('POST /entries rate limits at 1 per 2 seconds per author', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  // First post should succeed
  const first = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: 'First' },
  });
  expect(first.statusCode).toBe(201);

  // Second post immediately should fail
  const second = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: 'Second' },
  });
  expect(second.statusCode).toBe(429);
  expect(second.json().error).toBe('Too many requests');

  await app.close();
});

test('POST /entries rate limits peers by public key', async () => {
  const app = await buildTestApp(mockDb);

  const first = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      'x-peer-publickey': 'ed25519:test-key',
      'x-peer-nickname': 'alice-node',
    },
    payload: { body: 'First' },
  });
  expect(first.statusCode).toBe(201);

  const second = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      'x-peer-publickey': 'ed25519:test-key',
      'x-peer-nickname': 'alice-node',
    },
    payload: { body: 'Second' },
  });
  expect(second.statusCode).toBe(429);

  await app.close();
});

test('POST /entries allows different authors simultaneously', async () => {
  const app = await buildTestApp(mockDb);
  const token1 = app.jwt.sign({ username: 'alice' });
  const token2 = app.jwt.sign({ username: 'bob' });

  const first = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token1 },
    payload: { body: 'Alice post' },
  });
  expect(first.statusCode).toBe(201);

  const second = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token2 },
    payload: { body: 'Bob post' },
  });
  expect(second.statusCode).toBe(201);

  await app.close();
});
```

**Step 2: Run tests to verify they fail**

Run: `cd services/guestbook/server && npx vitest run src/routes.test.ts`

**Step 3: Implement rate limiting**

In `services/guestbook/server/src/routes.ts`, add before `registerEntryRoutes`:

```typescript
// Minimum interval between posts from the same author.
const RATE_LIMIT_MS = 2000;

const lastPostByAuthor = new Map<string, number>();

function _checkRateLimit(authorId: string): boolean {
  const now = Date.now();
  const last = lastPostByAuthor.get(authorId);

  if (last && now - last < RATE_LIMIT_MS) {
    return false;
  }

  lastPostByAuthor.set(authorId, now);
  return true;
}

export const _test = { checkRateLimit: _checkRateLimit };
```

Then in `POST /entries`, after the body validation but before the targetDomain check, add the rate limit check:

```typescript
const authRequest = request as FastifyRequest & AuthenticatedRequest;
const authorId = authRequest.peer?.publicKey || authRequest.user?.username;

if (authorId && !_checkRateLimit(authorId)) {
  return reply.status(429).send({ error: 'Too many requests' });
}
```

Note: The rate limit check needs to happen after auth (so we know who the author is) but before any entry creation or peer forwarding. Move the `authRequest` cast and author identification up, before the `targetDomain` block.

**Step 4: Run tests**

Run: `cd services/guestbook/server && npx vitest run`

**Step 5: Commit**

```bash
git add services/guestbook/server/src/routes.ts services/guestbook/server/src/routes.test.ts
git commit -m "feat: add rate limiting to guestbook entry creation (1 per 2s per author)"
```

---

### Task 2: Server — GET /entries/peer/:hashDomain Endpoint

**Files:**
- Modify: `services/guestbook/server/src/routes.ts` (add peer entries route)
- Modify: `services/guestbook/server/src/routes.test.ts` (add tests)

**Step 1: Write failing tests**

Add to `services/guestbook/server/src/routes.test.ts`:

```typescript
test('GET /entries/peer/:hashDomain fetches from peer guestbook', async () => {
  // Create a fake peer guestbook that returns entries
  const peerGuestbook = Fastify();
  peerGuestbook.get('/entries', async () => {
    return [
      { id: '1', author: 'peer-user', body: 'Hello', source: 'local', createdAt: new Date().toISOString() },
    ];
  });
  await peerGuestbook.listen({ port: 0 });
  const peerPort = (peerGuestbook.server.address() as any).port;

  const app = await buildTestApp(mockDb, `http://localhost:${peerPort}`);
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/entries/peer/abcd1234',
    cookies: { idk_session: token },
  });

  await app.close();
  await peerGuestbook.close();

  expect(response.statusCode).toBe(200);
  const entries = response.json();
  expect(entries).toHaveLength(1);
  expect(entries[0].author).toBe('peer-user');
});

test('GET /entries/peer/:hashDomain returns 502 when peer unreachable', async () => {
  const app = await buildTestApp(mockDb, 'http://localhost:1');
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/entries/peer/abcd1234',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(502);
  expect(response.json().error).toBe('Failed to reach peer guestbook');
});

test('GET /entries/peer/:hashDomain with invalid hash returns 400', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/entries/peer/../evil',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('GET /entries/peer/:hashDomain without auth returns 401', async () => {
  const app = await buildTestApp(mockDb);

  const response = await app.inject({
    method: 'GET',
    url: '/entries/peer/abcd1234',
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});
```

**Step 2: Run tests to verify they fail**

Run: `cd services/guestbook/server && npx vitest run src/routes.test.ts`

**Step 3: Implement the endpoint**

In `services/guestbook/server/src/routes.ts`, inside `registerEntryRoutes`, add after the `GET /entries` route:

```typescript
app.get('/entries/peer/:hashDomain', async (request, reply) => {
  const { hashDomain } = request.params as { hashDomain: string };

  if (!peerGuestbookUrlOverride && !HASH_DOMAIN_PATTERN.test(hashDomain)) {
    return reply.status(400).send({ error: 'Invalid hashDomain format' });
  }

  const peerUrl = peerGuestbookUrlOverride || `http://guestbook.${hashDomain}.idknet:${GATEWAY_PORT}`;

  try {
    const peerResponse = await fetch(`${peerUrl}/entries`);
    const peerBody = await peerResponse.text();
    reply.status(peerResponse.status);
    reply.header('Content-Type', 'application/json');
    return reply.send(peerBody);
  } catch {
    return reply.status(502).send({ error: 'Failed to reach peer guestbook' });
  }
});
```

**Step 4: Run tests**

Run: `cd services/guestbook/server && npx vitest run`

**Step 5: Commit**

```bash
git add services/guestbook/server/src/routes.ts services/guestbook/server/src/routes.test.ts
git commit -m "feat: add GET /entries/peer/:hashDomain to fetch peer guestbook entries"
```

---

### Task 3: Client — Peer Guestbook Route and Refactored UI

**Files:**
- Modify: `services/guestbook/client/src/router.tsx` (add peer route)
- Create: `services/guestbook/client/src/pages/PeerGuestbook.tsx` (peer guestbook page)
- Modify: `services/guestbook/client/src/App.tsx` (remove peer selector, add peer links, loading state, local success message)
- Modify: `services/guestbook/client/src/RootLayout.tsx` (update title for peer view)

**Step 1: Add peer route to router**

In `services/guestbook/client/src/router.tsx`:

```tsx
import { createRouter, createRoute, createRootRoute } from '@tanstack/react-router';
import { RootLayout } from './RootLayout.tsx';
import { App } from './App.tsx';
import { PeerGuestbook } from './pages/PeerGuestbook.tsx';

const rootRoute = createRootRoute({
  component: RootLayout,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: App,
});

const peerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/peers/$hashDomain',
  component: PeerGuestbook,
});

const routeTree = rootRoute.addChildren([indexRoute, peerRoute]);

export const router = createRouter({
  routeTree,
  basepath: '/guestbook',
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
```

**Step 2: Create PeerGuestbook page**

Create `services/guestbook/client/src/pages/PeerGuestbook.tsx`:

This component:
- Gets `hashDomain` from route params via `useParams`
- Fetches entries from `${API_BASE}entries/peer/${hashDomain}`
- Fetches peer info from `/peers` to get the peer's nickname
- Shows entries list with loading state
- Shows a posting form that submits with `targetDomain` set to the hashDomain
- Shows success message after posting
- Has a link back to own guestbook
- Sets document.title to include peer nickname

```tsx
import { useState, useEffect } from 'react';
import { useParams, Link } from '@tanstack/react-router';

interface Entry {
  id: string;
  author: string;
  body: string;
  source: string;
  createdAt: string;
}

const API_BASE = import.meta.env.BASE_URL;

export function PeerGuestbook() {
  const { hashDomain } = useParams({ from: '/peers/$hashDomain' });
  const [entries, setEntries] = useState<Entry[]>([]);
  const [peerNickname, setPeerNickname] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    async function fetchPeerEntries() {
      setLoading(true);

      try {
        const response = await fetch(`${API_BASE}entries/peer/${hashDomain}`);

        if (!response.ok) {
          setLoadError(true);
          return;
        }

        setEntries(await response.json());
        setLoadError(false);
      } catch {
        setLoadError(true);
      } finally {
        setLoading(false);
      }
    }

    async function fetchPeerNickname() {
      try {
        const response = await fetch('/peers');

        if (!response.ok) return;

        const peers = await response.json();
        const peer = peers.find((p: { hashDomain: string }) => p.hashDomain === hashDomain);

        if (peer) {
          setPeerNickname(peer.nickname);
        }
      } catch {
        // Nickname is best-effort
      }
    }

    fetchPeerEntries();
    fetchPeerNickname();
  }, [hashDomain]);

  useEffect(() => {
    const name = peerNickname || hashDomain;
    document.title = `${name}'s Guestbook — IDK-Net`;
  }, [peerNickname, hashDomain]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);

    try {
      const response = await fetch(`${API_BASE}entries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body, targetDomain: hashDomain }),
      });

      if (!response.ok) {
        try {
          const data = await response.json();
          setError(data.error || 'Failed to submit entry');
        } catch {
          setError('Failed to submit entry');
        }

        return;
      }

      setBody('');
      const name = peerNickname || hashDomain;
      setSuccess(`Entry posted to ${name}'s guestbook!`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main>
      <nav>
        <Link to="/">← Back to your guestbook</Link>
      </nav>

      <h2>{peerNickname ? `${peerNickname}'s Guestbook` : `Guestbook (${hashDomain})`}</h2>

      {error && <p role="alert" style={{ color: 'red' }}>Error: {error}</p>}
      {success && <p role="status" style={{ color: 'green' }}>Success: {success}</p>}

      <form onSubmit={handleSubmit}>
        <label htmlFor="body">Sign this guestbook</label>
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
        <h3>Entries</h3>
        {loading ? (
          <p>Loading entries...</p>
        ) : loadError ? (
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
    </main>
  );
}
```

**Step 3: Update App.tsx (index page)**

Rewrite `services/guestbook/client/src/App.tsx`:
- Remove the peer selector dropdown entirely
- Remove `selectedPeer` state and `fetchPeers` changing selected peer behavior
- Keep `fetchPeers` but use it only to render peer links
- Add loading state for entries
- Add success message for local posts
- Add peer guestbook links section

```tsx
import { useState, useEffect } from 'react';
import { Link } from '@tanstack/react-router';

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

const API_BASE = import.meta.env.BASE_URL;

export function App() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  async function fetchEntries() {
    setLoading(true);

    try {
      const response = await fetch(`${API_BASE}entries`);

      if (!response.ok) {
        setLoadError(true);
        return;
      }

      setEntries(await response.json());
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  async function fetchPeers() {
    try {
      const response = await fetch('/peers');

      if (!response.ok) return;

      const data: Peer[] = await response.json();
      setPeers(data.filter(p => p.status === 'trusted'));
    } catch {
      // Peers are optional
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
      const response = await fetch(`${API_BASE}entries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      });

      if (!response.ok) {
        try {
          const data = await response.json();
          setError(data.error || 'Failed to submit entry');
        } catch {
          setError('Failed to submit entry');
        }

        return;
      }

      setBody('');
      setSuccess('Entry posted!');
      await fetchEntries();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main>
      {error && <p role="alert" style={{ color: 'red' }}>Error: {error}</p>}
      {success && <p role="status" style={{ color: 'green' }}>Success: {success}</p>}

      <form onSubmit={handleSubmit}>
        <label htmlFor="body">Sign this guestbook</label>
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
        <h2>Entries</h2>
        {loading ? (
          <p>Loading entries...</p>
        ) : loadError ? (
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

      {peers.length > 0 && (
        <section>
          <h2>Peer Guestbooks</h2>
          <ul>
            {peers.map((peer) => (
              <li key={peer.id}>
                <Link to="/peers/$hashDomain" params={{ hashDomain: peer.hashDomain }}>
                  {peer.nickname}'s Guestbook
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
```

**Step 4: TypeScript check**

Run: `cd services/guestbook/client && npx tsc --noEmit`

**Step 5: Build check**

Run: `cd services/guestbook/client && npm run build`

**Step 6: Commit**

```bash
git add services/guestbook/client/
git commit -m "feat: add peer guestbook route, loading states, remove peer selector dropdown"
```

---

### Task 4: Docker Build Verification

**Step 1: Rebuild**

```bash
docker compose build --no-cache
docker compose up -d --force-recreate
```

**Step 2: Verify own guestbook**

- Open guestbook, see entries with loading state
- Post an entry, see success message
- See peer links at bottom (if peers exist)

**Step 3: Verify peer guestbook**

- Click a peer link, URL is `/guestbook/peers/<hashDomain>`
- See peer's entries
- Post to peer's guestbook, see success message
- Refresh page, stays on peer guestbook

**Step 4: Verify rate limiting**

- Post twice rapidly, second post should show 429 error
