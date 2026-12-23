import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';

// WireGuard keys are X25519 keys, written as 32 raw bytes in standard base64.
const KEY_BYTES = 32;
// 43 base64 characters and one "=": exactly 32 bytes.
const BASE64_KEY = /^[A-Za-z0-9+/]{43}=$/;
// The PKCS#8 header for a raw X25519 private key (RFC 8410), so Node can read the raw bytes.
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

/** A WireGuard key pair, each key in standard base64, as the WireGuard apps write it. */
export interface WireguardKeyPair {
  privateKey: string;
  publicKey: string;
}

/**
 * Make a new WireGuard key pair. The owner tunnel makes one for the node, and one for
 * each device you add; the device's private key goes only into its config.
 *
 * @complexity O(1)
 */
export function generateWireguardKeyPair(): WireguardKeyPair {
  const { privateKey } = generateKeyPairSync('x25519');
  const jwk = privateKey.export({ format: 'jwk' });

  return {
    privateKey: Buffer.from(jwk.d!, 'base64url').toString('base64'),
    publicKey: Buffer.from(jwk.x!, 'base64url').toString('base64'),
  };
}

/**
 * The public key for a WireGuard private key, as `wg pubkey` gives it.
 * The owner tunnel uses it to check the node's stored key at each load.
 *
 * @complexity O(1)
 */
export function wireguardPublicKey(privateKey: string): string {
  const der = Buffer.concat([X25519_PKCS8_PREFIX, Buffer.from(privateKey, 'base64')]);
  const jwk = createPublicKey(createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })).export({ format: 'jwk' });

  return Buffer.from(jwk.x!, 'base64url').toString('base64');
}

/**
 * Tell if a string is a WireGuard key: 32 bytes in standard base64. A config file holds
 * only keys that pass, so no text from elsewhere can add a line to it.
 *
 * @complexity O(1)
 */
export function isWireguardKey(value: string): boolean {
  return BASE64_KEY.test(value) && Buffer.from(value, 'base64').length === KEY_BYTES;
}
