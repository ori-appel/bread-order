// keeps the app itself on the phone, so it opens even with weak reception.
// The data comes from the sheet (and the last copy is kept by the app itself).
var V = 'admin-v3';
var SHELL = ['./', 'index.html', 'admin.css?v=2', 'admin.js?v=3', '../config.js?v=1', 'manifest.webmanifest', 'icons/icon-192.png', '../img/logo-head.png', 'vendor/leaflet.js?v=1', 'vendor/leaflet.css?v=1'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(V).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== V; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var r = e.request;
  if (r.method !== 'GET') return;
  var u = new URL(r.url);
  var mine = u.origin === location.origin, font = /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname);
  if (!mine && !font) return;
  // network first (so an update shows up at once), the saved copy when there is no reception
  e.respondWith(fetch(r).then(function (res) {
    if (res && (res.ok || res.type === 'opaque')) { var cp = res.clone(); caches.open(V).then(function (c) { c.put(r, cp); }); }
    return res;
  }).catch(function () {
    return caches.match(r, {ignoreSearch: !mine}).then(function (m) { return m || caches.match('index.html'); });
  }));
});
