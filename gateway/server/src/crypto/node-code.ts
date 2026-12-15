// The node's post-quantum key (ML-DSA-87), and the node code: a hash of the node's two
// public keys that people swap in person or by message. The node code is short enough
// for a QR code, and a node checks a friend's full card against it.

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { parsePublicKey } from './keys.js';

const MLDSA_KEY_TYPE = 'ml-dsa-87';
const MLDSA_KEY_PREFIX = 'mldsa87:';
// Separates the node code from any other hash of the same keys.
const NODE_CODE_LABEL = 'idk-net node code v1\0';
// SHA-384: 48 bytes, safe against a quantum computer at the CNSA 2.0 level.
const NODE_CODE_HASH = 'sha384';
const NODE_CODE_PATTERN = /^[A-Za-z0-9_-]{64}$/;
/** What the code text starts with: the QR code, and the text you send to a friend far away. */
export const CODE_TEXT_PREFIX = 'IDK4:';
const CODE_TEXT_PATTERN = /IDK4:([A-Za-z0-9_-]{64});(https?:\/\/[^;\s]+);([^\s]*)/;

export interface MldsaKeyPair {
  /** `mldsa87:` and the base64 SubjectPublicKeyInfo. */
  publicKey: string;
  /** The PKCS#8 private key (DER). The caller encrypts it at rest. */
  privateKeyDer: Buffer;
}

/**
 * Make a new ML-DSA-87 key pair for the node. It signs beside the Ed25519 key.
 * Used once per node, when the node first needs a post-quantum key.
 *
 * @complexity O(1) plus one key generation
 */
export function generateMldsaKeyPair(): MldsaKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync(MLDSA_KEY_TYPE);
  const spki = publicKey.export({ type: 'spki', format: 'der' });

  return {
    publicKey: `${MLDSA_KEY_PREFIX}${spki.toString('base64')}`,
    privateKeyDer: privateKey.export({ type: 'pkcs8', format: 'der' }),
  };
}

/**
 * Read an `mldsa87:` public key. Throws when it is not an ML-DSA-87 key.
 * Used when a node checks a friend's card and signatures.
 *
 * @complexity O(n) in the key size
 */
export function parseMldsaPublicKey(formatted: string): Buffer {
  if (!formatted.startsWith(MLDSA_KEY_PREFIX)) throw new Error(`ML-DSA key must start with "${MLDSA_KEY_PREFIX}"`);

  const spki = Buffer.from(formatted.slice(MLDSA_KEY_PREFIX.length), 'base64');
  const key = createPublicKey({ key: spki, format: 'der', type: 'spki' });

  if (key.asymmetricKeyType !== MLDSA_KEY_TYPE) throw new Error('Not an ML-DSA-87 key');

  return spki;
}

/**
 * Sign bytes with the node's ML-DSA-87 private key.
 * Used for card signatures and request signatures.
 *
 * @complexity O(n) in the data size
 */
export function mldsaSign(data: Uint8Array, privateKeyDer: Uint8Array): Buffer {
  const key = createPrivateKey({ key: Buffer.from(privateKeyDer), format: 'der', type: 'pkcs8' });
  return sign(null, data, key);
}

/**
 * Check an ML-DSA-87 signature. False for a bad signature or a bad key; never throws.
 * Used for card signatures and request signatures.
 *
 * @complexity O(n) in the data size
 */
export function mldsaVerify(data: Uint8Array, signature: Uint8Array, formattedPublicKey: string): boolean {
  try {
    const spki = parseMldsaPublicKey(formattedPublicKey);
    const key = createPublicKey({ key: spki, format: 'der', type: 'spki' });
    return verify(null, data, key, signature);
  } catch {
    return false;
  }
}

/**
 * The node code: SHA-384 over a label and the node's two public keys, in base64url.
 * Swapped in person, it lets a node check a friend's full card from the network.
 *
 * @complexity O(n) in the key size
 */
export function computeNodeCode(ed25519PublicKey: string, mldsaPublicKey: string): string {
  return createHash(NODE_CODE_HASH)
    .update(NODE_CODE_LABEL)
    .update(parsePublicKey(ed25519PublicKey))
    .update(parseMldsaPublicKey(mldsaPublicKey))
    .digest('base64url');
}

/** True for a well-formed node code. */
export function isNodeCode(value: unknown): value is string {
  return typeof value === 'string' && NODE_CODE_PATTERN.test(value);
}

export interface CodeText {
  nodeCode: string;
  /** The node's public address, where a friend's node fetches the card. */
  address: string;
  nickname: string;
}

/**
 * Make the code text: what the QR code shows, and what you send to a friend far away.
 * The nickname is only a label for the screen; the node code decides who the friend is.
 *
 * @complexity O(n) in the nickname length
 */
export function formatCodeText(code: CodeText): string {
  return `${CODE_TEXT_PREFIX}${code.nodeCode};${code.address};${encodeURIComponent(code.nickname)}`;
}

/**
 * Find the code text in a scan or in a pasted message, and read it. Null when there is none.
 * The paste box accepts a whole message, so the code may sit inside other text.
 *
 * @complexity O(n) in the text length
 */
export function parseCodeText(text: string): CodeText | null {
  const match = CODE_TEXT_PATTERN.exec(text);

  if (!match) return null;

  let nickname: string;

  try {
    nickname = decodeURIComponent(match[3]);
  } catch {
    return null;
  }

  try {
    new URL(match[2]);
  } catch {
    return null;
  }

  return { nodeCode: match[1], address: match[2], nickname };
}
