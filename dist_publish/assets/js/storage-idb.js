/* LPN Field AI V03 — Offline IndexedDB Storage Layer (with localStorage fallback)
 * Stores: features, settings, active_tracks (crash-resilient GPS breadcrumb persistence)
 */
(function (root) {
  'use strict';

  var DB_NAME = 'lpn_field_ai_db';
  var DB_VERSION = 2;
  var STORE_FEATURES = 'features';
  var STORE_SETTINGS = 'settings';
  var STORE_TRACKS = 'active_tracks';
  var LS_FALLBACK_FEATURES = 'lpn_field_ai_features_fb';
  var LS_FALLBACK_SETTINGS = 'lpn_field_ai_settings_fb';
  var LS_FALLBACK_TRACK = 'lpn_field_ai_track_fb';

  var _db = null;
  var _useFallback = false;

  function openDb() {
    if (_db) return Promise.resolve(_db);
    if (_useFallback || typeof indexedDB === 'undefined') {
      _useFallback = true;
      return Promise.resolve(null);
    }
    return new Promise(function (resolve) {
      try {
        var req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = function (ev) {
          var db = ev.target.result;
          if (!db.objectStoreNames.contains(STORE_FEATURES)) {
            db.createObjectStore(STORE_FEATURES, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
            db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
          }
          if (!db.objectStoreNames.contains(STORE_TRACKS)) {
            db.createObjectStore(STORE_TRACKS, { keyPath: 'id' });
          }
        };
        req.onsuccess = function (ev) {
          _db = ev.target.result;
          resolve(_db);
        };
        req.onerror = function () {
          _useFallback = true;
          resolve(null);
        };
      } catch (_err) {
        _useFallback = true;
        resolve(null);
      }
    });
  }

  function lsRead(key, def) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : def;
    } catch (_e) {
      return def;
    }
  }

  function lsWrite(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
      return true;
    } catch (_e) {
      return false;
    }
  }

  function saveFeature(feature) {
    if (!feature || !feature.id) {
      return Promise.reject(new Error('Feature thiếu trường id'));
    }
    return openDb().then(function (db) {
      if (!db) {
        var arr = lsRead(LS_FALLBACK_FEATURES, []);
        var idx = arr.findIndex(function (x) { return x.id === feature.id; });
        if (idx >= 0) arr[idx] = feature;
        else arr.push(feature);
        lsWrite(LS_FALLBACK_FEATURES, arr);
        return feature;
      }
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_FEATURES, 'readwrite');
        tx.objectStore(STORE_FEATURES).put(feature);
        tx.oncomplete = function () { resolve(feature); };
        tx.onerror = function () { reject(tx.error || new Error('Lỗi lưu IndexedDB')); };
      });
    });
  }

  function saveFeaturesBulk(list) {
    var items = Array.isArray(list) ? list : [];
    if (!items.length) return Promise.resolve(0);
    return openDb().then(function (db) {
      if (!db) {
        var arr = lsRead(LS_FALLBACK_FEATURES, []);
        var byId = {};
        for (var k = 0; k < arr.length; k++) if (arr[k] && arr[k].id) byId[arr[k].id] = arr[k];
        for (var i = 0; i < items.length; i++) if (items[i] && items[i].id) byId[items[i].id] = items[i];
        lsWrite(LS_FALLBACK_FEATURES, Object.keys(byId).map(function (id) { return byId[id]; }));
        return items.length;
      }
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_FEATURES, 'readwrite');
        var st = tx.objectStore(STORE_FEATURES);
        for (var j = 0; j < items.length; j++) {
          if (items[j] && items[j].id) st.put(items[j]);
        }
        tx.oncomplete = function () { resolve(items.length); };
        tx.onerror = function () { reject(tx.error || new Error('Lỗi lưu hàng loạt IndexedDB')); };
      });
    });
  }

  function replaceAllFeatures(list) {
    var items = Array.isArray(list) ? list : [];
    return openDb().then(function (db) {
      if (!db) {
        lsWrite(LS_FALLBACK_FEATURES, items);
        return items.length;
      }
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_FEATURES, 'readwrite');
        var st = tx.objectStore(STORE_FEATURES);
        st.clear();
        for (var i = 0; i < items.length; i++) {
          if (items[i] && items[i].id) st.put(items[i]);
        }
        tx.oncomplete = function () { resolve(items.length); };
        tx.onerror = function () { reject(tx.error || new Error('Lỗi khôi phục IndexedDB')); };
      });
    });
  }

  function getAllFeatures() {
    return openDb().then(function (db) {
      if (!db) {
        return lsRead(LS_FALLBACK_FEATURES, []);
      }
      return new Promise(function (resolve) {
        var tx = db.transaction(STORE_FEATURES, 'readonly');
        var req = tx.objectStore(STORE_FEATURES).getAll();
        req.onsuccess = function () {
          var list = req.result || [];
          list.sort(function (a, b) {
            var ta = (a.properties && a.properties.createdAt) || '';
            var tb = (b.properties && b.properties.createdAt) || '';
            return tb.localeCompare(ta);
          });
          resolve(list);
        };
        req.onerror = function () { resolve([]); };
      });
    });
  }

  function deleteFeature(id) {
    return openDb().then(function (db) {
      if (!db) {
        var arr = lsRead(LS_FALLBACK_FEATURES, []).filter(function (x) { return x.id !== id; });
        lsWrite(LS_FALLBACK_FEATURES, arr);
        return true;
      }
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_FEATURES, 'readwrite');
        tx.objectStore(STORE_FEATURES).delete(id);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function clearAll() {
    return openDb().then(function (db) {
      if (!db) {
        lsWrite(LS_FALLBACK_FEATURES, []);
        return true;
      }
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_FEATURES, 'readwrite');
        tx.objectStore(STORE_FEATURES).clear();
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function getSetting(key, defaultValue) {
    return openDb().then(function (db) {
      if (!db) {
        var obj = lsRead(LS_FALLBACK_SETTINGS, {});
        return (key in obj) ? obj[key] : defaultValue;
      }
      return new Promise(function (resolve) {
        var tx = db.transaction(STORE_SETTINGS, 'readonly');
        var req = tx.objectStore(STORE_SETTINGS).get(key);
        req.onsuccess = function () {
          resolve(req.result ? req.result.value : defaultValue);
        };
        req.onerror = function () { resolve(defaultValue); };
      });
    });
  }

  function setSetting(key, value) {
    return openDb().then(function (db) {
      if (!db) {
        var obj = lsRead(LS_FALLBACK_SETTINGS, {});
        obj[key] = value;
        lsWrite(LS_FALLBACK_SETTINGS, obj);
        return value;
      }
      return new Promise(function (resolve) {
        var tx = db.transaction(STORE_SETTINGS, 'readwrite');
        tx.objectStore(STORE_SETTINGS).put({ key: key, value: value });
        tx.oncomplete = function () { resolve(value); };
        tx.onerror = function () { resolve(value); };
      });
    });
  }

  function saveActiveTrack(trackObj) {
    var rec = Object.assign({ id: 'current', points: [], updatedAt: Date.now() }, trackObj || {});
    rec.id = 'current';
    return openDb().then(function (db) {
      if (!db) {
        lsWrite(LS_FALLBACK_TRACK, rec);
        return rec;
      }
      return new Promise(function (resolve) {
        var tx = db.transaction(STORE_TRACKS, 'readwrite');
        tx.objectStore(STORE_TRACKS).put(rec);
        tx.oncomplete = function () { resolve(rec); };
        tx.onerror = function () { resolve(rec); };
      });
    });
  }

  function getActiveTrack() {
    return openDb().then(function (db) {
      if (!db) {
        return lsRead(LS_FALLBACK_TRACK, null);
      }
      return new Promise(function (resolve) {
        var tx = db.transaction(STORE_TRACKS, 'readonly');
        var req = tx.objectStore(STORE_TRACKS).get('current');
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      });
    });
  }

  function clearActiveTrack() {
    return openDb().then(function (db) {
      if (!db) {
        try { localStorage.removeItem(LS_FALLBACK_TRACK); } catch (_e) {}
        return true;
      }
      return new Promise(function (resolve) {
        var tx = db.transaction(STORE_TRACKS, 'readwrite');
        tx.objectStore(STORE_TRACKS).delete('current');
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(true); };
      });
    });
  }

  root.LPN_DB = {
    init: openDb,
    saveFeature: saveFeature,
    saveFeaturesBulk: saveFeaturesBulk,
    replaceAllFeatures: replaceAllFeatures,
    getAllFeatures: getAllFeatures,
    deleteFeature: deleteFeature,
    clearAll: clearAll,
    getSetting: getSetting,
    setSetting: setSetting,
    saveActiveTrack: saveActiveTrack,
    getActiveTrack: getActiveTrack,
    clearActiveTrack: clearActiveTrack,
    isFallback: function () { return _useFallback; }
  };
}(typeof self !== 'undefined' ? self : this));
