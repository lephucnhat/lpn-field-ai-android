/* LPN Field AI V02 — Dexie.js Offline Area Tile Cache & OTC Plot Store */
(function (root) {
  'use strict';

  var DB_NAME = 'lpn_field_tiles_v2';
  var MAX_TILES = 2500;
  var _dexie = null;
  var _cancelDownload = false;

  function getDb() {
    if (_dexie) return _dexie;
    if (typeof root.Dexie === 'undefined') return null;
    try {
      _dexie = new root.Dexie(DB_NAME);
      _dexie.version(1).stores({
        tiles: 'key, layer, ts, size',
        otcPlots: 'id, updatedAt'
      });
      return _dexie;
    } catch (_e) {
      return null;
    }
  }

  function lon2tile(lon, zoom) {
    return Math.floor(((lon + 180) / 360) * Math.pow(2, zoom));
  }

  function lat2tile(lat, zoom) {
    var rad = lat * Math.PI / 180;
    return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, zoom));
  }

  function resolveUrl(template, z, x, y) {
    var subs = ['a', 'b', 'c'];
    return template
      .replace('{s}', subs[(x + y) % subs.length])
      .replace('{z}', String(z))
      .replace('{x}', String(x))
      .replace('{y}', String(y));
  }

  function createCachedTileLayer(layerKey, urlTemplate, options) {
    var opts = Object.assign({ maxZoom: 19 }, options || {});
    var CachedLayer = root.L.TileLayer.extend({
      createTile: function (coords, done) {
        var img = document.createElement('img');
        img.alt = '';
        img.crossOrigin = 'anonymous';
        var z = coords.z, x = coords.x, y = coords.y;
        var key = layerKey + ':' + z + ':' + x + ':' + y;
        var url = resolveUrl(urlTemplate, z, x, y);
        var db = getDb();

        var fetchAndStore = function () {
          if (!navigator.onLine) {
            done(null, img);
            return;
          }
          fetch(url).then(function (resp) {
            if (!resp.ok) throw new Error('tile HTTP ' + resp.status);
            return resp.blob();
          }).then(function (blob) {
            if (db && blob.size > 0 && blob.size < 600000) {
              db.tiles.put({ key: key, layer: layerKey, blob: blob, size: blob.size, ts: Date.now() }).catch(function () {});
            }
            var objUrl = URL.createObjectURL(blob);
            img.onload = function () { URL.revokeObjectURL(objUrl); done(null, img); };
            img.onerror = function () { URL.revokeObjectURL(objUrl); done(null, img); };
            img.src = objUrl;
          }).catch(function () {
            done(null, img);
          });
        };

        if (db) {
          db.tiles.get(key).then(function (row) {
            if (row && row.blob) {
              var objUrl = URL.createObjectURL(row.blob);
              img.onload = function () { URL.revokeObjectURL(objUrl); done(null, img); };
              img.onerror = function () { URL.revokeObjectURL(objUrl); fetchAndStore(); };
              img.src = objUrl;
            } else {
              fetchAndStore();
            }
          }).catch(fetchAndStore);
        } else {
          fetchAndStore();
        }
        return img;
      }
    });
    return new CachedLayer(urlTemplate, opts);
  }

  function downloadAreaTiles(bounds, layerKey, urlTemplate, minZ, maxZ, onProgress, maxTiles) {
    var db = getDb();
    if (!db) return Promise.reject(new Error('Trình duyệt chưa hỗ trợ Dexie IndexedDB'));
    _cancelDownload = false;
    var limit = maxTiles || 180;
    var tasks = [];
    for (var z = minZ; z <= maxZ; z++) {
      var x1 = lon2tile(bounds.getWest(), z);
      var x2 = lon2tile(bounds.getEast(), z);
      var y1 = lat2tile(bounds.getNorth(), z);
      var y2 = lat2tile(bounds.getSouth(), z);
      for (var x = x1; x <= x2; x++) {
        for (var y = y1; y <= y2; y++) {
          tasks.push({ z: z, x: x, y: y, key: layerKey + ':' + z + ':' + x + ':' + y });
          if (tasks.length >= limit) break;
        }
        if (tasks.length >= limit) break;
      }
      if (tasks.length >= limit) break;
    }

    var doneCount = 0;
    var savedCount = 0;
    var idx = 0;

    function nextBatch() {
      if (_cancelDownload || idx >= tasks.length) {
        return Promise.resolve({ total: tasks.length, saved: savedCount, cancelled: _cancelDownload });
      }
      var t = tasks[idx++];
      return db.tiles.get(t.key).then(function (existing) {
        if (existing) {
          doneCount++;
          savedCount++;
          if (onProgress) onProgress(doneCount, tasks.length, savedCount);
          return nextBatch();
        }
        var url = resolveUrl(urlTemplate, t.z, t.x, t.y);
        return fetch(url).then(function (r) {
          if (!r.ok) return null;
          return r.blob();
        }).then(function (blob) {
          if (blob && blob.size > 0) {
            savedCount++;
            return db.tiles.put({ key: t.key, layer: layerKey, blob: blob, size: blob.size, ts: Date.now() }).catch(function () {});
          }
          return null;
        }).catch(function () { return null; }).then(function () {
          doneCount++;
          if (onProgress) onProgress(doneCount, tasks.length, savedCount);
          return nextBatch();
        });
      });
    }

    return nextBatch().then(function (res) {
      return trimCache().then(function () { return res; });
    });
  }

  function trimCache() {
    var db = getDb();
    if (!db) return Promise.resolve();
    return db.tiles.count().then(function (cnt) {
      if (cnt <= MAX_TILES) return;
      return db.tiles.orderBy('ts').limit(cnt - MAX_TILES).delete();
    }).catch(function () {});
  }

  function getCacheStats() {
    var db = getDb();
    if (!db) return Promise.resolve({ count: 0, totalMB: 0 });
    return db.tiles.toArray().then(function (rows) {
      var bytes = rows.reduce(function (acc, r) { return acc + (r.size || 0); }, 0);
      return { count: rows.length, totalMB: Number((bytes / (1024 * 1024)).toFixed(2)) };
    }).catch(function () {
      return { count: 0, totalMB: 0 };
    });
  }

  function clearTileCache() {
    var db = getDb();
    if (!db) return Promise.resolve(true);
    return db.tiles.clear().then(function () { return true; });
  }

  function saveOtcPlot(plot) {
    var db = getDb();
    if (!db) return Promise.resolve(plot);
    return db.otcPlots.put(plot).then(function () { return plot; });
  }

  function getAllOtcPlots() {
    var db = getDb();
    if (!db) return Promise.resolve([]);
    return db.otcPlots.orderBy('updatedAt').reverse().toArray().catch(function () { return []; });
  }

  function deleteOtcPlot(id) {
    var db = getDb();
    if (!db) return Promise.resolve(true);
    return db.otcPlots.delete(id).then(function () { return true; });
  }

  root.LPN_TILES = {
    createCachedTileLayer: createCachedTileLayer,
    downloadAreaTiles: downloadAreaTiles,
    cancelDownload: function () { _cancelDownload = true; },
    getCacheStats: getCacheStats,
    clearTileCache: clearTileCache,
    saveOtcPlot: saveOtcPlot,
    getAllOtcPlots: getAllOtcPlots,
    deleteOtcPlot: deleteOtcPlot
  };
}(typeof self !== 'undefined' ? self : this));
