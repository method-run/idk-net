import { test, expect } from 'vitest';
import { computeNodeCode, formatCodeText, isNodeCode, mldsaSign, mldsaVerify, parseCodeText } from './node-code.js';
import { createTestNode } from './test-helpers.js';

test('the node code is 64 base64url characters, and it changes with either key', async () => {
  const [a, b] = await Promise.all([createTestNode(), createTestNode()]);

  expect(isNodeCode(a.nodeCode)).toBe(true);
  expect(computeNodeCode(a.publicKey, a.mldsaPublicKey)).toBe(a.nodeCode);
  expect(computeNodeCode(a.publicKey, b.mldsaPublicKey)).not.toBe(a.nodeCode);
  expect(computeNodeCode(b.publicKey, a.mldsaPublicKey)).not.toBe(a.nodeCode);
});

test('an ML-DSA-87 signature checks with its own key only', async () => {
  const [a, b] = await Promise.all([createTestNode(), createTestNode()]);
  const data = new TextEncoder().encode('hello');
  const signature = mldsaSign(data, a.mldsaPrivateKeyDer);

  expect(mldsaVerify(data, signature, a.mldsaPublicKey)).toBe(true);
  expect(mldsaVerify(data, signature, b.mldsaPublicKey)).toBe(false);
  expect(mldsaVerify(new TextEncoder().encode('hellp'), signature, a.mldsaPublicKey)).toBe(false);
  expect(mldsaVerify(data, signature, 'mldsa87:bm90IGEga2V5')).toBe(false);
});

test('the code text round-trips, with a nickname that needs escaping', () => {
  const code = { nodeCode: 'A'.repeat(64), address: 'https://example.org:8443', nickname: 'Bob; the "node"' };
  const text = formatCodeText(code);

  expect(text.startsWith('IDK4:')).toBe(true);
  expect(text.length).toBeLessThan(140);
  expect(parseCodeText(text)).toEqual(code);
});

test('the paste box finds the code inside a longer message', () => {
  const text = formatCodeText({ nodeCode: 'b'.repeat(64), address: 'https://203.0.113.9:8443', nickname: 'alice' });

  expect(parseCodeText(`Add me on idk-net: ${text}\nsee you!`)).toEqual({
    nodeCode: 'b'.repeat(64),
    address: 'https://203.0.113.9:8443',
    nickname: 'alice',
  });
});

test('text with no code, a short node code, or a bad address gives null', () => {
  expect(parseCodeText('hello')).toBeNull();
  expect(parseCodeText(`IDK4:${'a'.repeat(63)};https://x.org;n`)).toBeNull();
  expect(parseCodeText(`IDK4:${'a'.repeat(64)};ftp://x.org;n`)).toBeNull();
  expect(parseCodeText(`IDK4:${'a'.repeat(64)};https://x.org;%E0%A4%A`)).toBeNull();
});
