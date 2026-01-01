import { describe, it, expect } from 'vitest';
import { createTestContext, cleanupTestContext } from './helpers';

describe('test helpers', () => {
  it('creates test context', () => {
    const ctx = createTestContext();
    expect(ctx).toBeDefined();
  });

  it('cleans up without error', async () => {
    const ctx = createTestContext();
    await expect(cleanupTestContext(ctx)).resolves.not.toThrow();
  });
});
