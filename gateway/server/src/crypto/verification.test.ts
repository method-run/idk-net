import { test, expect, vi, afterEach } from 'vitest';
import { validateTimestamp, verifySignature } from './verification.js';
import { signRequest } from './signing.js';
import { generateKeyPairFromSeed, formatPublicKey } from './keys.js';
import { createReplayGuard } from './replay-guard.js';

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

  const headers = await signRequest('POST', '/entries', '{"body":"hello"}', privateKey, formattedPublicKey);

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
  const headers = await signRequest('POST', '/entries', '{"body":"hi"}', privateKey, formattedPublicKey);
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

  const headers = await signRequest('POST', '/entries', '{"body":"hello"}', privateKey, formattedPublicKey);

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
  const headers = await signRequest('POST', '/entries', '{}', privateKey, formattedPublicKey, oldTs);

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
  const headers = await signRequest('GET', '/test', null, privateKey, formattedPublicKey);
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
