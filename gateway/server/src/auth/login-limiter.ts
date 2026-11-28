// Ten wrong passwords from one address inside the window is a guessing attack,
// not a typo. Raise it if owners with long passwords lock themselves out.
export const MAX_LOGIN_FAILURES = 10;

// Failures count against an address for this long, and a locked address waits
// this long from its first failure. Fifteen minutes slows a guesser to under
// one try a minute while an owner who mistyped is back in well before dinner.
export const LOGIN_WINDOW_MS = 15 * 60_000;

// Sweep idle addresses this often so the map does not keep one entry per
// address that ever typed a wrong password.
const EVICTION_INTERVAL_MS = 60_000;

export interface LoginLimiterOptions {
  maxFailures?: number;
  windowMs?: number;
  /** Clock, in milliseconds. Tests inject one to move time. */
  now?: () => number;
}

interface FailureRecord {
  failures: number;
  firstFailureAt: number;
}

/**
 * Count failed logins per client address and say how long a client must wait.
 * Slows a password-guessing attack on the admin door to a crawl without a
 * database table. Used by the login route; one limiter per admin app.
 *
 * @complexity O(1) for each call, O(n) for the eviction sweep
 */
export function createLoginLimiter(options: LoginLimiterOptions = {}) {
  const maxFailures = options.maxFailures ?? MAX_LOGIN_FAILURES;
  const windowMs = options.windowMs ?? LOGIN_WINDOW_MS;
  const now = options.now ?? Date.now;
  const records = new Map<string, FailureRecord>();
  let lastEviction = now();

  function isExpired(record: FailureRecord, at: number): boolean {
    return at - record.firstFailureAt >= windowMs;
  }

  function evict() {
    const at = now();

    if (at - lastEviction < EVICTION_INTERVAL_MS) return;

    lastEviction = at;

    for (const [key, record] of records) {
      if (isExpired(record, at)) {
        records.delete(key);
      }
    }
  }

  function liveRecord(key: string): FailureRecord | undefined {
    const record = records.get(key);

    if (record && isExpired(record, now())) {
      records.delete(key);
      return undefined;
    }

    return record;
  }

  return {
    /**
     * Milliseconds the client must wait before the next try, or 0 when it may try now.
     *
     * @complexity O(1)
     */
    retryAfterMs(key: string): number {
      evict();
      const record = liveRecord(key);

      if (!record || record.failures < maxFailures) return 0;

      return Math.max(0, record.firstFailureAt + windowMs - now());
    },

    /**
     * Count one failed login for the client.
     *
     * @complexity O(1)
     */
    recordFailure(key: string): void {
      const record = liveRecord(key);

      if (record) {
        record.failures += 1;
        return;
      }

      records.set(key, { failures: 1, firstFailureAt: now() });
    },

    /**
     * Forget the client's failures, after a login that worked.
     *
     * @complexity O(1)
     */
    clear(key: string): void {
      records.delete(key);
    },

    /** Test-only: how many addresses the limiter remembers. */
    get size() {
      return records.size;
    },
  };
}

export type LoginLimiter = ReturnType<typeof createLoginLimiter>;
