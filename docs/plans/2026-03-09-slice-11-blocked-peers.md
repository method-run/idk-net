# Slice 11: Blocked Peers Implementation Plan

> **Status: COMPLETED** — All tasks implemented and merged. Kept for historical context. Do not re-execute.

**Goal:** Allow node owners to block and unblock peers, preventing blocked peers from accessing any services.

**Architecture:** Two new action endpoints (`/block`, `/unblock`) following existing patterns. Inbound router already rejects non-trusted peers — no changes needed. UI adds block/unblock buttons to the Settings peer list.

**Tech Stack:** Fastify, React 19, Vitest

---

### Task 1: Server — Block and Unblock Endpoints

**Files:**
- Modify: `gateway/server/src/trust-store/routes.ts` (add block/unblock routes)
- Modify: `gateway/server/src/trust-store/routes.test.ts` (add tests)

**Step 1: Write failing tests**

Add to `gateway/server/src/trust-store/routes.test.ts`:

```typescript
// Block/unblock tests

test('POST /peers/:id/block transitions trusted to blocked', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'trusted-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'trusted',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/block`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().ok).toBe(true);
  expect(mockDb._peers[0].status).toBe('blocked');
});

test('POST /peers/:id/block transitions pending_inbound to blocked', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'pending-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'pending_inbound',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/block`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(mockDb._peers[0].status).toBe('blocked');
});

test('POST /peers/:id/block returns 400 for invited peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'invited-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'invited',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/block`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('POST /peers/:id/block returns 400 for already blocked peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'blocked-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'blocked',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/block`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('POST /peers/:id/block returns 404 for unknown peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/peers/00000000-0000-0000-0000-000000000000/block',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('POST /peers/:id/block requires auth', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'POST',
    url: '/peers/00000000-0000-0000-0000-000000000000/block',
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('POST /peers/:id/unblock transitions blocked to trusted', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'blocked-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'blocked',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/unblock`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().ok).toBe(true);
  expect(mockDb._peers[0].status).toBe('trusted');
});

test('POST /peers/:id/unblock returns 400 for non-blocked peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'trusted-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'trusted',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/unblock`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('POST /peers/:id/unblock returns 404 for unknown peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/peers/00000000-0000-0000-0000-000000000000/unblock',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('POST /peers/:id/unblock requires auth', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'POST',
    url: '/peers/00000000-0000-0000-0000-000000000000/unblock',
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});
```

**Step 2: Run tests to verify they fail**

Run: `cd gateway/server && npx vitest run src/trust-store/routes.test.ts`

**Step 3: Implement block and unblock endpoints**

In `gateway/server/src/trust-store/routes.ts`, inside the `protectedRoutes` register block, add after the `/peers/:id/retry` handler:

```typescript
app.post('/peers/:id/block', async (request, reply) => {
  const { id } = request.params as { id: string };
  const peer = await trustStoreDb.getPeerById(id);

  if (!peer) {
    return reply.status(404).send({ error: 'Peer not found' });
  }

  if (peer.status !== 'trusted' && peer.status !== 'pending_inbound') {
    return reply.status(400).send({ error: `Cannot block peer with status '${peer.status}'` });
  }

  await trustStoreDb.updatePeer(id, { status: 'blocked' });
  return { ok: true };
});

app.post('/peers/:id/unblock', async (request, reply) => {
  const { id } = request.params as { id: string };
  const peer = await trustStoreDb.getPeerById(id);

  if (!peer) {
    return reply.status(404).send({ error: 'Peer not found' });
  }

  if (peer.status !== 'blocked') {
    return reply.status(400).send({ error: `Cannot unblock peer with status '${peer.status}'` });
  }

  await trustStoreDb.updatePeer(id, { status: 'trusted' });
  return { ok: true };
});
```

**Step 4: Run tests**

Run: `cd gateway/server && npx vitest run`

**Step 5: Commit**

```bash
git add gateway/server/src/trust-store/routes.ts gateway/server/src/trust-store/routes.test.ts
git commit -m "feat: add block/unblock endpoints for peer moderation"
```

---

### Task 2: Client — Block/Unblock Buttons in Settings

**Files:**
- Modify: `gateway/client/src/pages/Settings.tsx` (add block/unblock handlers and buttons)

**Step 1: Add block/unblock handlers**

In `gateway/client/src/pages/Settings.tsx`, add two new handler functions after `handleRetryPeer`:

```typescript
async function handleBlockPeer(id: string) {
  setError('');
  const response = await fetch(`/peers/${id}/block`, { method: 'POST' });

  if (!response.ok) {
    const data = await response.json();
    setError(data.error || 'Failed to block peer');
    return;
  }

  await fetchPeers();
}

async function handleUnblockPeer(id: string) {
  setError('');
  const response = await fetch(`/peers/${id}/unblock`, { method: 'POST' });

  if (!response.ok) {
    const data = await response.json();
    setError(data.error || 'Failed to unblock peer');
    return;
  }

  await fetchPeers();
}
```

**Step 2: Add buttons to peer list items**

In the peer list `{peers.map((peer) => (` section, update the button logic. The current code is:

```tsx
{peer.status === 'pending_inbound' && (
  <button onClick={() => handleAcceptPeer(peer.id)}>Accept</button>
)}
{(peer.status === 'invite_failed' || peer.status === 'invited') && (
  <button onClick={() => handleRetryPeer(peer.id)}>Retry</button>
)}
<button onClick={() => handleRemovePeer(peer.id)}>Remove</button>
```

Replace with:

```tsx
{peer.status === 'pending_inbound' && (
  <button onClick={() => handleAcceptPeer(peer.id)}>Accept</button>
)}
{(peer.status === 'invite_failed' || peer.status === 'invited') && (
  <button onClick={() => handleRetryPeer(peer.id)}>Retry</button>
)}
{(peer.status === 'trusted' || peer.status === 'pending_inbound') && (
  <button onClick={() => handleBlockPeer(peer.id)}>Block</button>
)}
{peer.status === 'blocked' && (
  <button onClick={() => handleUnblockPeer(peer.id)}>Unblock</button>
)}
<button onClick={() => handleRemovePeer(peer.id)}>Remove</button>
```

**Step 3: TypeScript check**

Run: `cd gateway/client && npx tsc --noEmit`

**Step 4: Build check**

Run: `cd gateway/client && npm run build`

**Step 5: Commit**

```bash
git add gateway/client/src/pages/Settings.tsx
git commit -m "feat: add block/unblock buttons to peer list in Settings"
```

---

### Task 3: Docker Build Verification

**Step 1: Rebuild**

```bash
docker compose build --no-cache
docker compose up -d --force-recreate
```

**Step 2: Verify**

- Open Settings, see peer list with status indicators
- Trusted peer shows Block and Remove buttons
- Block a peer — status changes to blocked, Block button becomes Unblock
- Unblock a peer — status returns to trusted
- Blocked peer should not appear in guestbook peer links
