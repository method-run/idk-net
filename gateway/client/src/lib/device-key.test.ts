import { test, expect } from 'vitest';
import { generateDeviceKeyPair, exportPublicJwk } from './device-key.ts';

test('generateDeviceKeyPair makes a non-extractable P-256 private key + exportable public key', async () => {
  const keyPair = await generateDeviceKeyPair();
  expect(keyPair.privateKey.type).toBe('private');
  expect(keyPair.privateKey.extractable).toBe(false); // can sign, can never be exfiltrated
  expect((keyPair.privateKey.algorithm as EcKeyAlgorithm).namedCurve).toBe('P-256');
  expect(keyPair.publicKey.extractable).toBe(true);
});

test('exportPublicJwk returns a P-256 EC JWK with no private scalar', async () => {
  const jwk = JSON.parse(await exportPublicJwk(await generateDeviceKeyPair()));
  expect(jwk).toMatchObject({ kty: 'EC', crv: 'P-256' });
  expect(typeof jwk.x).toBe('string');
  expect(typeof jwk.y).toBe('string');
  expect(jwk.d).toBeUndefined(); // the PUBLIC jwk must not carry the private key
});

test('the non-extractable private key can still sign (a usable credential)', async () => {
  const keyPair = await generateDeviceKeyPair();
  const data = new TextEncoder().encode('hello');
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keyPair.privateKey, data);
  expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, keyPair.publicKey, sig, data)).toBe(true);
});
