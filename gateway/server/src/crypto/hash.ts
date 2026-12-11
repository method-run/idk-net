// gateway/server/src/crypto/hash.ts
import { createHash } from 'crypto';

// Consider alternatives if vulnerabilities are discovered or compliance requires.
const HASH_ALGORITHM = 'sha256';

/**
 * Hash a request body for inclusion in request signatures.
 * Including the body hash protects against man-in-the-middle tampering.
 * Used when signing all inter-node API requests.
 *
 * @complexity O(n) where n is body length
 */
export function hashBody(
  /** Falls back to empty string if null. */
  body: string | null,
): string {
  const content = body ?? '';
  return createHash(HASH_ALGORITHM).update(content, 'utf8').digest('hex');
}
