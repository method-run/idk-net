// Installs a global `indexedDB` (and IDBKeyRange, etc.) for tests so the IndexedDB
// storage helpers exercise a real IDB surface in Node. Referenced by vitest.config.ts.
import 'fake-indexeddb/auto';
// jest-dom matchers (toBeInTheDocument, toHaveTextContent, …) for the React component
// tests that run under the happy-dom environment.
import '@testing-library/jest-dom/vitest';
