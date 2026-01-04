/**
 * In-memory store for request signature nonces.
 * Prevents replay attacks by tracking seen signatures within the time window.
 * Used by the gateway to reject duplicate signed requests.
 *
 * @complexity O(1) for check, O(n) for cleanup where n is stored entries
 */

// 5 minutes - matches signature validity window.
const DEFAULT_WINDOW_MS = 300_000;

// Cleanup runs every minute to remove expired entries.
const CLEANUP_INTERVAL_MS = 60_000;

// ~100 req/sec for 5 minutes. Log warning if exceeded.
const DEFAULT_SIZE_WARNING_THRESHOLD = 30_000;

export interface NonceStore {
  /**
   * Check if a signature has been seen before.
   * If new, records it and returns true.
   * If seen before, returns false (replay detected).
   */
  check(signatureHash: string): boolean;

  /** Stop the cleanup interval (for graceful shutdown). */
  stop(): void;

  /** Number of stored nonces (for testing/monitoring). */
  size(): number;
}

export interface NonceStoreOptions {
  /** Time window in milliseconds. Defaults to 5 minutes. */
  windowMs?: number;
  /** Cleanup interval in milliseconds. Defaults to 1 minute. */
  cleanupIntervalMs?: number;
  /** Size threshold for warning log. Defaults to 30,000. */
  sizeWarningThreshold?: number;
  /** Logger for warnings. Defaults to console.error. */
  onSizeWarning?: (size: number, threshold: number) => void;
}

/**
 * Create an in-memory nonce store.
 * Automatically cleans up expired entries on an interval.
 *
 * @complexity O(1) for check operations
 */
export function createNonceStore(options: NonceStoreOptions = {}): NonceStore {
  const {
    windowMs = DEFAULT_WINDOW_MS,
    cleanupIntervalMs = CLEANUP_INTERVAL_MS,
    sizeWarningThreshold = DEFAULT_SIZE_WARNING_THRESHOLD,
    onSizeWarning = defaultSizeWarning,
  } = options;

  const seen = new Map<string, number>();
  let hasWarnedThisInterval = false;

  const cleanup = () => {
    const cutoff = Date.now() - windowMs;

    for (const [hash, timestamp] of seen) {
      if (timestamp < cutoff) {
        seen.delete(hash);
      }
    }

    hasWarnedThisInterval = false;
  };

  const intervalId = setInterval(cleanup, cleanupIntervalMs);

  // Don't let the interval keep the process alive.
  if (intervalId.unref) {
    intervalId.unref();
  }

  return {
    check(signatureHash: string): boolean {
      if (seen.has(signatureHash)) {
        return false;
      }

      seen.set(signatureHash, Date.now());

      if (!hasWarnedThisInterval && seen.size > sizeWarningThreshold) {
        hasWarnedThisInterval = true;
        onSizeWarning(seen.size, sizeWarningThreshold);
      }

      return true;
    },

    stop(): void {
      clearInterval(intervalId);
    },

    size(): number {
      return seen.size;
    },
  };
}

function defaultSizeWarning(size: number, threshold: number): void {
  console.error(
    `[nonce-store] WARNING: Size ${size} exceeds threshold ${threshold}. ` +
      `Possible attack or misconfiguration.`
  );
}
