// The public apps door's cookie: it names one device on one app name, until an end time,
// and the node signs it. The key comes from the node's secret with a label of its own, so the
// cookie never works as a session on the other doors, and a session never works here.
import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The door's cookie for one app name. `__Host-` makes the browser keep it on that one name,
 * with Secure and Path=/, so no other app name can set it or read it.
 */
export const APP_DOOR_COOKIE = '__Host-idk_app_door';

// How long a device stays let in on one app name before it must pass the check again.
export const COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

const COOKIE_KEY_LABEL = 'idk-public-apps-door-cookie';
// Consider alternatives if vulnerabilities are discovered or compliance requires.
const COOKIE_MAC_ALGORITHM = 'sha256';

/** What a door cookie says. */
export interface DoorCookieClaims {
  deviceId: string;
  host: string;
  expiresAt: number;
}

/**
 * The key that signs the door's cookies: from the node's secret, with a label of its own.
 *
 * @complexity O(1)
 */
export function doorCookieKey(secret: string): Buffer {
  return createHmac(COOKIE_MAC_ALGORITHM, secret).update(COOKIE_KEY_LABEL).digest();
}

/**
 * Make the cookie value for one device on one app name, signed with the key.
 * Used by the door when it swaps a code for a cookie.
 *
 * @complexity O(1)
 */
export function signDoorCookie(key: Buffer, claims: DoorCookieClaims): string {
  const json = JSON.stringify({ d: claims.deviceId, h: claims.host, e: claims.expiresAt });
  const payload = Buffer.from(json).toString('base64url');
  const mac = createHmac(COOKIE_MAC_ALGORITHM, key).update(payload).digest('base64url');

  return `${payload}.${mac}`;
}

/**
 * The device a cookie value names, if the signature checks out, the cookie is for this app
 * name, and it has not run out. Otherwise null. Used by the door on each request.
 *
 * @complexity O(n) where n is the length of the value
 */
export function readDoorCookie(key: Buffer, value: string | undefined, host: string, now: number): string | null {
  if (!value) return null;

  const [payload, mac, extra] = value.split('.');

  if (!payload || !mac || extra !== undefined) return null;

  const expected = createHmac(COOKIE_MAC_ALGORITHM, key).update(payload).digest();
  const given = Buffer.from(mac, 'base64url');

  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as {
      d?: unknown;
      h?: unknown;
      e?: unknown;
    };

    if (typeof claims.d !== 'string' || claims.h !== host || typeof claims.e !== 'number' || claims.e <= now) {
      return null;
    }

    return claims.d;
  } catch {
    return null;
  }
}

/**
 * One cookie's value from a Cookie header, or undefined.
 *
 * @complexity O(c) where c is the number of cookies
 */
export function cookieValue(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;

  for (const part of header.split(';')) {
    const trimmed = part.trim();

    if (trimmed.startsWith(`${name}=`)) return trimmed.slice(name.length + 1);
  }

  return undefined;
}

/**
 * The Set-Cookie header for a door cookie: host-only, Secure, HttpOnly, SameSite=Lax.
 *
 * @complexity O(1)
 */
export function doorSetCookie(value: string): string {
  return `${APP_DOOR_COOKIE}=${value}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; Secure; HttpOnly; SameSite=Lax`;
}
