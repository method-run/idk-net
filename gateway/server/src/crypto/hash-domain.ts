import { createHash } from 'crypto';
import { parsePublicKey } from './keys.js';

// Truncated SHA-256 provides ~4 billion values — negligible collision risk for personal networks.
const HASH_DOMAIN_LENGTH = 8;

/**
 * Compute the 8-char hex hash domain from a formatted public key string.
 * This is the node's canonical .idknet identifier, globally unique and stable.
 * Used when generating identity and storing peer hash domains.
 *
 * @complexity O(1)
 */
export function computeHashDomain(formattedPublicKey: string): string {
  const publicKeyBytes = parsePublicKey(formattedPublicKey);
  return createHash('sha256').update(publicKeyBytes).digest('hex').slice(0, HASH_DOMAIN_LENGTH);
}
