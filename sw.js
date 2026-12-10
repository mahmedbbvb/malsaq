// Caches the app shell so the interface opens without a connection.
// API calls always go to the network: product and recipe data must be current.

const CACHE = 'malsaq-shell-v2';
const SHELL = [
  './',
  'index.html',
  'css/app.css',
  'js/app.js',
  'js/api.js',
  'js/i18n.js',
  'js/glossary.js',
  'js/barcode.js',
  'vendor/zxing.min.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-180.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;

  const sameOrigin = url.origin === self.location.origin;
  const isApi = url.hostname.includes('openfoodfacts.org') || url.hostname.includes('themealdb.com');

  if (isApi) return; // straight to the network

  if (!sameOrigin) {
    // Fonts and product/recipe photos: cache-first, so a repeat view is instant.
    event.respondWith(
      caches.match(event.request).then((hit) => hit || fetch(event.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy)).catch(() => {});
        return res;
      }))
    );
    return;
  }

  // The app itself: network-first, so a new version shows up straight away,
  // with the cached copy as the offline fallback.
  event.respondWith(
    fetch(event.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((cache) => cache.put(event.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match(event.request).then((hit) => hit || caches.match('index.html')))
  );
});
