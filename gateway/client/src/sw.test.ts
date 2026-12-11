import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// The service worker is plain JavaScript in public/, outside the build. The test runs
// its source in a sandbox with a fake `self` and a fake cache, and sends it a
// navigation, as the browser does when you open or refresh the app.
const SOURCE = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const SHELL = { shell: true } as unknown as Response;

type FetchHandler = (event: { request: unknown; respondWith: (p: Promise<unknown>) => void }) => void;

let fetchMock: ReturnType<typeof vi.fn<(...args: unknown[]) => Promise<unknown>>>;
let onFetch: FetchHandler;

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock = vi.fn();
  const handlers: Record<string, FetchHandler> = {};
  const cache = { put: vi.fn(async () => {}), add: vi.fn(async () => {}) };

  runInNewContext(SOURCE, {
    self: {
      location: { origin: 'https://node.lan:8444' },
      addEventListener: (type: string, handler: FetchHandler) => {
        handlers[type] = handler;
      },
      skipWaiting: () => {},
      clients: { claim: () => {} },
    },
    caches: {
      open: async () => cache,
      match: async () => SHELL,
      keys: async () => [],
    },
    fetch: (...args: unknown[]) => fetchMock(...args),
    URL,
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  });

  onFetch = handlers.fetch;
});

afterEach(() => {
  vi.useRealTimers();
});

function openApp(): Promise<unknown> {
  let response!: Promise<unknown>;
  onFetch({
    request: { url: 'https://node.lan:8444/admin/', mode: 'navigate' },
    respondWith: (p) => {
      response = p;
    },
  });
  return response;
}

test('opening the app when the home address does not answer serves the saved app after a few seconds', async () => {
  fetchMock.mockReturnValue(new Promise(() => {}));
  const response = openApp();
  await vi.advanceTimersByTimeAsync(3_000);
  await expect(response).resolves.toBe(SHELL);
});

test('opening the app with no network serves the saved app at once', async () => {
  fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
  await expect(openApp()).resolves.toBe(SHELL);
});

test('opening the app at home serves the fresh page from the node', async () => {
  const fresh = { clone: () => fresh } as unknown as Response;
  fetchMock.mockResolvedValue(fresh);
  await expect(openApp()).resolves.toBe(fresh);
});
