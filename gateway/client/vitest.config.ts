import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    // Node env: real WebCrypto (globalThis.crypto) for P-256, and fake-indexeddb/auto
    // installs a global indexedDB so the storage helpers exercise a real IDB surface.
    // (A non-extractable CryptoKey can't be structured-cloned in Node, so the key
    // round-trip through IndexedDB is verified in a browser, not here.)
    environment: 'node',
    setupFiles: ['./src/test-setup.ts'],
  },
});
