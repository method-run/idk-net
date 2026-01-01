# Story 1.1: Initialize TypeScript Project

**Epic:** 01 - Project Foundation
**Estimated Effort:** 1-2 days

---

## Description

Set up a properly configured TypeScript project with modern tooling. This is the foundation that all code will build on.

---

## Approach: TDD

For infrastructure stories, TDD means:
1. Write a smoke test that imports from the project
2. Configure build until the test can run
3. Add linting rules and verify they catch issues
4. Iterate until all tooling works together

---

## Tasks

### Task 1.1.1: Initialize npm Project (0.5 days)

**Input:** Empty directory
**Output:** Valid `package.json` with project metadata

**Steps:**
1. Run `npm init` with project details
2. Set `"type": "module"` for ESM
3. Add standard scripts: `build`, `dev`, `test`, `lint`
4. Configure `engines` field for Node.js 20+

**Test (TDD):**
```bash
# Verify package.json is valid
node -e "require('./package.json')"
# Verify ESM mode
node -e "import('./package.json', { assert: { type: 'json' } })"
```

**Acceptance Criteria:**
- [ ] `package.json` exists and is valid JSON
- [ ] `"type": "module"` is set
- [ ] `engines.node` specifies `>=20.0.0`
- [ ] Scripts defined (can be stubs initially)

---

### Task 1.1.2: Configure TypeScript (0.5 days)

**Input:** npm project from 1.1.1
**Output:** `tsconfig.json` with strict settings

**Interface Requirements:**
```json
// tsconfig.json key settings
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "outDir": "./dist",
    "rootDir": "./src",
    "declaration": true,
    "paths": {
      "@/*": ["./src/*"]
    }
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist"]
}
```

**Test (TDD):**
```typescript
// src/index.ts - smoke test file
export const VERSION = '0.0.1';

// Test: tsc compiles without errors
// Test: Output appears in dist/
// Test: Path alias @/ resolves correctly
```

**Acceptance Criteria:**
- [ ] `npx tsc` compiles without errors
- [ ] Strict mode catches type errors
- [ ] Output goes to `dist/`
- [ ] Source maps generated

---

### Task 1.1.3: Configure Path Aliases (0.5 days)

**Input:** TypeScript config from 1.1.2
**Output:** Working `@/` path aliases in both TypeScript and runtime

**Interface Requirements:**
```typescript
// Must work in source files:
import { something } from '@/utils/something';

// Must resolve at runtime (via tsx or compiled)
```

**Dependencies:**
- `tsx` for development (handles aliases)
- `tsc-alias` or configure Node.js subpath imports for production

**Test (TDD):**
```typescript
// src/utils/greeting.ts
export function greet(name: string): string {
  return `Hello, ${name}!`;
}

// src/index.ts
import { greet } from '@/utils/greeting';
console.log(greet('World'));

// Test: npm run dev executes without module resolution errors
// Test: npm run build && node dist/index.js works
```

**Acceptance Criteria:**
- [ ] `@/` imports work in source files
- [ ] `npm run dev` resolves aliases
- [ ] `npm run build && node dist/index.js` resolves aliases
- [ ] IDE (VS Code) resolves aliases for intellisense

---

### Task 1.1.4: Configure ESLint + Prettier (0.5 days)

**Input:** TypeScript project from 1.1.3
**Output:** Linting and formatting configuration

**Interface Requirements:**
```javascript
// eslint.config.js (flat config)
export default [
  // TypeScript-ESLint recommended
  // Prettier integration
  // Custom rules for project
];

// .prettierrc
{
  "singleQuote": true,
  "trailingComma": "es5",
  "printWidth": 100
}
```

**Test (TDD):**
```typescript
// Create a file with intentional issues:
// src/test-lint.ts
const unused = 'this should warn';  // unused variable
let   badSpacing='no';              // formatting issues
export const x:string = "double quotes";  // wrong quotes

// Test: npm run lint reports all issues
// Test: npm run lint:fix corrects formatting
```

**Acceptance Criteria:**
- [ ] `npm run lint` catches TypeScript errors
- [ ] `npm run lint` catches style issues
- [ ] `npm run lint:fix` auto-fixes what it can
- [ ] Prettier and ESLint don't conflict

---

## Definition of Done

- [ ] All tasks completed
- [ ] `npm run build` produces valid JavaScript
- [ ] `npm run dev` runs with hot reload
- [ ] `npm run lint` passes with no errors
- [ ] Path aliases work everywhere
- [ ] README documents available scripts
