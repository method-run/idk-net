import { test, expect, vi, afterEach } from 'vitest';
import { validateTimestamp, verifyNodeRequest, verifySignature } from './verification.js';
import { createTestNode } from './test-helpers.js';
import { signRequest } from './signing.js';
import { generateKeyPairFromSeed, formatPublicKey } from './keys.js';
import { createReplayGuard } from './replay-guard.js';
import { generateMldsaKeyPair } from './node-code.js';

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
    createReplayGuard(),
  );

  expect(result.valid).toBe(true);
  expect(result.timestamp).toBeDefined();
});

test('verifySignature: concurrent replays of one signature — only the first succeeds (TOCTOU)', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

  const seed = new Uint8Array(32).fill(7);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);
  const headers = await signRequest('POST', '/entries', '{"body":"hi"}', {
    ...TEST_MLDSA,
    ed25519PrivateKey: privateKey,
    ed25519PublicKey: formattedPublicKey,
  });
  const guard = createReplayGuard();

  // Fire many verifications of the SAME signature concurrently against one guard.
  // Pre-fix (check-then-record around the async verify) all 10 would pass; the
  // synchronous reserve() lets exactly one through.
  const results = await Promise.all(
    Array.from({ length: 10 }, () =>
      verifySignature(
        'POST',
        '/entries',
        '{"body":"hi"}',
        headers['X-IDK-Signature'],
        headers['X-IDK-PublicKey'],
        300,
        guard,
      ),
    ),
  );

  expect(results.filter((r) => r.valid)).toHaveLength(1);
  expect(results.filter((r) => !r.valid && r.reason === 'replayed')).toHaveLength(9);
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
    createReplayGuard(),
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

test('verifySignature rejects replayed signature', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);
  const headers = await signRequest('GET', '/test', null, {
    ...TEST_MLDSA,
    ed25519PrivateKey: privateKey,
    ed25519PublicKey: formattedPublicKey,
  });
  const guard = createReplayGuard();

  const first = await verifySignature(
    'GET',
    '/test',
    null,
    headers['X-IDK-Signature'],
    headers['X-IDK-PublicKey'],
    300,
    guard,
  );
  expect(first.valid).toBe(true);

  const second = await verifySignature(
    'GET',
    '/test',
    null,
    headers['X-IDK-Signature'],
    headers['X-IDK-PublicKey'],
    300,
    guard,
  );
  expect(second.valid).toBe(false);
  expect(second.reason).toBe('replayed');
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
  const headers = await node.sign('POST', '/x', 'body');
  const otherHeaders = await other.sign('POST', '/x', 'body');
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
