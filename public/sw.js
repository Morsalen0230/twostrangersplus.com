const CACHE_NAME = 'twostrangersplus-shell-v62';
const SHELL_ASSETS = [
  '/',
  '/styles.css?v=62',
  '/app.js?v=62',
  '/favicon.svg',
  '/bn-digits.woff2',
  '/icon-192.png',
  '/world.svg?v=20',
  '/manifest.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/') || url.pathname.startsWith('/admin')) return;

  // Cache-first for static assets
  if (/\.(css|js|svg|png|ico|json|woff2)$/i.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => cached || fetch(req).then((res) => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, clone));
        }
        return res;
      }))
    );
    return;
  }

  // Network-first for Homepage App Shell ('/') so banned devices immediately receive 403 and purge cache!
  if (url.pathname === '/' && !url.search) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        fetch(new Request(req.url, { cache: 'no-store', credentials: 'same-origin' })).then((res) => {
          if (res && res.status === 403) {
            cache.delete('/');
            return res;
          }
          if (res && res.ok) cache.put('/', res.clone());
          return res;
        }).catch(() => cache.match('/'))
      )
    );
    return;
  }

  event.respondWith(
    fetch(req).catch(() => caches.match('/') || new Response('Offline — please reconnect.', { status: 503 }))
  );
});
