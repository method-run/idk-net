// Minimal promise-wrapped IndexedDB key/value store for the PWA's local state: the
// device credential (a non-extractable CryptoKey) and the configurable gateway URL.
// One database, two object stores, so callers read as plain async code.

const DB_NAME = 'idknet-pwa';
const DB_VERSION = 1;

export type IdbStore = 'credential' | 'config';
const STORES: IdbStore[] = ['credential', 'config'];

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;

      for (const store of STORES) {
        if (!db.objectStoreNames.contains(store)) {
          db.createObjectStore(store);
        }
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run<T>(store: IdbStore, mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const request = op(db.transaction(store, mode).objectStore(store));
        request.onsuccess = () => resolve(request.result as T);
        request.onerror = () => reject(request.error);
      }),
  );
}

/** Read a value, or undefined if absent. @complexity O(1) */
export function idbGet<T>(store: IdbStore, key: string): Promise<T | undefined> {
  return run<T | undefined>(store, 'readonly', (s) => s.get(key));
}

/** Write a value under a key (overwrites). @complexity O(1) */
export function idbSet(store: IdbStore, key: string, value: unknown): Promise<void> {
  return run<void>(store, 'readwrite', (s) => s.put(value, key));
}

/** Delete a key. @complexity O(1) */
export function idbDelete(store: IdbStore, key: string): Promise<void> {
  return run<void>(store, 'readwrite', (s) => s.delete(key));
}
