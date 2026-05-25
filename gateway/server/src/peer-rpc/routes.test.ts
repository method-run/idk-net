import { test, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { registerPeerRpcRoutes } from './routes.js';
import { createMockTrustStoreDb } from '../db/test-helpers.js';
import { generateKeyPair, formatPublicKey } from '../crypto/keys.js';
import { signRequest } from '../crypto/signing.js';

async function createTestIdentity() {
  const { publicKey, privateKey } = await generateKeyPair();
  const formattedPublicKey = formatPublicKey(publicKey);
  return { publicKey: formattedPublicKey, privateKey };
}

let mockDb: ReturnType<typeof createMockTrustStoreDb>;

beforeEach(() => {
  mockDb = createMockTrustStoreDb();
});

async function buildTestApp() {
  const app = Fastify();
  await app.register(async (app) => {
    await registerPeerRpcRoutes(app, mockDb);
  });
  await app.ready();
  return app;
}

test('POST /peer-rpc/invite creates pending_inbound peer from valid signed invite', async () => {
  const app = await buildTestApp();
  const sender = await createTestIdentity();

  const contactCard = {
    version: 2,
    nickname: 'sender-node',
    public_key: sender.publicKey,
    hash_domain: 'abcd1234',
    endpoints: ['http://203.0.113.1:9090'],
  };

  const body = JSON.stringify({ contactCard, note: 'Hello!' });
  const headers = await signRequest('POST', '/peer-rpc/invite', body, sender.privateKey, sender.publicKey);

  const response = await app.inject({
    method: 'POST',
    url: '/peer-rpc/invite',
    headers: { 'content-type': 'application/json', ...headers },
    payload: body,
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().ok).toBe(true);
  expect(mockDb._peers).toHaveLength(1);
  expect(mockDb._peers[0].status).toBe('pending_inbound');
  expect(mockDb._peers[0].notes).toBe('Hello!');
});

test('POST /peer-rpc/invite returns 401 with invalid signature', async () => {
  const app = await buildTestApp();
  const sender = await createTestIdentity();
  const other = await createTestIdentity();

  const contactCard = {
    version: 2,
    nickname: 'sender-node',
    public_key: sender.publicKey,
    hash_domain: 'abcd1234',
    endpoints: [],
  };

  const body = JSON.stringify({ contactCard });
  // Sign with a different key than the one in the contact card
  const headers = await signRequest('POST', '/peer-rpc/invite', body, other.privateKey, other.publicKey);

  const response = await app.inject({
    method: 'POST',
    url: '/peer-rpc/invite',
    headers: { 'content-type': 'application/json', ...headers },
    payload: body,
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('POST /peer-rpc/invite returns 409 for duplicate peer', async () => {
  const app = await buildTestApp();
  const sender = await createTestIdentity();

  const contactCard = {
    version: 2,
    nickname: 'sender-node',
    public_key: sender.publicKey,
    hash_domain: 'abcd1234',
    endpoints: [],
  };

  // Add peer with non-trusted status first
  await mockDb.addPeer({
    nickname: 'sender-node',
    publicKey: sender.publicKey,
    hashDomain: 'abcd1234',
    endpoints: [],
    status: 'pending_inbound',
  });

  const body = JSON.stringify({ contactCard });
  const headers = await signRequest('POST', '/peer-rpc/invite', body, sender.privateKey, sender.publicKey);

  const response = await app.inject({
    method: 'POST',
    url: '/peer-rpc/invite',
    headers: { 'content-type': 'application/json', ...headers },
    payload: body,
  });

  await app.close();
  expect(response.statusCode).toBe(409);
});

test('POST /peer-rpc/invite returns mutual when peer already trusted', async () => {
  const app = await buildTestApp();
  const sender = await createTestIdentity();

  const contactCard = {
    version: 2,
    nickname: 'sender-node',
    public_key: sender.publicKey,
    hash_domain: 'abcd1234',
    endpoints: [],
  };

  // Add peer as already trusted (they accepted our invite earlier)
  await mockDb.addPeer({
    nickname: 'sender-node',
    publicKey: sender.publicKey,
    hashDomain: 'abcd1234',
    endpoints: [],
    status: 'trusted',
  });

  const body = JSON.stringify({ contactCard });
  const headers = await signRequest('POST', '/peer-rpc/invite', body, sender.privateKey, sender.publicKey);

  const response = await app.inject({
    method: 'POST',
    url: '/peer-rpc/invite',
    headers: { 'content-type': 'application/json', ...headers },
    payload: body,
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ ok: true, mutual: true });
});

test('POST /peer-rpc/accept updates invited peer to trusted', async () => {
  const app = await buildTestApp();
  const accepter = await createTestIdentity();

  // Set up an invited peer
  await mockDb.addPeer({
    nickname: 'accepter-node',
    publicKey: accepter.publicKey,
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9091'],
    status: 'invited',
  });

  const body = JSON.stringify({ publicKey: accepter.publicKey });
  const headers = await signRequest('POST', '/peer-rpc/accept', body, accepter.privateKey, accepter.publicKey);

  const response = await app.inject({
    method: 'POST',
    url: '/peer-rpc/accept',
    headers: { 'content-type': 'application/json', ...headers },
    payload: body,
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().ok).toBe(true);
  expect(mockDb._peers[0].status).toBe('trusted');
});

test('POST /peer-rpc/accept returns 404 for unknown peer', async () => {
  const app = await buildTestApp();
  const unknown = await createTestIdentity();

  const body = JSON.stringify({ publicKey: unknown.publicKey });
  const headers = await signRequest('POST', '/peer-rpc/accept', body, unknown.privateKey, unknown.publicKey);

  const response = await app.inject({
    method: 'POST',
    url: '/peer-rpc/accept',
    headers: { 'content-type': 'application/json', ...headers },
    payload: body,
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('peer-rpc invite stores tls_fingerprint from v3 contact card', async () => {
  const app = await buildTestApp();
  const sender = await createTestIdentity();
  const fingerprint = 'b'.repeat(64);

  const contactCard = {
    version: 3,
    nickname: 'sender-node',
    public_key: sender.publicKey,
    hash_domain: 'abcd1234',
    endpoints: ['http://203.0.113.1:9090'],
    tls_fingerprint: fingerprint,
  };

  const body = JSON.stringify({ contactCard });
  const headers = await signRequest('POST', '/peer-rpc/invite', body, sender.privateKey, sender.publicKey);

  const response = await app.inject({
    method: 'POST',
    url: '/peer-rpc/invite',
    headers: { 'content-type': 'application/json', ...headers },
    payload: body,
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(mockDb._peers).toHaveLength(1);
  expect(mockDb._peers[0].tlsFingerprint).toBe(fingerprint);
});

test('peer-rpc invite stores null tls_fingerprint from v2 contact card', async () => {
  const app = await buildTestApp();
  const sender = await createTestIdentity();

  const contactCard = {
    version: 2,
    nickname: 'sender-node',
    public_key: sender.publicKey,
    hash_domain: 'abcd1234',
    endpoints: ['http://203.0.113.1:9090'],
  };

  const body = JSON.stringify({ contactCard });
  const headers = await signRequest('POST', '/peer-rpc/invite', body, sender.privateKey, sender.publicKey);

  const response = await app.inject({
    method: 'POST',
    url: '/peer-rpc/invite',
    headers: { 'content-type': 'application/json', ...headers },
    payload: body,
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(mockDb._peers).toHaveLength(1);
  expect(mockDb._peers[0].tlsFingerprint).toBeNull();
});

test('POST /peer-rpc/accept returns 400 for non-invited peer', async () => {
  const app = await buildTestApp();
  const peer = await createTestIdentity();

  await mockDb.addPeer({
    nickname: 'peer-node',
    publicKey: peer.publicKey,
    hashDomain: 'abcd1234',
    endpoints: [],
    status: 'trusted',
  });

  const body = JSON.stringify({ publicKey: peer.publicKey });
  const headers = await signRequest('POST', '/peer-rpc/accept', body, peer.privateKey, peer.publicKey);

  const response = await app.inject({
    method: 'POST',
    url: '/peer-rpc/accept',
    headers: { 'content-type': 'application/json', ...headers },
    payload: body,
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});
