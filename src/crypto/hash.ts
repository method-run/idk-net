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
  body: string | null
): string {
  const content = body ?? '';
  return createHash(HASH_ALGORITHM).update(content, 'utf8').digest('hex');
}

/**
 * Serialize an object to canonical JSON for consistent hashing.
 * Sorts keys alphabetically so the same object always produces the same hash
 * regardless of property insertion order.
 *
 * @example canonicalJson({b: 1, a: 2}) // '{"a":2,"b":1}'
 * @complexity O(n log n) where n is total number of keys (due to sorting)
 */
export function canonicalJson(obj: unknown): string {
  return JSON.stringify(obj, sortedReplacer);
}

/**
 * JSON.stringify replacer that sorts object keys alphabetically.
 *
 * @complexity O(k log k) where k is number of keys in current object
 */
function sortedReplacer(_key: string, value: unknown): unknown {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const sorted: Record<string, unknown> = {};

    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[k] = (value as Record<string, unknown>)[k];
    }

    return sorted;
  }

  return value;
}
