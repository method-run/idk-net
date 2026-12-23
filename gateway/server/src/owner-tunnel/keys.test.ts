import { createPrivateKey, createPublicKey, diffieHellman } from 'node:crypto';
import { expect, test } from 'vitest';
import { generateWireguardKeyPair, isWireguardKey, wireguardPublicKey } from './keys.js';

// A pair that `wg genkey | tee /dev/stderr | wg pubkey` made, so the node agrees with the WireGuard tools.
const WG_TOOLS_PRIVATE = 'uE8V7wUglCJG0u9wk/Yme3e5M3w86vacCGKsV7q6x0I=';
const WG_TOOLS_PUBLIC = 'tqXPDyXlFDidd0HsJjDKydxzSS+4eBmd5QneXDenKgQ=';

const PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

function privateKeyObject(base64: string) {
  return createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, Buffer.from(base64, 'base64')]),
    format: 'der',
    type: 'pkcs8',
  });
}

function publicKeyObject(base64: string) {
  const x = Buffer.from(base64, 'base64').toString('base64url');
  return createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x }, format: 'jwk' });
}

test('a new key pair is two WireGuard keys, and the public key belongs to the private key', () => {
  const pair = generateWireguardKeyPair();

  expect(isWireguardKey(pair.privateKey)).toBe(true);
  expect(isWireguardKey(pair.publicKey)).toBe(true);
  expect(wireguardPublicKey(pair.privateKey)).toBe(pair.publicKey);
});

test('two key pairs agree on one shared secret, as the node and a device do', () => {
  const node = generateWireguardKeyPair();
  const device = generateWireguardKeyPair();
  const nodeSide = diffieHellman({
    privateKey: privateKeyObject(node.privateKey),
    publicKey: publicKeyObject(device.publicKey),
  });
  const deviceSide = diffieHellman({
    privateKey: privateKeyObject(device.privateKey),
    publicKey: publicKeyObject(node.publicKey),
  });

  expect(nodeSide.equals(deviceSide)).toBe(true);
});

test('the public key matches what the WireGuard tools give', () => {
  expect(wireguardPublicKey(WG_TOOLS_PRIVATE)).toBe(WG_TOOLS_PUBLIC);
});

test('a key check refuses text that is not 32 bytes of base64', () => {
  expect(isWireguardKey('')).toBe(false);
  expect(isWireguardKey('abc=')).toBe(false);
  expect(isWireguardKey(`${WG_TOOLS_PUBLIC.slice(0, 43)}\n`)).toBe(false);
  expect(isWireguardKey(`${WG_TOOLS_PUBLIC}\nAllowedIPs = 0.0.0.0/0`)).toBe(false);
});
