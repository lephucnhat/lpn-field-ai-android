/* LPN Field AI V12 — Local On-Demand & Idle Lazy Loader (0 CDN, 100% SW-cached offline) */
(function (root) {
  'use strict';

  var MODULES = {
    species: {
      scripts: ['./assets/js/species-db.js'],
      check: function () { return !!root.LPN_SPECIES; }
    },
    mbtiles: {
      scripts: ['./assets/js/mbtiles-reader.js'],
      check: function () { return !!(root.LPN_MBTILES && !root.LPN_MBTILES.__lazy); }
    },
    dem: {
      scripts: ['./assets/js/dem-geotiff.js'],
      check: function () { return !!root.LPN_DEM; }
    },
    cad: {
      scripts: ['./assets/js/cad-print.js'],
      check: function () { return !!root.LPN_CAD_PRINT; }
    },
    team: {
      scripts: ['./assets/js/team-logistics.js'],
      check: function () { return !!root.LPN_TEAM; }
    },
    cloud: {
      scripts: ['./assets/js/cloud-sync.js'],
      check: function () { return !!root.LPN_CLOUD; }
    },
    qr: {
      scripts: ['./assets/js/qr-share.js'],
      check: function () { return !!root.LPN_QR; }
    },
    otc: {
      scripts: ['./assets/js/otc-engine.js'],
      check: function () { return !!root.LPN_OTC; }
    },
    tools: {
      scripts: ['./assets/js/field-tools.js'],
      check: function () { return !!root.LPN_TOOLS; }
    },
    exporters: {
      scripts: ['./assets/js/exporters.js'],
      check: function () { return !!root.LPN_EXPORTERS; }
    },
    zip: {
      scripts: ['./assets/js/zip-mini.js'],
      check: function () { return !!root.LPN_ZIP; }
    },
    backup: {
      deps: ['zip'],
      scripts: ['./assets/js/backup-shield.js'],
      check: function () { return !!root.LPN_BACKUP; }
    },
    camera: {
      scripts: ['./assets/js/camera-watermark.js'],
      check: function () { return !!root.LPN_CAMERA; }
    },
    ai: {
      scripts: ['./assets/js/ai-copilot.js'],
      check: function () { return !!root.LPN_AI; }
    },
    pmtiles: {
      scripts: ['./assets/vendor/pmtiles.min.js'],
      check: function () { return !!root.pmtiles; }
    },
    shp: {
      scripts: ['./assets/vendor/shp.min.js', './assets/js/shapefile-loader.js'],
      check: function () { return !!root.LPN_SHP; }
    },
    turf: {
      scripts: ['./assets/vendor/turf.min.js'],
      check: function () { return !!root.turf; }
    },
    geoman: {
      css: ['./assets/vendor/geoman.min.css'],
      scripts: ['./assets/vendor/geoman.min.js'],
      check: function () { return !!(root.L && root.L.PM); }
    }
  };

  var inFlight = {};
  var cssLoaded = {};

  function loadCss(href) {
    if (cssLoaded[href]) return Promise.resolve();
    if (document.querySelector('link[data-lpn-lazy-css="' + href + '"]')) {
      cssLoaded[href] = true;
      return Promise.resolve();
    }
    return new Promise(function (resolve) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.setAttribute('data-lpn-lazy-css', href);
      link.onload = function () { cssLoaded[href] = true; resolve(); };
      link.onerror = function () { resolve(); };
      document.head.appendChild(link);
    });
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var existing = document.querySelector('script[data-lpn-lazy-src="' + src + '"]');
      if (existing) {
        if (existing.getAttribute('data-lpn-loaded') === '1') { resolve(); return; }
        existing.addEventListener('load', function () { resolve(); });
        existing.addEventListener('error', function () { reject(new Error('Lỗi nạp module: ' + src)); });
        return;
      }
      var s = document.createElement('script');
      s.src = src;
      s.async = false;
      s.setAttribute('data-lpn-lazy-src', src);
      s.onload = function () {
        s.setAttribute('data-lpn-loaded', '1');
        resolve();
      };
      s.onerror = function () {
        if (s.parentNode) s.parentNode.removeChild(s);
        reject(new Error('Lỗi nạp module cục bộ: ' + src));
      };
      document.body.appendChild(s);
    });
  }

  function load(name) {
    var spec = MODULES[name];
    if (!spec) return Promise.reject(new Error('Không rõ module lazy: ' + name));
    if (spec.check && spec.check()) return Promise.resolve(name);
    if (inFlight[name]) return inFlight[name];

    var depPromise = (spec.deps && spec.deps.length)
      ? loadMany(spec.deps)
      : Promise.resolve();

    var p = depPromise.then(function () {
      var cssP = (spec.css && spec.css.length)
        ? Promise.all(spec.css.map(loadCss))
        : Promise.resolve();
      return cssP.then(function () {
        var seq = Promise.resolve();
        (spec.scripts || []).forEach(function (src) {
          seq = seq.then(function () { return loadScript(src); });
        });
        return seq;
      });
    }).then(function () {
      return name;
    }).catch(function (err) {
      delete inFlight[name];
      throw err;
    });

    inFlight[name] = p;
    return p;
  }

  function loadMany(names) {
    if (!Array.isArray(names) || !names.length) return Promise.resolve([]);
    return Promise.all(names.map(load));
  }

  function scheduleIdle(names, delayMs) {
    var run = function () {
      setTimeout(function () {
        var trigger = function () {
          loadMany(names).catch(function () {});
        };
        if (typeof root.requestIdleCallback === 'function') {
          root.requestIdleCallback(trigger, { timeout: 2500 });
        } else {
          setTimeout(trigger, 400);
        }
      }, delayMs || 2000);
    };
    if (document.readyState === 'complete') run();
    else root.addEventListener('load', run, { once: true });
  }

  root.LPN_LOADER = {
    MODULES: MODULES,
    load: load,
    loadMany: loadMany,
    scheduleIdle: scheduleIdle,
    isLoaded: function (name) {
      var spec = MODULES[name];
      return !!(spec && spec.check && spec.check());
    }
  };

  // Lightweight proxy stub so paged File.slice() capability is discoverable before parsing mbtiles-reader.js
  if (!root.LPN_MBTILES) {
    root.LPN_MBTILES = {
      __lazy: true,
      openMbTilesFile: function (file) {
        return load('mbtiles').then(function () {
          return root.LPN_MBTILES.openMbTilesFile(file);
        });
      },
      openMbTiles: function () {
        throw new Error('Gọi LPN_LOADER.load("mbtiles") trước khi dùng openMbTiles đồng bộ.');
      }
    };
  }
}(typeof self !== 'undefined' ? self : this));
