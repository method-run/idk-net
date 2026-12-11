# idk-net

## Doc Comments (JSDoc/TSDoc)

Keep doc comments concise. Answer these questions in 1-3 lines total:

1. What does this function do?
2. Why does it exist? (What problem does it solve?)
3. What is it used for? (Context: which layer, what calls it?)

```typescript
/**
 * Hash a request body for inclusion in request signatures.
 * Including the body hash protects against man-in-the-middle tampering.
 * Used when signing all inter-node API requests.
 *
 * @complexity O(n) where n is body length
 */
```

### JSDoc Tag Preferences

| Tag | Guidance |
| --- | --- |
| `@param` | Avoid - TypeScript tooling handles this. For non-obvious param details (fallbacks, edge cases), use inline doc comments on the parameter itself. |
| `@returns` | Avoid - TypeScript tooling handles this. |
| `@example` | Only for non-trivial operations where output is human-readable. Skip for simple functions. |
| `@complexity` | Include for all functions. |

### Inline Param Docs

When a parameter has non-obvious behavior, document it inline:

```typescript
export function hashBody(
  /** Falls back to empty string if null. */
  body: string | null
): string {
```

### Doc Comments vs Regular Comments

**Doc comments (`/** */`)** are for consumers - they appear in IDE tooltips at usage sites and in generated API documentation. Use them for public APIs, exported functions, and anything where the comment helps a caller make decisions (like `@complexity` helping avoid expensive calls in tight loops).

**Regular comments (`//`)** are for maintainers reading the source. Use them for implementation notes, "why we might change this" guidance, and internal context.

### Implementation Choices

Extract implementation choices (algorithms, magic numbers) to named constants. Use regular comments for maintainer guidance:

```typescript
// Consider alternatives if vulnerabilities are discovered or compliance requires.
const HASH_ALGORITHM = 'sha256';
```

## Test-Related Exports

Two categories of test-related code require different patterns:

### Test Helpers

Functions that exist **solely to facilitate testing** (e.g., `createTestIdentity`, `resetDatabaseState`). These go in `test-helpers.ts` files within the module folder. Tests import directly from the helper file:

```typescript
// src/crypto/test-helpers.ts
export async function createTestIdentity(): Promise<TestIdentity> { ... }

// src/crypto/verification.test.ts
import { createTestIdentity } from './test-helpers';
```

### Implementation Details Exposed for Testing

Functions that are **part of the implementation but could be private** - exposed only because they're complex enough to merit unit tests. These use the `_test` object pattern:

1. Prefix with underscore: `_checkAccessPolicy`
2. Don't export directly
3. Export via `_test` object from the source file

```typescript
// src/trust-store/service.ts
function _checkAccessPolicy(peer: Peer, service: string): boolean {
  // Complex logic worth unit testing
}

export function createTrustStoreService(db: Database): TrustStoreService {
  return {
    async canAccessService(publicKey, serviceName) {
      const peer = await this.getPeerByPublicKey(publicKey);
      return _checkAccessPolicy(peer, serviceName);  // Internal use
    },
  };
}

// Implementation details exposed for unit testing
export const _test = { checkAccessPolicy: _checkAccessPolicy };
```

In tests:
```typescript
import { createTrustStoreService, _test } from './service';
const { checkAccessPolicy } = _test;
```

**Key distinction:** Test helpers create test fixtures/data. `_test` exports expose implementation details. Index files should never need to export `_test` objects - unit tests for private functions live in the same folder and import from the source file directly.

## Blank Lines

Prettier formats the code. It keeps one blank line where you put one, but it removes a blank line at the start or the end of a block. These rules cover the blank lines that are left to you:

- **Always** add blank lines before/after block statements (if, try, for, while, switch), except at the start or the end of a block
- **Never** add blank lines between single-line variable declarations
- **OK** to add blank lines around multi-line declarations
- **OK** to add blank lines before comments

```typescript
// GOOD
const { privateKey, publicKey } = await generateKeyPair();
const formattedPublicKey = formatPublicKey(publicKey);

// Important context for multi-line declaration below
const client = createSignedClient({
  privateKey,
  publicKey: formattedPublicKey,
  baseUrl: serverUrl,
});

const response = await client.get<{ peer: { publicKey: string } }>('/info');

if (response.ok) {
  // ...
}
```

## Architecture docs (idk-plans)

The architecture map starts at README.md and lives in `README.md` files next to the
code, plus `docs/features/` and `docs/concerns/`. Before you change a module, read its
page. When you finish a task, tick it on the page that owns it (`[x]`); when you plan new
work, add tasks there, not in a separate plan file. Run `npm run docs:fix` after editing
docs, and `npm run docs:check` before you finish. See CONTRIBUTING.md "Docs and progress".

