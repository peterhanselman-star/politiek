/* Politiek service worker: app-bestanden offline; data.json eerst van netwerk. */
var CACHE = 'politiek-v4';
var BESTANDEN = ['./', 'index.html', 'app.js', 'lib.js', 'pdftekst.js', 'manifest.json', 'data.json', 'apple-touch-icon-v1.png', 'icon-192-v1.png', 'icon-512-v1.png'];
self.addEventListener('install', function (e) { e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(BESTANDEN); })); self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); })); })); self.clients.claim(); });
self.addEventListener('fetch', function (e) {
  var u = new URL(e.request.url);
  if (u.origin !== location.origin) return; /* TK-API niet cachen via SW */
  e.respondWith(fetch(e.request).then(function (r) { var k = r.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, k); }); return r; })
    .catch(function () { return caches.match(e.request); }));
});
