// @vitest-environment happy-dom
import { test, expect, vi, beforeEach } from 'vitest';

vi.mock('./device-rpc.ts', () => ({ deviceFetch: vi.fn() }));

import { checkInCa } from './ca-check-in.ts';
import { deviceFetch } from './device-rpc.ts';

const key = {} as CryptoKeyPair;
const AT_HOME = { origin: 'https://192.168.1.20:8444', hostname: '192.168.1.20' };

beforeEach(() => {
  vi.mocked(deviceFetch).mockReset();
});

test('the app sends the signed CA test to its own address, the admin door', async () => {
  vi.mocked(deviceFetch).mockResolvedValue({ ok: true } as Response);

  expect(await checkInCa(key, AT_HOME)).toBe(true);
  expect(deviceFetch).toHaveBeenCalledWith(AT_HOME.origin, key, 'POST', '/device-rpc/ca-check', null);
});

test('when the request can not get through, as on the road or without the CA, the test fails quietly', async () => {
  vi.mocked(deviceFetch).mockRejectedValue(new TypeError('Failed to fetch'));

  expect(await checkInCa(key, AT_HOME)).toBe(false);
});

test('on a Duck DNS address, Let’s Encrypt makes the page trusted, so the app skips the test', async () => {
  expect(await checkInCa(key, { origin: 'https://a.duckdns.org:8444', hostname: 'a.duckdns.org' })).toBe(false);
  expect(deviceFetch).not.toHaveBeenCalled();
});
