// Small in-memory stores for the public apps door: the one-time codes, and a short cache of
// "is this device still trusted?".
import { randomBytes } from 'node:crypto';

// A code works once, within a minute: long enough for the redirect, too short to be useful
// if it leaks.
export const CODE_TTL_MS = 60_000;
const CODE_BYTES = 32;

/** What a one-time code stands for: one device, on one app name. */
export interface DoorCode {
  deviceId: string;
  host: string;
}

export interface CodeStore {
  /** Make a code for this device and this app name. */
  issue(code: DoorCode): string;
  /** Use up a code: what it stands for, or undefined when it is unknown, used, or ran out. */
  take(code: string): DoorCode | undefined;
}

/**
 * Make the store of one-time codes. It lives in memory, so it assumes one gateway process:
 * the door that gives a code is the door that takes it. A restart forgets the codes, which
 * last a minute anyway.
 *
 * @complexity O(n) per issue, where n is the number of codes that wait; O(1) per take
 */
export function createCodeStore(ttlMs: number = CODE_TTL_MS): CodeStore {
  const codes = new Map<string, DoorCode & { expiresAt: number }>();

  return {
    issue(entry) {
      const now = Date.now();

      for (const [value, waiting] of codes) {
        if (waiting.expiresAt <= now) codes.delete(value);
      }

      const code = randomBytes(CODE_BYTES).toString('base64url');
      codes.set(code, { ...entry, expiresAt: now + ttlMs });
      return code;
    },

    take(code) {
      const entry = codes.get(code);
      codes.delete(code);

      if (!entry || entry.expiresAt <= Date.now()) return undefined;

      return { deviceId: entry.deviceId, host: entry.host };
    },
  };
}

// How long the door trusts its last answer to "is this device still trusted?". A revoke
// ends the device's cookies within this time.
export const TRUST_CACHE_MS = 5_000;

/**
 * Make a check of "is this device still trusted?" that keeps each answer for a few seconds,
 * so a busy app page does not read the table for each request, and a revoke still ends
 * access quickly.
 *
 * @complexity O(n) on a miss, where n is the number of cached devices; O(1) on a hit
 */
export function createTrustCache(
  isActive: (deviceId: string) => Promise<boolean>,
  ttlMs: number = TRUST_CACHE_MS,
): (deviceId: string) => Promise<boolean> {
  const answers = new Map<string, { active: boolean; until: number }>();

  return async (deviceId) => {
    const now = Date.now();
    const cached = answers.get(deviceId);

    if (cached && cached.until > now) return cached.active;

    for (const [id, entry] of answers) {
      if (entry.until <= now) answers.delete(id);
    }

    const active = await isActive(deviceId);
    answers.set(deviceId, { active, until: now + ttlMs });
    return active;
  };
}
