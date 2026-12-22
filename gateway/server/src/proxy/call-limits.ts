// Limits on calls between your apps and your friends, in both directions. The egress
// door counts the calls your apps send out: they keep a broken or hacked app from flooding
// a friend. The inbound router counts the calls each friend sends in: they keep a broken
// or hacked friend from flooding your apps. Both keep the gateway's memory in check: the
// relay holds up to 10 MB of each answer and 1 MB of each body in memory, so about 11 MB
// for each call that runs.

import type { ServerResponse } from 'node:http';
import { finished } from 'node:stream';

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

// Calls that may run at once through the whole egress door, to all friends together. At
// about 11 MB for each call, this caps the door's memory at about 180 MB, however many
// friends you have.
export const DOOR_CALLS_AT_ONCE = 16;

// The inbound limits are twice the egress limits, so a friend's normal traffic rarely
// meets them. They can not promise more: the total counts the calls of all friends, the
// inbound minute counts each friend but the egress minute counts each app, the guestbook's
// calls do not go through the egress door, the two minutes do not start at the same time,
// and a place is free only when the answer is sent. So a burst can still get 503 or 429,
// and GoToSocial tries again later.

// Calls one friend may send to your apps in a minute.
export const FRIEND_CALLS_IN_PER_MINUTE = 1200;

// Calls from one friend that may run at once.
export const FRIEND_CALLS_IN_AT_ONCE = 8;

// Calls from all friends that may run at once. At about 11 MB for each call, this caps
// the inbound router's memory at about 350 MB. Bodies that the router reads before it
// checks the signatures do not hold a place, so this cap does not cover them: the request
// timeout and the 1 MB body limit do.
export const INBOUND_CALLS_AT_ONCE = 32;

// The seconds a caller waits after a 503 for too many calls at once. A call takes a second or two.
export const BUSY_RETRY_AFTER_S = 1;

const MINUTE_MS = 60_000;

export interface CallLimitsOptions {
  /** Calls one caller may make in a minute. */
  callsPerMinute: number;
  /** Calls with one friend that may run at once. */
  friendCallsAtOnce: number;
  /** Calls with all friends that may run at once. */
  totalCallsAtOnce: number;
  /** Clock, in milliseconds. Default: a clock that never steps back. Tests inject one to move time. */
  now?: () => number;
}

export interface CallLimits {
  /**
   * Start a call with a friend, named by `key`. A function that ends it, or null when too
   * many run at once.
   */
  tryStartCall(key: string): (() => void) | null;
  /**
   * Count a call from a caller, named by `key`: an app going out, or a friend coming in.
   * 0 when it may go; otherwise the milliseconds until the caller may call again.
   */
  waitBeforeCall(key: string): number;
}

/**
 * Count the calls that run at once, for each friend and in all, and each caller's calls
 * in a minute. Used by the egress door and the inbound router before they relay a call.
 * The maps hold one entry for each registered app and each trusted friend, so they stay
 * small and need no sweep.
 *
 * @complexity O(1) per call
 */
export function createCallLimits(options: CallLimitsOptions): CallLimits {
  const { callsPerMinute, friendCallsAtOnce, totalCallsAtOnce } = options;
  const now = options.now ?? (() => performance.now());
  const minutes = new Map<string, { start: number; calls: number }>();
  const running = new Map<string, number>();
  let runningInAll = 0;

  return {
    tryStartCall(key) {
      const count = running.get(key) ?? 0;

      if (count >= friendCallsAtOnce || runningInAll >= totalCallsAtOnce) return null;

      running.set(key, count + 1);
      runningInAll += 1;
      let ended = false;

      return () => {
        if (ended) return;

        ended = true;
        runningInAll -= 1;
        const left = (running.get(key) ?? 1) - 1;

        if (left > 0) running.set(key, left);
        else running.delete(key);
      };
    },

    waitBeforeCall(key) {
      const at = now();
      const minute = minutes.get(key);

      // A clock that stepped back also starts a new minute, so the wait never grows past a minute.
      if (!minute || at - minute.start >= MINUTE_MS || at < minute.start) {
        minutes.set(key, { start: at, calls: 1 });
        return 0;
      }

      if (minute.calls >= callsPerMinute) return minute.start + MINUTE_MS - at;

      minute.calls += 1;
      return 0;
    },
  };
}

/**
 * The limits on the calls your apps send to friends through the egress door: per app in a
 * minute, per friend at once, and in all at once. The entry point builds one set for the door.
 *
 * @complexity O(1)
 */
export function egressCallLimits(): CallLimits {
  return createCallLimits({
    callsPerMinute: APP_CALLS_PER_MINUTE,
    friendCallsAtOnce: FRIEND_CALLS_AT_ONCE,
    totalCallsAtOnce: DOOR_CALLS_AT_ONCE,
  });
}

/**
 * The limits on the calls friends send to your apps through the inbound router: per friend
 * in a minute, per friend at once, and in all at once. The entry point builds one set and
 * gives it to both friends' doors (HTTP and HTTPS), so a friend can not double its share.
 *
 * @complexity O(1)
 */
export function inboundCallLimits(): CallLimits {
  return createCallLimits({
    callsPerMinute: FRIEND_CALLS_IN_PER_MINUTE,
    friendCallsAtOnce: FRIEND_CALLS_IN_AT_ONCE,
    totalCallsAtOnce: INBOUND_CALLS_AT_ONCE,
  });
}

/**
 * Call `release` once when the answer is sent or the caller hangs up. It works also when
 * the caller hung up already, while the gateway read the body or checked the signatures:
 * a `close` listener added then never runs, and the place would stay taken until a restart.
 * Used by the egress door and the inbound router after they take a place.
 *
 * @complexity O(1)
 */
export function releaseWhenDone(res: ServerResponse, release: () => void): void {
  // finished() calls back also for a response that has already closed (checked on Node 24).
  finished(res, () => release());
}
