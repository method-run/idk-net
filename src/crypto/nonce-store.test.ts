import { describe, it, expect, afterEach } from 'vitest';
import { createNonceStore, type NonceStore } from './nonce-store';

describe('NonceStore', () => {
  let store: NonceStore;

  afterEach(() => {
    store?.stop();
  });

  it('returns true for new signatures', () => {
    store = createNonceStore();
    expect(store.check('sig-1')).toBe(true);
    expect(store.check('sig-2')).toBe(true);
  });

  it('returns false for repeated signatures', () => {
    store = createNonceStore();
    expect(store.check('sig-1')).toBe(true);
    expect(store.check('sig-1')).toBe(false);
    expect(store.check('sig-1')).toBe(false);
  });

  it('tracks size correctly', () => {
    store = createNonceStore();
    expect(store.size()).toBe(0);

    store.check('sig-1');
    expect(store.size()).toBe(1);

    store.check('sig-2');
    expect(store.size()).toBe(2);

    // Duplicate doesn't increase size
    store.check('sig-1');
    expect(store.size()).toBe(2);
  });

  it('cleans up expired entries', async () => {
    store = createNonceStore({
      windowMs: 50,
      cleanupIntervalMs: 25,
    });

    store.check('sig-1');
    expect(store.size()).toBe(1);

    // Wait for cleanup to run
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(store.size()).toBe(0);
  });

  it('allows same signature after expiry', async () => {
    store = createNonceStore({
      windowMs: 50,
      cleanupIntervalMs: 25,
    });

    expect(store.check('sig-1')).toBe(true);
    expect(store.check('sig-1')).toBe(false);

    // Wait for expiry and cleanup
    await new Promise((resolve) => setTimeout(resolve, 100));

    // Now it should be allowed again
    expect(store.check('sig-1')).toBe(true);
  });

  it('stops cleanup interval', () => {
    store = createNonceStore();
    store.stop();
    // No assertion needed - just verifying it doesn't throw
  });

  it('calls size warning when threshold exceeded', () => {
    let warningCalled = false;
    let reportedSize = 0;
    let reportedThreshold = 0;

    store = createNonceStore({
      sizeWarningThreshold: 3,
      onSizeWarning: (size, threshold) => {
        warningCalled = true;
        reportedSize = size;
        reportedThreshold = threshold;
      },
    });

    store.check('sig-1');
    store.check('sig-2');
    store.check('sig-3');
    expect(warningCalled).toBe(false);

    store.check('sig-4');
    expect(warningCalled).toBe(true);
    expect(reportedSize).toBe(4);
    expect(reportedThreshold).toBe(3);
  });

  it('only warns once per cleanup interval', () => {
    let warningCount = 0;

    store = createNonceStore({
      sizeWarningThreshold: 2,
      onSizeWarning: () => {
        warningCount++;
      },
    });

    store.check('sig-1');
    store.check('sig-2');
    store.check('sig-3');
    store.check('sig-4');
    store.check('sig-5');

    expect(warningCount).toBe(1);
  });
});
