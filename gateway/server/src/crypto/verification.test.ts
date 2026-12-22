import { test, expect, vi, afterEach } from 'vitest';
import { validateTimestamp, verifyNodeRequest, verifySignature } from './verification.js';
import { createTestNode } from './test-helpers.js';
import { signRequest, type SignedHeaders } from './signing.js';
import { generateKeyPairFromSeed, formatPublicKey } from './keys.js';
import { createReplayGuard } from './replay-guard.js';
import { generateMldsaKeyPair, mldsaSign } from './node-code.js';

// One ML-DSA-87 key for every test here; the Ed25519 key comes from a fixed seed.
const TEST_MLDSA = { mldsaPrivateKeyDer: generateMldsaKeyPair().privateKeyDer };

afterEach(() => {
  vi.useRealTimers();
});

test('validateTimestamp accepts recent timestamp', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

  const now = Math.floor(Date.now() / 1000);
  const result = validateTimestamp(now - 60); // 1 minute ago

  expect(result.valid).toBe(true);
});

test('validateTimestamp rejects timestamp older than window', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

  const now = Math.floor(Date.now() / 1000);
  const result = validateTimestamp(now - 400); // More than 5 minutes

  expect(result.valid).toBe(false);
  expect(result.reason).toBe('expired');
});

test('validateTimestamp rejects timestamp too far in future', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

  const now = Math.floor(Date.now() / 1000);
  const result = validateTimestamp(now + 120); // 2 minutes in future

  expect(result.valid).toBe(false);
  expect(result.reason).toBe('future');
});

test('validateTimestamp allows small clock skew (60s)', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

  const now = Math.floor(Date.now() / 1000);
  const result = validateTimestamp(now + 30); // 30 seconds in future

  expect(result.valid).toBe(true);
});

test('verifySignature accepts valid signature', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);

  const headers = await signRequest('POST', '/entries', '{"body":"hello"}', {
    ...TEST_MLDSA,
    ed25519PrivateKey: privateKey,
    ed25519PublicKey: formattedPublicKey,
  });

  const result = await verifySignature(
    'POST',
    '/entries',
    '{"body":"hello"}',
    headers['X-IDK-Signature'],
    headers['X-IDK-PublicKey'],
    300,
  );

  expect(result.valid).toBe(true);
  expect(result.timestamp).toBeDefined();
});

test('verifySignature rejects missing signature header', async () => {
  const result = await verifySignature('POST', '/entries', '{}', undefined, 'ed25519:abc');
  expect(result.valid).toBe(false);
  expect(result.reason).toBe('missing_header');
});

test('verifySignature rejects missing public key header', async () => {
  const result = await verifySignature('POST', '/entries', '{}', '123:sig', undefined);
  expect(result.valid).toBe(false);
  expect(result.reason).toBe('missing_header');
});

test('verifySignature rejects tampered body', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);

  const headers = await signRequest('POST', '/entries', '{"body":"hello"}', {
    ...TEST_MLDSA,
    ed25519PrivateKey: privateKey,
    ed25519PublicKey: formattedPublicKey,
  });

  const result = await verifySignature(
    'POST',
    '/entries',
    '{"body":"TAMPERED"}',
    headers['X-IDK-Signature'],
    headers['X-IDK-PublicKey'],
    300,
  );

  expect(result.valid).toBe(false);
  expect(result.reason).toBe('signature_invalid');
});

test('verifySignature rejects expired signature', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);

  // Sign with old timestamp
  const oldTs = Math.floor(Date.now() / 1000) - 400;
  const headers = await signRequest(
    'POST',
    '/entries',
    '{}',
    { ...TEST_MLDSA, ed25519PrivateKey: privateKey, ed25519PublicKey: formattedPublicKey },
    oldTs,
  );

  const result = await verifySignature(
    'POST',
    '/entries',
    '{}',
    headers['X-IDK-Signature'],
    headers['X-IDK-PublicKey'],
  );

  expect(result.valid).toBe(false);
  expect(result.reason).toBe('timestamp_expired');
});

test('verifySignature rejects invalid public key format', async () => {
  const result = await verifySignature('POST', '/entries', '{}', '123:sig', 'bad-key-format');
  expect(result.valid).toBe(false);
  expect(result.reason).toBe('unknown_key_format');
});

test('verifySignature rejects malformed signature header', async () => {
  const result = await verifySignature('POST', '/entries', '{}', 'no-colon-here', 'ed25519:abc');
  expect(result.valid).toBe(false);
  expect(result.reason).toBe('invalid_format');
});

test('verifyNodeRequest accepts a request with both signatures', async () => {
  const node = await createTestNode();
  const headers = await node.sign('POST', '/x', '{"a":1}');
  const result = await verifyNodeRequest(
    'POST',
    '/x',
    '{"a":1}',
    { signature: headers['X-IDK-Signature'], pqSignature: headers['X-IDK-Signature-PQ'] },
    { ed25519PublicKey: node.publicKey, mldsaPublicKey: node.mldsaPublicKey },
    createReplayGuard(),
  );

  expect(result.valid).toBe(true);
});

test('verifyNodeRequest refuses a missing, a wrong, or a mismatched ML-DSA-87 signature', async () => {
  const [node, other] = await Promise.all([createTestNode(), createTestNode()]);
  // One timestamp for both, so the other node's signature fails on its bytes, not on a
  // timestamp from the next second.
  const now = Math.floor(Date.now() / 1000);
  const headers = await node.sign('POST', '/x', 'body', now);
  const otherHeaders = await other.sign('POST', '/x', 'body', now);
  const keys = { ed25519PublicKey: node.publicKey, mldsaPublicKey: node.mldsaPublicKey };
  const check = (pqSignature: string | undefined, mldsaPublicKey: string | null = node.mldsaPublicKey) =>
    verifyNodeRequest(
      'POST',
      '/x',
      'body',
      { signature: headers['X-IDK-Signature'], pqSignature },
      { ...keys, mldsaPublicKey },
      createReplayGuard(),
    );

  expect(await check(undefined)).toMatchObject({ valid: false, reason: 'missing_header' });
  expect(await check(headers['X-IDK-Signature-PQ'], null)).toMatchObject({ valid: false, reason: 'missing_header' });
  expect(await check(otherHeaders['X-IDK-Signature-PQ'])).toMatchObject({ valid: false, reason: 'signature_invalid' });
  expect(await check(headers['X-IDK-Signature-PQ'], other.mldsaPublicKey)).toMatchObject({
    valid: false,
    reason: 'signature_invalid',
  });

  // The same ML-DSA signature with another timestamp does not count.
  const [, pq] = headers['X-IDK-Signature-PQ'].split(':');
  const ts = Number(headers['X-IDK-Signature'].split(':')[0]);

  expect(await check(`${ts - 1}:${pq}`)).toMatchObject({ valid: false, reason: 'invalid_format' });
});

// --- The replay guard keys on the ML-DSA-87 signature bytes (F5) ---

function nodeHeaders(headers: SignedHeaders) {
  return { signature: headers['X-IDK-Signature'], pqSignature: headers['X-IDK-Signature-PQ'] };
}

test('two identical requests in the same second both pass, because each ML-DSA-87 signature is new', async () => {
  const node = await createTestNode();
  const keys = { ed25519PublicKey: node.publicKey, mldsaPublicKey: node.mldsaPublicKey };
  const ts = Math.floor(Date.now() / 1000);
  const guard = createReplayGuard();
  const first = await node.sign('POST', '/inbox', '{"a":1}', ts);
  const second = await node.sign('POST', '/inbox', '{"a":1}', ts);

  expect(first['X-IDK-Signature']).toBe(second['X-IDK-Signature']);
  expect(await verifyNodeRequest('POST', '/inbox', '{"a":1}', nodeHeaders(first), keys, guard)).toMatchObject({
    valid: true,
  });
  expect(await verifyNodeRequest('POST', '/inbox', '{"a":1}', nodeHeaders(second), keys, guard)).toMatchObject({
    valid: true,
  });
});

test('the same request sent again is a replay, also with a 0 before the time or without base64 padding', async () => {
  const node = await createTestNode();
  const keys = { ed25519PublicKey: node.publicKey, mldsaPublicKey: node.mldsaPublicKey };
  const headers = nodeHeaders(await node.sign('GET', '/x', null));
  const guard = createReplayGuard();
  const check = (h: { signature: string; pqSignature: string }) => verifyNodeRequest('GET', '/x', null, h, keys, guard);

  expect(await check(headers)).toMatchObject({ valid: true });
  expect(await check(headers)).toMatchObject({ valid: false, reason: 'replayed' });

  // Node reads these as the same signatures, so they must count as the same request.
  const unpadded = {
    signature: headers.signature.replace(/=+$/, ''),
    pqSignature: headers.pqSignature.replace(/=+$/, ''),
  };
  expect(unpadded.pqSignature).not.toBe(headers.pqSignature);
  expect(await check(unpadded)).toMatchObject({ valid: false, reason: 'replayed' });
  expect(await check({ signature: `0${headers.signature}`, pqSignature: `0${headers.pqSignature}` })).toMatchObject({
    valid: false,
  });
});

test('a timestamp that is not all digits is refused', async () => {
  const node = await createTestNode();
  const keys = { ed25519PublicKey: node.publicKey, mldsaPublicKey: node.mldsaPublicKey };
  const headers = nodeHeaders(await node.sign('GET', '/x', null));
  const [ts, ed] = headers.signature.split(':');
  const [, pq] = headers.pqSignature.split(':');
  const result = await verifyNodeRequest(
    'GET',
    '/x',
    null,
    { signature: `${ts}x:${ed}`, pqSignature: `${ts}x:${pq}` },
    keys,
    createReplayGuard(),
  );

  expect(result).toMatchObject({ valid: false, reason: 'invalid_format' });
});

test('a request that fails a signature check leaves no claim in the guard', async () => {
  const [node, other] = await Promise.all([createTestNode(), createTestNode()]);
  const keys = { ed25519PublicKey: node.publicKey, mldsaPublicKey: node.mldsaPublicKey };
  const ts = Math.floor(Date.now() / 1000);
  const headers = nodeHeaders(await node.sign('GET', '/x', null, ts));
  const wrongPq = nodeHeaders(await other.sign('GET', '/x', null, ts)).pqSignature;
  const guard = createReplayGuard();

  expect(await verifyNodeRequest('GET', '/x', null, { ...headers, pqSignature: wrongPq }, keys, guard)).toMatchObject({
    reason: 'signature_invalid',
  });
  expect(guard.size).toBe(0);
  expect(await verifyNodeRequest('GET', '/x', null, headers, keys, guard)).toMatchObject({ valid: true });
});

test('ML-DSA-87 signing in this Node is randomized, which the replay guard relies on', () => {
  const message = new TextEncoder().encode('same bytes');

  expect(
    mldsaSign(message, TEST_MLDSA.mldsaPrivateKeyDer).equals(mldsaSign(message, TEST_MLDSA.mldsaPrivateKeyDer)),
  ).toBe(false);
});

test('concurrent copies of one request: only the first passes', async () => {
  const node = await createTestNode();
  const keys = { ed25519PublicKey: node.publicKey, mldsaPublicKey: node.mldsaPublicKey };
  const headers = nodeHeaders(await node.sign('POST', '/entries', '{"body":"hi"}'));
  const guard = createReplayGuard();

  // The guard reserves before the async checks, so it lets exactly one copy through.
  const results = await Promise.all(
    Array.from({ length: 10 }, () => verifyNodeRequest('POST', '/entries', '{"body":"hi"}', headers, keys, guard)),
  );

  expect(results.filter((r) => r.valid)).toHaveLength(1);
  expect(results.filter((r) => r.reason === 'replayed')).toHaveLength(9);
});
