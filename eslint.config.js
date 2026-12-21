import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

// Intentionally minimal: this catches the specific "AI slop" classes that
// accumulated (stray console logging, unused imports/vars). Formatting is
// Prettier's job (.prettierrc.json), and these presets have no formatting rules,
// so the two do not fight. Type-aware rules are deliberately off so the linter
// needs no per-project TS program and stays fast. Tighten incrementally.
export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      '.worktrees/**',
      // Worktrees that Claude Code makes for agents. Each is a whole checkout, linted on its own.
      '.claude/worktrees/**',
      // Local-only folders: the Obsidian vault settings and the built docs site.
      '.obsidian/**',
      '_site/**',
      'e2e/**',
      'scripts/**',
      'dns/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      // `any` is used deliberately in a few well-commented spots (e.g. the boot
      // logger shim); flagging it here would just add noise + disable comments.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': 'warn',
      // This codebase deliberately matches control characters to *reject* them
      // (log-injection / header-smuggling defense in contact-card + url-safety).
      // The rule would flag exactly those intentional security checks.
      'no-control-regex': 'off',
    },
  },
  {
    // Server bootstrap legitimately logs to the console; tests do too.
    files: ['**/index.ts', '**/*.test.ts', '**/*.test.tsx'],
    rules: { 'no-console': 'off' },
  },
  {
    // The LAN sidecar is plain Node ESM (.mjs), not TypeScript. Give it Node
    // globals (console/process/setTimeout) so they aren't flagged no-undef, and
    // let it log freely — it's a standalone process with no structured logger.
    files: ['**/*.mjs'],
    languageOptions: {
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: { 'no-console': 'off' },
  },
  {
    // The PWA service worker runs in a ServiceWorkerGlobalScope (self, caches,
    // clients, skipWaiting), not a window or Node.
    files: ['**/public/sw.js'],
    languageOptions: {
      globals: { ...globals.serviceworker, ...globals.browser },
    },
  },
);
