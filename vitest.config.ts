import { defineConfig } from 'vitest/config';

// Root config exists so `npx vitest` at the repo root doesn't recursively
// crawl into directories that aren't its concern. The documented test
// command is `npm test` (delegates to workspaces); this config makes the
// undocumented `npx vitest` path safe too.
export default defineConfig({
  test: {
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      // Playwright tests — different runner, different file shape.
      'e2e/**',
      // Stale copies of every workspace test from sibling worktrees.
      '.worktrees/**',
    ],
  },
});
