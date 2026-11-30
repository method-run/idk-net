// The service worker for the installed app. It caches the app shell, so the app
// opens even when the node cannot be reached: the shell loads from cache, then
// talks to the configured gateway URL for data. API responses are never cached,
// because sign-in state and device requests must always be live.

// Bump the version when the app's startup changes, so phones drop the old saved copy.
const SHELL_CACHE = 'idknet-shell-v2';
const SHELL_URL = '/admin/index.html';

// Away from home, the install address can hang for minutes before the phone gives
// up. After this long, the app opens from the saved copy instead.
const NAVIGATION_TIMEOUT_MS = 3000;

// Fetch from the network, but fail after NAVIGATION_TIMEOUT_MS. The late request is
// not cancelled: it ends on its own, and the app has already opened from the cache.
function fetchWithTimeout(request) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('navigation timed out')), NAVIGATION_TIMEOUT_MS);

    fetch(request).then(
      (response) => {
        clearTimeout(timer);
        resolve(response);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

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
  // shell when offline or when the network is too slow, so the app still opens.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetchWithTimeout(request)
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
