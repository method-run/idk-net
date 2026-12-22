import { createHash } from 'node:crypto';

// The gateway formats a node's public key as this prefix and the base64 of 32 key bytes.
const KEY_PREFIX = 'ed25519:';
const PUBLIC_KEY_SIZE = 32;

// A hash domain is the first 8 hex characters of the SHA-256 of the key bytes.
// This must match computeHashDomain in gateway/server/src/crypto/hash-domain.ts.
const HASH_DOMAIN_LENGTH = 8;

/**
 * Find a friend's hash domain from the public key in the gateway's verified header, or null for a bad key.
 * A received message goes into the conversation that the hash domain names, the same name the owner sends to.
 * Used by the receive route.
 *
 * @complexity O(1)
 */
export function hashDomainOf(formattedPublicKey: string): string | null {
  if (!formattedPublicKey.startsWith(KEY_PREFIX)) return null;

  const base64 = formattedPublicKey.slice(KEY_PREFIX.length);
  const bytes = Buffer.from(base64, 'base64');

  if (bytes.length !== PUBLIC_KEY_SIZE || bytes.toString('base64') !== base64) return null;

  return createHash('sha256').update(bytes).digest('hex').slice(0, HASH_DOMAIN_LENGTH);
}
