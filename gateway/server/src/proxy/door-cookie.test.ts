import { describe, test, expect } from 'vitest';
import { cookieValue, doorCookieKey, doorSetCookie, readDoorCookie, signDoorCookie } from './door-cookie.js';

const HOST = 'hello.alice.duckdns.org';

describe('the door cookie', () => {
  test('readDoorCookie checks the signature, the name, and the end time', () => {
    const key = doorCookieKey('test-secret-minimum-32-characters-long!!');
    const now = Date.now();
    const value = signDoorCookie(key, { deviceId: 'd1', host: HOST, expiresAt: now + 1000 });

    expect(readDoorCookie(key, value, HOST, now)).toBe('d1');
    expect(readDoorCookie(key, value, 'two.alice.duckdns.org', now)).toBeNull();
    expect(readDoorCookie(key, value, HOST, now + 2000)).toBeNull();
    expect(readDoorCookie(key, `${value}x`, HOST, now)).toBeNull();
    expect(readDoorCookie(doorCookieKey('another-secret-of-at-least-32-chars!!'), value, HOST, now)).toBeNull();
    expect(readDoorCookie(key, 'nonsense', HOST, now)).toBeNull();
    expect(readDoorCookie(key, undefined, HOST, now)).toBeNull();
  });

  test('cookieValue finds one cookie', () => {
    expect(cookieValue('a=1; b=2', 'b')).toBe('2');
    expect(cookieValue('a=1', 'b')).toBeUndefined();
  });

  test('the cookie is host-only, Secure, HttpOnly, and SameSite=Lax', () => {
    expect(doorSetCookie('v')).toMatch(/^__Host-idk_app_door=v; Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Lax$/);
  });
});
