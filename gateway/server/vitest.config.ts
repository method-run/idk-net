import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    exclude: ['dist', 'node_modules', '**/.worktrees/**'],
    // The TLS/ACME suites do real RSA keygen + ACME crypto (tls/letsencrypt.test.ts
    // runs ~15s), and ensureIdentity() backfills a self-signed cert. Under full-suite
    // parallelism the CPU contention can push otherwise-fast crypto tests past the 5s
    // default → spurious timeouts. 20s of headroom keeps correct tests from flaking.
    // (Follow-up: pre-generate fixed test keys for the ACME suite to cut wall-clock.)
    testTimeout: 20_000,
  },
});
