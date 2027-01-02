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
let cache: { put: ReturnType<typeof vi.fn>; add: ReturnType<typeof vi.fn> };
// The saved app, as the cache gives it back.
let saved: Response | typeof SHELL;

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock = vi.fn();
  const handlers: Record<string, FetchHandler> = {};
  cache = { put: vi.fn(async () => {}), add: vi.fn(async () => {}) };
  saved = SHELL;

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
      match: async () => saved,
      keys: async () => [],
    },
    fetch: (...args: unknown[]) => fetchMock(...args),
    URL,
    Response,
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

test('opening the app at home serves the fresh page from the node, and saves it', async () => {
  const fresh = new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });
  fetchMock.mockResolvedValue(fresh);
  await expect(openApp()).resolves.toBe(fresh);
  await vi.waitFor(() => expect(cache.put).toHaveBeenCalledOnce());
});

test('a 404 or a JSON answer is never saved as the app', async () => {
  fetchMock.mockResolvedValueOnce(new Response('{"error":"Not found"}', { status: 404 }));
  await openApp();
  fetchMock.mockResolvedValueOnce(new Response('{}', { headers: { 'content-type': 'application/json' } }));
  await openApp();
  await vi.advanceTimersByTimeAsync(0);

  expect(cache.put).not.toHaveBeenCalled();
});

test("when the road screen's address answers 404, the app says the address no longer opens your node", async () => {
  saved = new Response('<head><meta name="idk-road-screen" content="apps-door"></head>', {
    headers: { 'content-type': 'text/html' },
  });
  fetchMock.mockResolvedValue(new Response('{"error":"Not found"}', { status: 404 }));

  const response = (await openApp()) as Response;

  expect(response.status).toBe(404);
  expect(await response.text()).toContain('This address no longer opens your node.');
});

test('a 404 at the admin address passes through as it is', async () => {
  const notFound = new Response('{"error":"Not found"}', { status: 404 });
  saved = new Response('<head></head>', { headers: { 'content-type': 'text/html' } });
  fetchMock.mockResolvedValue(notFound);

  await expect(openApp()).resolves.toBe(notFound);
});
