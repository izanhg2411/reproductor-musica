// Service worker: guarda la INTERFAZ de la app para que abra sin conexión.
//
// Importante (condiciones de Jamendo y Audius): nunca se cachea nada de otros dominios.
// Las peticiones a sus APIs, su audio y sus imágenes pasan directas a la red.
// Tus canciones importadas ya están en IndexedDB, así que suenan sin conexión.
//
// Al publicar una versión nueva hay que cambiar VERSION: así el iPhone descarga
// la interfaz nueva y la app muestra el aviso «Nueva versión disponible».

const VERSION = 'v4-pwa-1';
const CACHE = `musica-${VERSION}`;

const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css',
  './js/app.js',
  './js/db.js',
  './js/icons.js',
  './js/jamendo.js',
  './js/audius.js',
  './js/library.js',
  './js/player.js',
  './js/tags.js',
  './js/ui.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' evita que la caché HTTP del navegador nos dé archivos antiguos.
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' })))),
  );
  // No llamamos a skipWaiting() aquí: la versión nueva espera a que pulses «Actualizar».
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('musica-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Otros dominios (Jamendo, Audius): no se tocan ni se guardan.
  if (url.origin !== self.location.origin) return;

  // Navegación: siempre la página principal guardada (funciona sin conexión).
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cached = await caches.match('./index.html', { cacheName: CACHE });
      if (cached) return cached;
      return fetch(req);
    })());
    return;
  }

  // Archivos de la interfaz: primero la caché; si no está, la red.
  event.respondWith((async () => {
    const cached = await caches.match(req, { cacheName: CACHE, ignoreSearch: true });
    return cached || fetch(req);
  })());
});
