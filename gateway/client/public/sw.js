// The service worker for the installed app. It caches the app shell, so the app
// opens even when the node cannot be reached: the shell loads from cache, then
// talks to the configured gateway URL for data. API responses are never cached,
// because sign-in state and device requests must always be live.

const SHELL_CACHE = 'idknet-shell-v1';
const SHELL_URL = '/admin/index.html';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.add(SHELL_URL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  // Drop old shell caches on version bump.
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k))),
    ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // Only ever touch our own origin.
  if (url.origin !== self.location.origin) return;

  // App navigations: network first for a fresh shell when online, and the cached
  // shell when offline, so the app still opens.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(SHELL_URL, copy));
          return response;
        })
        .catch(() => caches.match(SHELL_URL)),
    );
    return;
  }

  // Built, content-hashed assets are immutable: cache-first.
  if (url.pathname.startsWith('/admin/assets/')) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
            return response;
          }),
      ),
    );
    return;
  }

  // Everything else (the API: /identity, /auth, /device-rpc, /guestbook, and so on)
  // goes straight to the network and is never cached.
});
