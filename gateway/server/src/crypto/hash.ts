// gateway/server/src/crypto/hash.ts
import { createHash } from 'crypto';

// Consider alternatives if vulnerabilities are discovered or compliance requires.
const HASH_ALGORITHM = 'sha256';

/**
 * Hash a request body for inclusion in request signatures.
 * Including the body hash protects against man-in-the-middle tampering.
 * Used when signing all inter-node API requests. A string hashes as its UTF-8
 * bytes, so a string and its bytes give the same hash. Warning: a body that is not valid
 * UTF-8, decoded to text and hashed again, gives a different hash. Hash the bytes.
 *
 * @complexity O(n) where n is body length
 */
export function hashBody(
  /** Falls back to empty string if null. Bytes hash as they are, with no decoding. */
  body: string | Buffer | null,
): string {
  const hash = createHash(HASH_ALGORITHM);

  if (Buffer.isBuffer(body)) return hash.update(body).digest('hex');

  return hash.update(body ?? '', 'utf8').digest('hex');
}
