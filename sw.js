/* V33 mobile H5: offline fallback for the self-contained game page.
 * This adds no game rules and is used only on secure HTTP(S) hosting.
 */
const CACHE_NAME = 'xingye-mobile-v33-20261204';
const ENTRY = new URL('./index.html', self.registration.scope).toString();

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.add(ENTRY))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => key.startsWith('xingye-mobile-') && key !== CACHE_NAME)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(
    fetch(event.request).then(response => {
      if (response.ok && new URL(event.request.url).origin === self.location.origin) {
        const copy = response.clone();
        event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(ENTRY, copy)).catch(() => {}));
      }
      return response;
    }).catch(async () => (await caches.match(ENTRY)) || Response.error())
  );
});
