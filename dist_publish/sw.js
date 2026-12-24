/* LPN Field AI V12 — Offline-First Service Worker (Dynamic Version + Skip Waiting) */
'use strict';

var CACHE_NAME = 'lpn-field-ai-v12-751b8525';
var TILE_CACHE = 'lpn-field-tiles-v4';

var SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './evolution_log.json',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/css/lpn-field.css',
  './assets/vendor/leaflet.min.css',
  './assets/vendor/leaflet.min.js',
  './assets/vendor/geoman.min.css',
  './assets/vendor/geoman.min.js',
  './assets/vendor/turf.min.js',
  './assets/vendor/pmtiles.min.js',
  './assets/vendor/shp.min.js',
  './assets/vendor/dexie.min.js',
  './assets/js/vn2000.js',
  './assets/js/species-db.js',
  './assets/js/otc-engine.js',
  './assets/js/offline-tiles.js',
  './assets/js/shapefile-loader.js',
  './assets/js/gis-engine.js',
  './assets/js/storage-idb.js',
  './assets/js/zip-mini.js',
  './assets/js/pocket-tracker.js',
  './assets/js/backup-shield.js',
  './assets/js/qr-share.js',
  './assets/js/field-tools.js',
  './assets/js/mbtiles-reader.js',
  './assets/js/dem-geotiff.js',
  './assets/js/cad-print.js',
  './assets/js/team-logistics.js',
  './assets/js/cloud-sync.js',
  './assets/js/i18n.js',
  './assets/js/lazy-loader.js',
  './assets/js/camera-watermark.js',
  './assets/js/exporters.js',
  './assets/js/ai-copilot.js',
  './assets/js/app.js'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(SHELL_ASSETS);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.filter(function (k) {
          return k !== CACHE_NAME && k !== TILE_CACHE;
        }).map(function (k) {
          return caches.delete(k);
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('message', function (event) {
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  if (req.url.indexOf('/api/') >= 0) { event.respondWith(fetch(req)); return; }
  if (req.url.indexOf('evolution_log.json') >= 0) {
    event.respondWith(
      fetch(req).then(function (resp) {
        if (resp && resp.status === 200) {
          var cp = resp.clone();
          caches.open(CACHE_NAME).then(function (c) { c.put(req, cp); });
        }
        return resp;
      }).catch(function () { return caches.match(req); })
    );
    return;
  }
  if (/arcgisonline\.com|opentopomap\.org|tile\.openstreetmap\.org/i.test(req.url)) {
    event.respondWith(
      caches.open(TILE_CACHE).then(function (cache) {
        return cache.match(req).then(function (cached) {
          return cached || fetch(req).then(function (resp) {
            if (resp && resp.status === 200) cache.put(req, resp.clone());
            return resp;
          }).catch(function () { return new Response('', { status: 503 }); });
        });
      })
    );
    return;
  }
  event.respondWith(
    caches.match(req).then(function (cached) {
      if (cached) return cached;
      return fetch(req).then(function (resp) {
        if (resp && resp.status === 200 && req.url.indexOf(self.location.origin) === 0) {
          var cp = resp.clone();
          caches.open(CACHE_NAME).then(function (c) { c.put(req, cp); });
        }
        return resp;
      }).catch(function () {
        if (req.mode === 'navigate') return caches.match('./index.html');
        return new Response('Offline', { status: 503 });
      });
    })
  );
});
