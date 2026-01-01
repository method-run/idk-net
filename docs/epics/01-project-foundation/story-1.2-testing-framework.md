# Story 1.2: Configure Testing Framework

**Epic:** 01 - Project Foundation
**Estimated Effort:** 1 day

---

## Description

Set up Vitest as the testing framework with proper TypeScript integration, coverage reporting, and test utilities.

---

## Approach: TDD

This is meta-TDD: we're setting up the tools to do TDD.
1. Install Vitest
2. Write a simple test that should pass
3. Verify it runs
4. Write a test that should fail, verify it fails
5. Add coverage, verify it reports

---

## Tasks

### Task 1.2.1: Install and Configure Vitest (0.5 days)

**Input:** TypeScript project from Story 1.1
**Output:** Working Vitest configuration

**Interface Requirements:**
```typescript
// vitest.config.ts
import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    globals: true,              // describe, it, expect without imports
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      exclude: ['node_modules', 'dist', '**/*.test.ts'],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
```

**Test (TDD):**
```typescript
// src/smoke.test.ts
describe('Vitest Setup', () => {
  it('should run tests', () => {
    expect(1 + 1).toBe(2);
  });

  it('should support async tests', async () => {
    const result = await Promise.resolve('async works');
    expect(result).toBe('async works');
  });
});
```

**Acceptance Criteria:**
- [ ] `npm test` runs Vitest
- [ ] Tests in `src/**/*.test.ts` are discovered
- [ ] TypeScript tests run without compilation step
- [ ] Path aliases work in tests

---

### Task 1.2.2: Add Coverage Reporting (0.25 days)

**Input:** Vitest config from 1.2.1
**Output:** Coverage reports generated on test run

**Interface Requirements:**
```bash
# Command
npm run test:coverage

# Output
# - Console summary
# - coverage/index.html (browsable report)
# - coverage/lcov.info (for CI integration)
```

**Test (TDD):**
```typescript
// src/utils/math.ts
export function add(a: number, b: number): number {
  return a + b;
}

export function subtract(a: number, b: number): number {
  return a - b;
}

// src/utils/math.test.ts
import { add } from './math';

describe('math utils', () => {
  it('adds numbers', () => {
    expect(add(2, 3)).toBe(5);
  });
  // Note: subtract is NOT tested - coverage should show this
});

// Verify: coverage report shows subtract as uncovered
```

**Acceptance Criteria:**
- [ ] `npm run test:coverage` generates reports
- [ ] HTML report viewable in browser
- [ ] Uncovered lines clearly marked
- [ ] Coverage thresholds can be configured (not enforced yet)

---

### Task 1.2.3: Create Test Utilities Module (0.25 days)

**Input:** Testing framework from 1.2.1
**Output:** Reusable test helpers

**Interface Requirements:**
```typescript
// src/test/helpers.ts
export interface TestContext {
  // Will grow as we add database, etc.
}

/**
 * Create isolated test context
 * Future: will include database transactions, mocks, etc.
 */
export function createTestContext(): TestContext {
  return {};
}

/**
 * Clean up test context
 */
export async function cleanupTestContext(ctx: TestContext): Promise<void> {
  // Future: rollback transactions, clear mocks
}
```

**Test (TDD):**
```typescript
// src/test/helpers.test.ts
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
```

**Acceptance Criteria:**
- [ ] Test helpers importable from `@/test/helpers`
- [ ] Context creation works
- [ ] Cleanup works (even if no-op for now)
- [ ] Pattern established for future test utilities

---

## Definition of Done

- [ ] All tasks completed
- [ ] `npm test` runs all tests
- [ ] `npm run test:coverage` shows coverage
- [ ] Tests can use `@/` path aliases
- [ ] Test utilities module exists
- [ ] At least one real test passes
