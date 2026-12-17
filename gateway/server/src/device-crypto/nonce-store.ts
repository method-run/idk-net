// Remembers the random id (nonce) of each signed device request, so the node can
// refuse a second use of the same request inside its five-minute window.
//
// It keys on the nonce, not on the signature: anyone can turn a P-256 ECDSA
// signature into a second valid signature for the same request, so a list of
// seen signatures would not stop a replay.
//
// The store is in memory. A node restart forgets it, so a request captured just
// before a restart could be sent again within its window. That gap is accepted:
// capturing a request already needs a broken TLS connection or the phone itself.

import { FRESH_WINDOW_MS, FUTURE_SKEW_MS } from './verify.js';

// A request with a time up to 30 s in the future stays fresh for 5 min after that time,
// so a nonce must be kept for the window plus the skew.
export const NONCE_TTL_MS = FRESH_WINDOW_MS + FUTURE_SKEW_MS;

export interface NonceStore {
  /** Record a nonce. Returns false when the store already holds it (a replay). */
  remember(key: string, now?: number): boolean;
  /** How many nonces the store holds. For tests. */
  size(): number;
}

/**
 * Make an in-memory nonce store. It drops expired nonces at most once per TTL,
 * so memory stays bounded by the requests of one window.
 * Used by the device RPC routes, after a request's signature checks out.
 *
 * @complexity O(1) amortized per remember
 */
export function createNonceStore(ttlMs: number = NONCE_TTL_MS): NonceStore {
  const seen = new Map<string, number>();
  let nextSweep = 0;

  return {
    remember(key, now = Date.now()) {
      if (now >= nextSweep) {
        for (const [k, expiresAt] of seen) if (expiresAt <= now) seen.delete(k);
        nextSweep = now + ttlMs;
      }

      const expiresAt = seen.get(key);

      if (expiresAt !== undefined && expiresAt > now) return false;

      seen.set(key, now + ttlMs);
      return true;
    },
    size: () => seen.size,
  };
}
