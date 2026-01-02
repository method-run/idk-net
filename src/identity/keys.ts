import * as ed from '@noble/ed25519';

export interface KeyPair {
  publicKey: Uint8Array; // 32 bytes
  privateKey: Uint8Array; // 64 bytes (seed + public key)
}

const KEY_PREFIX = 'ed25519:';
// Ed25519 produces 32-byte public keys and uses 32-byte seeds.
const PUBLIC_KEY_SIZE = 32;
const SEED_SIZE = 32;
// Private key is seed concatenated with public key.
const PRIVATE_KEY_SIZE = 64;

/**
 * Generate a new random Ed25519 key pair for node identity.
 * Creates cryptographically secure keys that uniquely identify this node.
 * @complexity O(randomSecretKey + generateKeyPairFromSeed)
 */
export async function generateKeyPair(): Promise<KeyPair> {
  const seed = ed.utils.randomSecretKey();
  return generateKeyPairFromSeed(seed);
}

/**
 * Generate a deterministic key pair from a 32-byte seed.
 * Enables reproducible keys for testing - same seed always yields same keys.
 * @complexity O(ed.getPublicKeyAsync) - elliptic curve scalar multiplication
 */
export async function generateKeyPairFromSeed(seed: Uint8Array): Promise<KeyPair> {
  if (seed.length !== SEED_SIZE) {
    throw new Error(`Seed must be ${SEED_SIZE} bytes`);
  }

  const publicKey = await ed.getPublicKeyAsync(seed);

  const privateKey = new Uint8Array(PRIVATE_KEY_SIZE);
  privateKey.set(seed);
  privateKey.set(publicKey, SEED_SIZE);

  return { publicKey, privateKey };
}

/**
 * Format public key as human-readable string for storage and sharing.
 * Prefix identifies the algorithm, enabling future multi-algorithm support.
 * @complexity O(1) - fixed 32-byte input
 */
export function formatPublicKey(publicKey: Uint8Array): string {
  const base64 = Buffer.from(publicKey).toString('base64');
  return `${KEY_PREFIX}${base64}`;
}

/**
 * Parse a formatted public key string back to raw bytes.
 * Validates prefix and base64 encoding to catch malformed keys early.
 * @complexity O(1) - fixed-size key validation
 */
export function parsePublicKey(formatted: string): Uint8Array {
  if (!formatted.startsWith(KEY_PREFIX)) {
    throw new Error(`Invalid public key format: must start with "${KEY_PREFIX}"`);
  }

  const base64 = formatted.slice(KEY_PREFIX.length);
  let bytes: Uint8Array;

  try {
    bytes = new Uint8Array(Buffer.from(base64, 'base64'));
  } catch {
    throw new Error('Invalid public key: invalid base64 encoding');
  }

  // Check for invalid base64 (Buffer.from doesn't throw, just returns wrong length)
  const reEncoded = Buffer.from(bytes).toString('base64');

  if (reEncoded !== base64) {
    throw new Error('Invalid public key: invalid base64 encoding');
  }

  if (bytes.length !== PUBLIC_KEY_SIZE) {
    throw new Error(`Invalid public key: must be ${PUBLIC_KEY_SIZE} bytes`);
  }

  return bytes;
}
