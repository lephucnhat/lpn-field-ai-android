/* LPN Field AI V02 — Offline ESRI Shapefile (.zip) Loader with Auto VN-2000 Detection (UMD) */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(null, null);
  } else {
    root.LPN_SHP = factory(root.shp, root.LPN_VN2000);
  }
}(typeof self !== 'undefined' ? self : this, function (globalShp, globalVn2000) {
  'use strict';

  function mapCoordsRecursive(coords, fn) {
    if (!Array.isArray(coords)) return coords;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      return fn(coords[0], coords[1]);
    }
    return coords.map(function (c) { return mapCoordsRecursive(c, fn); });
  }

  function findFirstCoord(coords) {
    if (!Array.isArray(coords) || coords.length === 0) return null;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') return coords;
    return findFirstCoord(coords[0]);
  }

  function detectCrsFromCoords(features) {
    for (var i = 0; i < features.length; i++) {
      var g = features[i] && features[i].geometry;
      if (!g || !g.coordinates) continue;
      var pt = findFirstCoord(g.coordinates);
      if (pt) {
        if (Math.abs(pt[0]) > 180 || Math.abs(pt[1]) > 90) {
          return 'VN-2000';
        }
        return 'WGS-84';
      }
    }
    return 'WGS-84';
  }

  function extractCentralMeridian(prjText, fallbackLon0) {
    if (!prjText) return fallbackLon0;
    var m = String(prjText).match(/central_meridian["'\s,]+([0-9.]+)/i);
    if (m) {
      var val = parseFloat(m[1]);
      if (!isNaN(val) && val >= 100 && val <= 112) return val;
    }
    return fallbackLon0;
  }

  function reprojectFeatureCollectionIfNeeded(fc, lon0, k0, prjText, vnLib) {
    var vn = vnLib || globalVn2000 || (typeof window !== 'undefined' ? window.LPN_VN2000 : null);
    var features = Array.isArray(fc && fc.features) ? fc.features : [];
    var detected = detectCrsFromCoords(features);
    var cm = extractCentralMeridian(prjText, (lon0 === undefined ? 106.25 : lon0));
    var scale = (k0 === undefined || k0 === null) ? 0.9999 : k0;

    if (detected === 'VN-2000' && vn) {
      features = features.map(function (f) {
        if (!f || !f.geometry) return f;
        var props = Object.assign({}, f.properties || {}, {
          detectedCrs: 'VN-2000',
          sourceLon0: cm,
          source: 'shapefile'
        });
        return {
          type: 'Feature',
          id: f.id,
          geometry: {
            type: f.geometry.type,
            coordinates: mapCoordsRecursive(f.geometry.coordinates, function (x, y) {
              var wgs = vn.vn2000ToWgs84(x, y, cm, scale);
              return [Number(wgs.lon.toFixed(6)), Number(wgs.lat.toFixed(6))];
            })
          },
          properties: props
        };
      });
    } else {
      features = features.map(function (f) {
        if (!f || !f.geometry) return f;
        return {
          type: 'Feature',
          id: f.id,
          geometry: f.geometry,
          properties: Object.assign({}, f.properties || {}, {
            detectedCrs: 'WGS-84',
            source: 'shapefile'
          })
        };
      });
    }
    return {
      type: 'FeatureCollection',
      detectedCrs: detected,
      centralMeridian: cm,
      features: features
    };
  }

  function loadZipBuffer(arrayBuffer, options) {
    var opts = options || {};
    var shpFn = opts.shpLib || globalShp || (typeof window !== 'undefined' ? window.shp : null);
    var vn = opts.vnLib || globalVn2000 || (typeof window !== 'undefined' ? window.LPN_VN2000 : null);
    if (!shpFn) return Promise.reject(new Error('Thư viện shapefile-js (shp) chưa được nạp'));

    return Promise.resolve(shpFn(arrayBuffer)).then(function (parsed) {
      var list = Array.isArray(parsed) ? parsed : [parsed];
      var merged = [];
      var lastCrs = 'WGS-84';
      var lastCm = opts.lon0 || 106.25;
      list.forEach(function (fc) {
        if (!fc || !Array.isArray(fc.features)) return;
        var norm = reprojectFeatureCollectionIfNeeded(fc, opts.lon0, opts.k0, opts.prjText, vn);
        lastCrs = norm.detectedCrs;
        lastCm = norm.centralMeridian;
        merged = merged.concat(norm.features);
      });
      return {
        type: 'FeatureCollection',
        detectedCrs: lastCrs,
        centralMeridian: lastCm,
        features: merged
      };
    });
  }

  return {
    loadZipBuffer: loadZipBuffer,
    reprojectFeatureCollectionIfNeeded: reprojectFeatureCollectionIfNeeded,
    detectCrsFromCoords: detectCrsFromCoords,
    extractCentralMeridian: extractCentralMeridian
  };
}));
