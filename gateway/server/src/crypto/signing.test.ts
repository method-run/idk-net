import { test, expect } from 'vitest';
import { createSignaturePayload, signRequest } from './signing.js';
import { generateKeyPairFromSeed, formatPublicKey } from './keys.js';

test('createSignaturePayload formats timestamp:METHOD:path:bodyHash', () => {
  const result = createSignaturePayload(1704067200, 'POST', '/guestbook', 'abc123');
  expect(result).toBe('1704067200:POST:/guestbook:abc123');
});

test('createSignaturePayload uppercases method', () => {
  const result = createSignaturePayload(1704067200, 'post', '/guestbook', 'abc123');
  expect(result).toBe('1704067200:POST:/guestbook:abc123');
});

test('signRequest returns X-IDK-Signature and X-IDK-PublicKey headers', async () => {
  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);

  const headers = await signRequest('POST', '/entries', '{"body":"hello"}', privateKey, formattedPublicKey, 1704067200);

  expect(headers['X-IDK-Signature']).toMatch(/^1704067200:.+$/);
  expect(headers['X-IDK-PublicKey']).toBe(formattedPublicKey);
});

test('signRequest produces different signatures for different bodies', async () => {
  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);
  const ts = 1704067200;

  const headers1 = await signRequest('POST', '/entries', '{"body":"hello"}', privateKey, formattedPublicKey, ts);
  const headers2 = await signRequest('POST', '/entries', '{"body":"world"}', privateKey, formattedPublicKey, ts);

  expect(headers1['X-IDK-Signature']).not.toBe(headers2['X-IDK-Signature']);
});

test('signRequest handles null body', async () => {
  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);

  const headers = await signRequest('GET', '/entries', null, privateKey, formattedPublicKey, 1704067200);

  expect(headers['X-IDK-Signature']).toMatch(/^1704067200:.+$/);
});
