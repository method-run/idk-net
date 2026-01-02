/**
 * Test utilities and helpers.
 * Will grow as we add database, mocks, etc.
 */

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface TestContext {
  // Will grow as we add database, etc.
}

/**
 * Create isolated test context.
 * Future: will include database transactions, mocks, etc.
 *
 * @complexity O(1)
 */
export function createTestContext(): TestContext {
  return {};
}

/**
 * Clean up test context.
 * Future: rollback transactions, clear mocks.
 *
 * @complexity O(1)
 */
export async function cleanupTestContext(_ctx: TestContext): Promise<void> {
  // No-op for now
}
