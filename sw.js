/* Offline copy of the self-contained game, scoped to this Pages project. */
const SCOPE = new URL(self.registration.scope);
const ENTRY = new URL('index.html', SCOPE);
const CACHE_PREFIX = 'xingye-game:' + SCOPE.href + ':';
const CACHE_NAME = CACHE_PREFIX + 'v34-4';
const LEGACY_CACHE = 'xingye-mobile-v33-20261204';

function isGameResponse(response) {
  const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  return response.status === 200 && !response.redirected && mime === 'text/html';
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const response = await fetch(ENTRY, { cache: 'reload', redirect: 'error' });
    if (!isGameResponse(response)) throw new Error('Game entry unavailable during install');
    const cache = await caches.open(CACHE_NAME);
    await cache.put(ENTRY, response);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map(name => caches.delete(name)));
    // V33 used a cache name shared by every installation on the origin.
    if (names.includes(LEGACY_CACHE)) {
      const legacy = await caches.open(LEGACY_CACHE);
      await legacy.delete(ENTRY);
      if ((await legacy.keys()).length === 0) await caches.delete(LEGACY_CACHE);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || request.mode !== 'navigate') return;
  const url = new URL(request.url);
  if (url.origin !== SCOPE.origin || (url.pathname !== SCOPE.pathname && url.pathname !== ENTRY.pathname)) return;

  event.respondWith((async () => {
    let response;
    try {
      response = await fetch(request);
    } catch {
      // Offline navigation falls back to this installation's cached entry.
    }
    if (!response || response.status >= 500) {
      return (await caches.match(ENTRY, { cacheName: CACHE_NAME })) || response || Response.error();
    }
    if (isGameResponse(response)) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(ENTRY, copy)).catch(() => {}));
    }
    return response;
  })());
});
