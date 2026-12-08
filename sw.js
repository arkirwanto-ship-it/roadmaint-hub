/* RoadMaint Hub service worker. Hanya meng-cache KERANGKA aplikasi (HTML/CSS/JS/ikon/font).
   Respons API (dokumen, akun, sesi) TIDAK PERNAH di-cache: dokumen keselamatan harus selalu versi terbaru. */
const VERSI = 'rm-shell-f771f98d4b';
const SHELL = ['./', './index.html', './css/style.css?v=f771f98d4b', './js/app.js?v=f771f98d4b', './manifest.json', './img/alamtri-geo.png', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSI).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSI).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET') return;                                       // semua POST API lewat jaringan
  if (u.hostname === 'script.google.com' || u.hostname.endsWith('googleusercontent.com')) return;
  if (u.pathname.endsWith('/config.js')) { e.respondWith(fetch(r).catch(() => caches.match(r))); return; }   // config selalu segar
  if (r.mode === 'navigate') { e.respondWith(fetch(r).catch(() => caches.match('./index.html'))); return; }
  const font = u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com';
  if (u.origin === self.location.origin || font) {
    e.respondWith(caches.open(VERSI).then((c) => c.match(r).then((hit) => {
      const net = fetch(r).then((res) => { if (res && res.ok) c.put(r, res.clone()); return res; }).catch(() => hit);
      return hit || net;
    })));
  }
});
