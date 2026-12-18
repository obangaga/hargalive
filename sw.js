self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(clients.claim()); });
self.addEventListener('fetch', (e) => {
  // Selalu ambil dari jaringan agar harga selalu live.
  e.respondWith(fetch(e.request));
});
