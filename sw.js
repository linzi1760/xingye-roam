/* Keep the game and its content-addressed art together, scoped to this installation. */
const SCOPE = new URL(self.registration.scope);
const ENTRY = new URL('index.html', SCOPE);
const PLAY = new URL('play.html', SCOPE);
const GAME_ASSETS = [];
const ASSETS = new Set(GAME_ASSETS.map(path => new URL(path, SCOPE).href));
const CACHE_PREFIX = 'xingye-game:' + SCOPE.href + ':';
const BUILD = 'v34-journey-rc9.3';
const CACHE_NAME = CACHE_PREFIX + BUILD;
const LEGACY_CACHE = 'xingye-mobile-v33-20261204';

function isGameResponse(response) {
  const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  return response.status === 200 && !response.redirected && mime === 'text/html';
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    // Do not let the offline copy compete with the first interactive screen.
    // The CDN can refresh the worker and index at different times.
    const release = new URL(ENTRY);
    release.searchParams.set('v', BUILD);
    const response = await fetch(release, { cache: 'reload', redirect: 'error', priority: 'low' });
    if (!isGameResponse(response)) throw new Error('Game entry unavailable during install');
    const html = await response.clone().text();
    if (!html.includes('<meta name="xingye-build" content="' + BUILD + '">') ||
        !GAME_ASSETS.every(path => html.includes(path))) {
      throw new Error('Game entry does not match this release');
    }
    const cache = await caches.open(CACHE_NAME);
    const remaining = Array.from(ASSETS);
    async function warmImages() {
      while (remaining.length) {
        const url = remaining.pop();
        if (await cache.match(url)) continue;
        const image = await fetch(url, { cache: 'force-cache', redirect: 'error', priority: 'low' });
        if (image.status !== 200 || !image.headers.get('content-type')?.startsWith('image/')) {
          throw new Error('Missing offline artwork');
        }
        await cache.put(url, image);
      }
    }
    // An incomplete version must never replace the previous offline installation.
    await Promise.all([warmImages(), warmImages()]);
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
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const trial = url.pathname === PLAY.pathname && url.searchParams.get('v') === BUILD;
  const entry = request.mode === 'navigate' && url.origin === SCOPE.origin &&
    (url.pathname === SCOPE.pathname || url.pathname === ENTRY.pathname || trial);
  if (!entry && !ASSETS.has(url.href)) return;
  // Serve a complete installation immediately. Browser worker updates install
  // the next release separately, without blocking a returning player's tap.
  event.respondWith((async () => {
    const key = entry ? ENTRY : url.href;
    const cached = await caches.match(key, { cacheName: CACHE_NAME }).catch(() => null);
    return cached || fetch(request);
  })());
});
