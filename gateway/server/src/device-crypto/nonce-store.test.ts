import { describe, it, expect } from 'vitest';
import { createNonceStore, NONCE_TTL_MS } from './nonce-store.js';

describe('createNonceStore', () => {
  it('accepts a nonce once, and refuses it while it is kept', () => {
    const store = createNonceStore();

    expect(store.remember('a', 1000)).toBe(true);
    expect(store.remember('a', 1000 + NONCE_TTL_MS - 1)).toBe(false);
    expect(store.remember('b', 1000)).toBe(true);
  });

  it('keeps a nonce for the fresh window plus the future skew', () => {
    expect(NONCE_TTL_MS).toBe(5 * 60 * 1000 + 30_000);
  });

  it('forgets expired nonces, so memory stays bounded', () => {
    const store = createNonceStore(100);

    store.remember('a', 0);
    store.remember('b', 50);
    expect(store.size()).toBe(2);

    // The sweep at 150 drops 'a' and 'b', which ran out at 100 and 150.
    store.remember('c', 150);
    expect(store.size()).toBe(1);
    expect(store.remember('a', 150)).toBe(true);
  });
});
