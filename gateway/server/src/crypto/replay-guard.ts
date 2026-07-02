// Evict entries older than this (matches signature time window + buffer).
const EVICTION_INTERVAL_MS = 60_000;

/**
 * In-memory cache of seen request signatures to prevent replay attacks.
 * Signatures are keyed by `timestamp:signatureBase64` and auto-evicted
 * after the time window expires. Used by verifySignature.
 *
 * @complexity O(1) for has/add, O(n) for eviction sweep
 */
export function createReplayGuard(windowMs: number = 300_000) {
  const seen = new Map<string, number>();
  let lastEviction = Date.now();

  function evict() {
    const now = Date.now();

    if (now - lastEviction < EVICTION_INTERVAL_MS) return;

    lastEviction = now;
    const cutoff = now - windowMs;

    for (const [key, addedAt] of seen) {
      if (addedAt < cutoff) {
        seen.delete(key);
      }
    }
  }

  return {
    /**
     * Atomically claim a signature: if unseen, record it and return true (caller
     * may proceed); if already seen, return false (replay). Synchronous, so callers
     * can reserve BEFORE an async signature verify and avoid a check-then-record
     * TOCTOU where concurrent copies of one signature all pass a separate check.
     * Pair with remove() to roll back the claim if verification then fails.
     *
     * @complexity O(1)
     */
    reserve(signatureHeader: string): boolean {
      evict();

      if (seen.has(signatureHeader)) return false;

      seen.set(signatureHeader, Date.now());
      return true;
    },

    /**
     * Release a previously reserved signature (used when verification fails, so an
     * invalid signature doesn't linger in the cache).
     *
     * @complexity O(1)
     */
    remove(signatureHeader: string): void {
      seen.delete(signatureHeader);
    },

    /**
     * Check if a signature has been seen before.
     * Returns true if this is a replay (already seen).
     *
     * @complexity O(1)
     */
    isDuplicate(signatureHeader: string): boolean {
      evict();
      return seen.has(signatureHeader);
    },

    /**
     * Record a signature as seen.
     *
     * @complexity O(1)
     */
    record(signatureHeader: string): void {
      seen.set(signatureHeader, Date.now());
    },

    /** Test-only: current cache size. */
    get size() {
      return seen.size;
    },
  };
}

export type ReplayGuard = ReturnType<typeof createReplayGuard>;
