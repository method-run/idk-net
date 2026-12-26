import { describe, test, expect, vi } from 'vitest';
import { createCodeStore, createTrustCache } from './door-stores.js';

describe('the code store', () => {
  test('a code works once', () => {
    const codes = createCodeStore();
    const code = codes.issue({ deviceId: 'd1', host: 'a.example' });

    expect(codes.take(code)).toEqual({ deviceId: 'd1', host: 'a.example' });
    expect(codes.take(code)).toBeUndefined();
    expect(codes.take('made-up')).toBeUndefined();
  });

  test('a code runs out', () => {
    const codes = createCodeStore(-1);

    expect(codes.take(codes.issue({ deviceId: 'd1', host: 'a.example' }))).toBeUndefined();
  });
});

describe('the trust cache', () => {
  test('keeps an answer for its time, then asks again', async () => {
    const isActive = vi.fn(async () => true);
    const cached = createTrustCache(isActive, 1_000);

    await cached('d1');
    await cached('d1');
    expect(isActive).toHaveBeenCalledTimes(1);

    const fresh = createTrustCache(isActive, -1);
    await fresh('d1');
    await fresh('d1');
    expect(isActive).toHaveBeenCalledTimes(3);
  });
});
