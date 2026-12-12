// Service Worker léger pour la mise en cache hors-ligne des tuiles de la carte du Bénin.
const CACHE_NAME = 'tokpa-benin-maps-v1';

function isMapTileRequest(url) {
  return (
    url.hostname.endsWith('.tile.openstreetmap.fr') ||
    (url.hostname === 'server.arcgisonline.com' && url.pathname.includes('/World_Street_Map/'))
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('tokpa-benin-maps-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  let url;
  try {
    url = new URL(event.request.url);
  } catch {
    return;
  }
  if (!isMapTileRequest(url)) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(event.request);
      if (cached) {
        // Revalidation silencieuse en arrière-plan si le réseau est disponible.
        event.waitUntil(
          fetch(event.request)
            .then((fresh) => {
              if (fresh && fresh.ok) return cache.put(event.request, fresh.clone());
              return undefined;
            })
            .catch(() => undefined),
        );
        return cached;
      }

      const networkResponse = await fetch(event.request);
      if (networkResponse && networkResponse.ok) {
        cache.put(event.request, networkResponse.clone()).catch(() => undefined);
      }
      return networkResponse;
    }),
  );
});
