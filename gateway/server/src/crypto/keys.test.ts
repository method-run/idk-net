import { test, expect } from 'vitest';
import { generateKeyPair, generateKeyPairFromSeed, formatPublicKey, parsePublicKey } from './keys.js';

test('generateKeyPair produces 32-byte public key and 64-byte private key', async () => {
  const { publicKey, privateKey } = await generateKeyPair();
  expect(publicKey.length).toBe(32);
  expect(privateKey.length).toBe(64);
});

test('generateKeyPairFromSeed is deterministic', async () => {
  const seed = new Uint8Array(32).fill(42);
  const pair1 = await generateKeyPairFromSeed(seed);
  const pair2 = await generateKeyPairFromSeed(seed);
  expect(Buffer.from(pair1.publicKey)).toEqual(Buffer.from(pair2.publicKey));
  expect(Buffer.from(pair1.privateKey)).toEqual(Buffer.from(pair2.privateKey));
});

test('generateKeyPairFromSeed rejects wrong seed length', async () => {
  const badSeed = new Uint8Array(16);
  await expect(generateKeyPairFromSeed(badSeed)).rejects.toThrow('Seed must be 32 bytes');
});

test('formatPublicKey produces ed25519: prefixed string', async () => {
  const { publicKey } = await generateKeyPair();
  const formatted = formatPublicKey(publicKey);
  expect(formatted).toMatch(/^ed25519:.+$/);
});

test('parsePublicKey round-trips with formatPublicKey', async () => {
  const { publicKey } = await generateKeyPair();
  const formatted = formatPublicKey(publicKey);
  const parsed = parsePublicKey(formatted);
  expect(Buffer.from(parsed)).toEqual(Buffer.from(publicKey));
});

test('parsePublicKey rejects invalid prefix', () => {
  expect(() => parsePublicKey('rsa:abc')).toThrow('must start with "ed25519:"');
});

test('parsePublicKey rejects invalid base64', () => {
  expect(() => parsePublicKey('ed25519:!!invalid!!')).toThrow('invalid base64');
});

test('parsePublicKey rejects wrong key length', () => {
  const shortKey = Buffer.from(new Uint8Array(16)).toString('base64');
  expect(() => parsePublicKey(`ed25519:${shortKey}`)).toThrow('must be 32 bytes');
});
