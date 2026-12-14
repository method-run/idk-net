// @vitest-environment happy-dom
import { test, expect, vi, beforeEach } from 'vitest';

vi.mock('./device-rpc.ts', () => ({ deviceFetch: vi.fn() }));

import { checkInCa } from './ca-check-in.ts';
import { deviceFetch } from './device-rpc.ts';

const key = {} as CryptoKeyPair;

beforeEach(() => {
  vi.mocked(deviceFetch).mockReset();
});

test('the app sends the signed CA test to its own address, the admin door', async () => {
  vi.mocked(deviceFetch).mockResolvedValue({ ok: true } as Response);

  expect(await checkInCa(key, 'https://192.168.1.20:8444')).toBe(true);
  expect(deviceFetch).toHaveBeenCalledWith('https://192.168.1.20:8444', key, 'POST', '/device-rpc/ca-check', null);
});

test('at a Duck DNS address the app sends the test too, so the node learns it uses Let’s Encrypt', async () => {
  vi.mocked(deviceFetch).mockResolvedValue({ ok: true } as Response);

  await checkInCa(key, 'https://a.duckdns.org:8444');

  expect(deviceFetch).toHaveBeenCalledWith('https://a.duckdns.org:8444', key, 'POST', '/device-rpc/ca-check', null);
});

test('when the request can not get through, as on the road or without the CA, the test fails quietly', async () => {
  vi.mocked(deviceFetch).mockRejectedValue(new TypeError('Failed to fetch'));

  expect(await checkInCa(key, 'https://192.168.1.20:8444')).toBe(false);
});
