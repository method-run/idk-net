// Installs a global `indexedDB` (and IDBKeyRange, etc.) for tests so the IndexedDB
// storage helpers exercise a real IDB surface in Node. Referenced by vitest.config.ts.
import 'fake-indexeddb/auto';
