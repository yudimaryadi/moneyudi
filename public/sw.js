/* MoneYudi SW v3 (push + app badge) */
const VERSION = 'v3';
const CACHE_NAME = `moneyudi-${VERSION}`;
const OFFLINE_URL = '/offline.html';
const ASSETS = [
  '/',
  OFFLINE_URL,
  '/manifest.webmanifest',
  '/apple-touch-icon.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Local dev: Next.js dev chunk names don't change between edits, so caching would serve
  // stale code. Let the network handle everything (push still works).
  if (['localhost', '127.0.0.1'].includes(self.location.hostname)) return;

  // Navigation requests → Network first, fallback cache → offline
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(OFFLINE_URL);
        return cached || new Response('Offline', { status: 503, statusText: 'Offline' });
      })
    );
    return;
  }

  // Static GET → Stale-While-Revalidate
  if (req.method === 'GET' && (
    url.pathname.startsWith('/icons') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.jpg') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.woff2')
  )) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        const fetchPromise = fetch(req).then((res) => { cache.put(req, res.clone()); return res; }).catch(()=>cached);
        return cached || fetchPromise;
      })
    );
    return;
  }

  // Default → try network, fallback cache
  event.respondWith(
    fetch(req).catch(() => caches.match(req))
  );
});

// Push from the server (diet: eating window opens / fasting starts).
// iOS requires every push to show a notification, so always call showNotification.
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data && event.data.text() }; }
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(data.title || 'MoneYudi', {
        body: data.body || '',
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        tag: data.tag, // same tag replaces an older notification instead of stacking
        data: { url: data.url || '/' },
      }),
      // Unread count on the app icon (Badging API: iOS 16.4+ home-screen apps, Android, desktop)
      typeof data.badge === 'number' && self.navigator.setAppBadge
        ? self.navigator.setAppBadge(data.badge).catch(() => {})
        : null,
    ])
  );
});

// Tap → focus the open app (or open it) at the notification's URL
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      const win = wins.find((w) => w.url.startsWith(self.location.origin));
      if (win) return win.navigate(url).then((w) => (w || win).focus());
      return self.clients.openWindow(url);
    })
  );
});