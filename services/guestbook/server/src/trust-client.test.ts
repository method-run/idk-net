import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTrustClient } from './trust-client.js';

let originalFetch: typeof global.fetch;

beforeEach(() => {
  originalFetch = global.fetch;
});

afterEach(() => {
  global.fetch = originalFetch;
});

test('getPeerByPublicKey returns peer info when found', async () => {
  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ id: '123', nickname: 'test-peer', publicKey: 'ed25519:abc', status: 'trusted' }),
  });

  const client = createTrustClient('http://gateway:3000');
  const peer = await client.getPeerByPublicKey('ed25519:abc');

  expect(peer).toEqual({
    id: '123',
    nickname: 'test-peer',
    publicKey: 'ed25519:abc',
    status: 'trusted',
  });

  expect(global.fetch).toHaveBeenCalledWith(
    'http://gateway:3000/internal/peers/ed25519:abc',
    expect.any(Object)
  );
});

test('getPeerByPublicKey returns null when not found', async () => {
  global.fetch = vi.fn().mockResolvedValue({
    ok: false,
    status: 404,
  });

  const client = createTrustClient('http://gateway:3000');
  const peer = await client.getPeerByPublicKey('ed25519:unknown');

  expect(peer).toBeNull();
});

test('getPeerByPublicKey throws on network error', async () => {
  global.fetch = vi.fn().mockRejectedValue(new Error('Network error'));

  const client = createTrustClient('http://gateway:3000');

  await expect(client.getPeerByPublicKey('ed25519:abc')).rejects.toThrow('Network error');
});
