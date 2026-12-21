// Limits on the calls your apps send to friends through the egress door. They keep a
// broken or hacked app from flooding a friend, and keep the door's memory in check: the
// relay holds up to 10 MB of each answer in memory.

// Calls one app may send in a minute, to all friends together. A post to a few friends is
// a few calls, so this leaves room for bursts, and still stops a runaway app quickly. The
// minute starts at the app's first call, so two full minutes back to back can send twice
// this in a short time. Raise it if an app with many friends gets 429 answers in the log.
export const APP_CALLS_PER_MINUTE = 600;

// Calls to one friend that may run at once, from all apps behind the door together. This
// keeps the door from flooding one friend. GoToSocial's own limit for each name
// (GTS_HTTP_CLIENT_MAX_CONNS_PER_HOST in services/gotosocial/docker-compose.yml) must not
// be higher, so the app waits in its own queue and never gets the 503.
export const FRIEND_CALLS_AT_ONCE = 4;

// Calls that may run at once through the whole door, to all friends together. With the
// 10 MB cap on an answer and 1 MB on a body, this caps the door's memory at about 180 MB,
// however many friends you have.
export const DOOR_CALLS_AT_ONCE = 16;

const MINUTE_MS = 60_000;

export interface EgressLimitsOptions {
  callsPerMinute?: number;
  friendCallsAtOnce?: number;
  doorCallsAtOnce?: number;
  /** Clock, in milliseconds. Default: a clock that never steps back. Tests inject one to move time. */
  now?: () => number;
}

export interface EgressLimits {
  /** Start a call to a friend. A function that ends it, or null when too many run at once. */
  tryStartCall(friend: string): (() => void) | null;
  /**
   * Count a call from an app. 0 when it may go; otherwise the milliseconds until the app
   * may call again.
   */
  waitBeforeCall(app: string): number;
}

/**
 * Count the calls that run at once, for each friend and for the whole door, and each
 * app's calls in a minute. Used by the egress door before it relays a call. The maps hold
 * one entry for each registered app and each trusted friend with a call in progress, so
 * they stay small and need no sweep.
 *
 * @complexity O(1) per call
 */
export function createEgressLimits(options: EgressLimitsOptions = {}): EgressLimits {
  const callsPerMinute = options.callsPerMinute ?? APP_CALLS_PER_MINUTE;
  const friendCallsAtOnce = options.friendCallsAtOnce ?? FRIEND_CALLS_AT_ONCE;
  const doorCallsAtOnce = options.doorCallsAtOnce ?? DOOR_CALLS_AT_ONCE;
  const now = options.now ?? (() => performance.now());
  const minutes = new Map<string, { start: number; calls: number }>();
  const running = new Map<string, number>();
  let runningInDoor = 0;

  return {
    tryStartCall(friend) {
      const count = running.get(friend) ?? 0;

      if (count >= friendCallsAtOnce || runningInDoor >= doorCallsAtOnce) return null;

      running.set(friend, count + 1);
      runningInDoor += 1;
      let ended = false;

      return () => {
        if (ended) return;

        ended = true;
        runningInDoor -= 1;
        const left = (running.get(friend) ?? 1) - 1;

        if (left > 0) running.set(friend, left);
        else running.delete(friend);
      };
    },

    waitBeforeCall(app) {
      const at = now();
      const minute = minutes.get(app);

      // A clock that stepped back also starts a new minute, so the wait never grows past a minute.
      if (!minute || at - minute.start >= MINUTE_MS || at < minute.start) {
        minutes.set(app, { start: at, calls: 1 });
        return 0;
      }

      if (minute.calls >= callsPerMinute) return minute.start + MINUTE_MS - at;

      minute.calls += 1;
      return 0;
    },
  };
}
