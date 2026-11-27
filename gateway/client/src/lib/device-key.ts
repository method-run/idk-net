// The device key: a non-extractable WebCrypto P-256 key pair kept in IndexedDB.
// The private key can sign device requests but can never be exported, so a
// hostile script in the app could use it, but not steal it. WebCrypto P-256, not
// WebAuthn: enough for a home admin, at a fraction of the cost.

import { idbGet, idbSet, idbDelete } from './idb.ts';

const CREDENTIAL_KEY = 'device-key';
const P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const;

/**
 * Generate a fresh non-extractable P-256 key pair, without storing it. The pair is
 * generated extractable so the public key can be exported for enrollment, and the
 * private key is then re-imported non-extractable. Pure, so it is unit-testable.
 *
 * @complexity O(1) plus keypair generation
 */
export async function generateDeviceKeyPair(): Promise<CryptoKeyPair> {
  const generated = await crypto.subtle.generateKey(P256, true, ['sign', 'verify']);
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', generated.privateKey);
  // extractable=false: the private key can sign but can never leave the browser.
  const privateKey = await crypto.subtle.importKey('pkcs8', pkcs8, P256, false, ['sign']);
  return { publicKey: generated.publicKey, privateKey };
}

/**
 * The stored device key pair, or null if this install has no key yet.
 * @complexity O(1) (one IndexedDB read)
 */
export async function getDeviceKey(): Promise<CryptoKeyPair | null> {
  const stored = await idbGet<CryptoKeyPair>('credential', CREDENTIAL_KEY);
  return stored ?? null;
}

/**
 * Generate a fresh key pair and store it. A CryptoKey is structured-cloneable in
 * the browser, so IndexedDB stores it without exposing the private key. Overwrites
 * any existing key.
 * @complexity O(1) plus keypair generation
 */
export async function createDeviceKey(): Promise<CryptoKeyPair> {
  const keyPair = await generateDeviceKeyPair();
  await idbSet('credential', CREDENTIAL_KEY, keyPair);
  return keyPair;
}

/**
 * The public key as a JWK string: what enrollment posts to the node, and what each
 * device request sends in the x-device-public-key header.
 * @complexity O(1)
 */
export async function exportPublicJwk(keyPair: CryptoKeyPair): Promise<string> {
  return JSON.stringify(await crypto.subtle.exportKey('jwk', keyPair.publicKey));
}

/** Forget this device's key, on sign-out or revoke. @complexity O(1) */
export async function clearDeviceKey(): Promise<void> {
  await idbDelete('credential', CREDENTIAL_KEY);
}
