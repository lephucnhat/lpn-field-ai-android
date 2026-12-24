/* LPN Field AI — Client-side GIS & EUDR Topology Engine (UMD: Browser + Node) */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(null);
  } else {
    root.LPN_GIS = factory(root.turf);
  }
}(typeof self !== 'undefined' ? self : this, function (globalTurf) {
  'use strict';

  function getTurf(injected) {
    if (injected) return injected;
    if (globalTurf) return globalTurf;
    if (typeof window !== 'undefined' && window.turf) return window.turf;
    throw new Error('Turf.js library not loaded');
  }

  function safeIntersect(t, polyA, polyB) {
    try {
      // Turf v7 accepts FeatureCollection([a, b])
      if (typeof t.featureCollection === 'function') {
        var fc = t.featureCollection([polyA, polyB]);
        var resV7 = t.intersect(fc);
        if (resV7 !== undefined) return resV7;
      }
    } catch (_e1) {
      // Fallback to Turf v6 signature intersect(a, b)
      try {
        return t.intersect(polyA, polyB);
      } catch (_e2) {
        return null;
      }
    }
    return null;
  }

  function bboxesOverlap(a, b) {
    return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
  }

  function ensureClosedRing(coords) {
    if (!Array.isArray(coords) || coords.length < 3) return coords;
    var ring = coords.map(function (c) {
      return [Number(c[0].toFixed(6)), Number(c[1].toFixed(6))];
    });
    var first = ring[0];
    var last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      ring.push([first[0], first[1]]);
    }
    return ring;
  }

  function analyzeGeometry(feature, allFeatures, turfOverride) {
    var t = getTurf(turfOverride);
    var result = {
      type: feature && feature.geometry ? feature.geometry.type : 'Unknown',
      areaM2: 0,
      areaHa: 0,
      perimeterM: 0,
      lengthM: 0,
      lengthKm: 0,
      vertexCount: 0,
      centroid: null,
      selfIntersecting: false,
      kinkCount: 0,
      overlaps: [],
      issues: []
    };

    if (!feature || !feature.geometry) {
      result.issues.push('Thiếu dữ liệu hình học.');
      return result;
    }

    var geom = feature.geometry;
    var fid = feature.id || (feature.properties && feature.properties.id) || null;

    if (geom.type === 'Point') {
      var pt = geom.coordinates;
      result.vertexCount = 1;
      result.centroid = [pt[0], pt[1]];
      return result;
    }

    if (geom.type === 'LineString') {
      var lineCoords = geom.coordinates || [];
      result.vertexCount = lineCoords.length;
      if (lineCoords.length < 2) {
        result.issues.push('Tuyến cần ít nhất 2 điểm.');
        return result;
      }
      result.lengthM = t.length(feature, { units: 'meters' });
      result.lengthKm = result.lengthM / 1000;
      try {
        var c = t.centroid(feature);
        result.centroid = c.geometry.coordinates;
      } catch (_e) {
        result.centroid = lineCoords[0];
      }
      return result;
    }

    if (geom.type === 'Polygon') {
      var ring = (geom.coordinates && geom.coordinates[0]) ? geom.coordinates[0] : [];
      result.vertexCount = Math.max(0, ring.length - 1);
      if (ring.length < 4) {
        result.issues.push('Vùng (Polygon) cần ít nhất 3 đỉnh khác nhau để khép kín.');
        return result;
      }
      var f = ring[0];
      var l = ring[ring.length - 1];
      if (f[0] !== l[0] || f[1] !== l[1]) {
        result.issues.push('Vòng ngoài Polygon chưa khép kín.');
      }

      try {
        result.areaM2 = t.area(feature);
        result.areaHa = result.areaM2 / 10000;
      } catch (_eA) {
        result.issues.push('Không tính được diện tích Polygon.');
      }

      try {
        var line = t.polygonToLine(feature);
        result.perimeterM = t.length(line, { units: 'meters' });
      } catch (_eP) {
        result.perimeterM = 0;
      }

      try {
        var cen = t.centroid(feature);
        result.centroid = cen.geometry.coordinates;
      } catch (_eC) {
        result.centroid = ring[0];
      }

      if (result.areaM2 > 0 && result.areaM2 < 10) {
        result.issues.push('Lô đất siêu nhỏ (< 10 m²), cần kiểm tra lại đỉnh đo (chuẩn EUDR).');
      }

      try {
        var kinks = t.kinks(feature);
        if (kinks && Array.isArray(kinks.features) && kinks.features.length > 0) {
          result.selfIntersecting = true;
          result.kinkCount = kinks.features.length;
          result.issues.push('Lỗi EUDR: Ranh lô tự cắt chính nó (' + kinks.features.length + ' điểm giao cắt).');
        }
      } catch (_eK) {
        // Ignore kinks crash on degenerate geometries
      }

      if (Array.isArray(allFeatures) && allFeatures.length > 0 && !result.selfIntersecting) {
        var bboxA;
        try {
          bboxA = t.bbox(feature);
        } catch (_eb) {
          bboxA = null;
        }
        if (bboxA) {
          for (var i = 0; i < allFeatures.length; i++) {
            var other = allFeatures[i];
            if (!other || !other.geometry || other.geometry.type !== 'Polygon') continue;
            var oid = other.id || (other.properties && other.properties.id) || null;
            if (fid && oid && fid === oid) continue;
            if (other === feature) continue;
            try {
              var bboxB = t.bbox(other);
              if (!bboxesOverlap(bboxA, bboxB)) continue;
              var inter = safeIntersect(t, feature, other);
              if (inter && inter.geometry) {
                var interArea = t.area(inter);
                if (interArea >= 1.0) {
                  var otherName = (other.properties && other.properties.name) || oid || ('Lô #' + (i + 1));
                  result.overlaps.push({
                    id: oid,
                    name: otherName,
                    overlapM2: interArea
                  });
                  result.issues.push(
                    'Chồng lấn ranh với "' + otherName + '" (~' + interArea.toFixed(1) + ' m²).'
                  );
                }
              }
            } catch (_eO) {
              // Skip invalid peer polygon safely
            }
          }
        }
      }
    }

    return result;
  }

  function trackPointsToLine(points, turfOverride) {
    var t = getTurf(turfOverride);
    var cleaned = filterTrackPoints(points, 1.0, t);
    if (cleaned.length < 2) return null;
    return {
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: cleaned.map(function (p) { return [Number(p.lon.toFixed(6)), Number(p.lat.toFixed(6))]; })
      },
      properties: {}
    };
  }

  function trackPointsToPolygon(points, turfOverride) {
    var t = getTurf(turfOverride);
    var cleaned = filterTrackPoints(points, 1.0, t);
    if (cleaned.length < 3) return null;
    var ring = ensureClosedRing(cleaned.map(function (p) { return [p.lon, p.lat]; }));
    return {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [ring]
      },
      properties: {}
    };
  }

  function filterTrackPoints(points, minMeters, turfOverride) {
    var t = getTurf(turfOverride);
    if (!Array.isArray(points) || points.length === 0) return [];
    var out = [points[0]];
    for (var i = 1; i < points.length; i++) {
      var prev = out[out.length - 1];
      var cur = points[i];
      var d = t.distance([prev.lon, prev.lat], [cur.lon, cur.lat], { units: 'meters' });
      if (d >= (minMeters || 1.0)) {
        out.push(cur);
      }
    }
    return out;
  }

  function auditDataset(features, turfOverride) {
    var t = getTurf(turfOverride);
    var list = Array.isArray(features) ? features : [];
    var report = {
      totalCount: list.length,
      pointCount: 0,
      lineCount: 0,
      polygonCount: 0,
      totalAreaM2: 0,
      totalAreaHa: 0,
      totalLengthM: 0,
      selfIntersections: [],
      overlaps: [],
      gpsOutliers: [],
      poorAccuracyItems: [],
      missingInfoItems: [],
      score: 100
    };
    if (list.length === 0) return report;

    var centroids = [];
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      var props = f.properties || {};
      var label = props.name || ('Đối tượng #' + (i + 1));
      var metrics = analyzeGeometry(f, list, t);
      if (metrics.type === 'Point') report.pointCount++;
      else if (metrics.type === 'LineString') {
        report.lineCount++;
        report.totalLengthM += metrics.lengthM;
      } else if (metrics.type === 'Polygon') {
        report.polygonCount++;
        report.totalAreaM2 += metrics.areaM2;
        report.totalAreaHa += metrics.areaHa;
      }
      if (metrics.selfIntersecting) {
        report.selfIntersections.push({ id: f.id, name: label, kinks: metrics.kinkCount });
      }
      if (metrics.overlaps && metrics.overlaps.length > 0) {
        metrics.overlaps.forEach(function (ov) {
          var pairKey = [label, ov.name].sort().join(' ↔ ');
          var exists = report.overlaps.some(function (x) { return x.pairKey === pairKey; });
          if (!exists) {
            report.overlaps.push({ pairKey: pairKey, a: label, b: ov.name, overlapM2: ov.overlapM2 });
          }
        });
      }
      if (typeof props.gpsAccuracy === 'number' && props.gpsAccuracy > 15) {
        report.poorAccuracyItems.push({ id: f.id, name: label, accuracy: props.gpsAccuracy });
      }
      if (!props.name || !props.category || (!props.species && !props.notes)) {
        report.missingInfoItems.push({ id: f.id, name: label });
      }
      if (metrics.centroid) {
        centroids.push({ id: f.id, name: label, coord: metrics.centroid });
      }
    }

    // Check GPS spatial outliers (> 25 km from dataset median centroid)
    if (centroids.length >= 3) {
      var lons = centroids.map(function (c) { return c.coord[0]; }).sort(function (a, b) { return a - b; });
      var lats = centroids.map(function (c) { return c.coord[1]; }).sort(function (a, b) { return a - b; });
      var mid = Math.floor(centroids.length / 2);
      var med = [lons[mid], lats[mid]];
      centroids.forEach(function (c) {
        var distKm = t.distance(med, c.coord, { units: 'kilometers' });
        if (distKm > 25) {
          report.gpsOutliers.push({ id: c.id, name: c.name, distanceKm: Number(distKm.toFixed(2)) });
        }
      });
    }

    var penalty = report.selfIntersections.length * 18 +
      report.overlaps.length * 15 +
      report.gpsOutliers.length * 12 +
      report.poorAccuracyItems.length * 5 +
      report.missingInfoItems.length * 3;
    report.score = Math.max(0, Math.min(100, 100 - penalty));
    return report;
  }

  function parseKmlToGeoJson(kmlText) {
    var features = [];
    var pmRegex = /<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/gi;
    var match;
    var idx = 0;
    while ((match = pmRegex.exec(kmlText)) !== null) {
      idx++;
      var block = match[1];
      var nameM = block.match(/<name[^>]*>([\s\S]*?)<\/name>/i);
      var descM = block.match(/<description[^>]*>([\s\S]*?)<\/description>/i);
      var coordM = block.match(/<coordinates[^>]*>([\s\S]*?)<\/coordinates>/i);
      if (!coordM) continue;
      var rawCoords = coordM[1].trim().split(/\s+/).map(function (token) {
        var parts = token.split(',');
        var lon = parseFloat(parts[0]);
        var lat = parseFloat(parts[1]);
        if (isNaN(lon) || isNaN(lat)) return null;
        return [lon, lat];
      }).filter(Boolean);
      if (rawCoords.length === 0) continue;
      var name = nameM ? nameM[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').trim() : ('KML #' + idx);
      var desc = descM ? descM[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').trim() : '';
      var geom;
      if (/<Polygon\b/i.test(block) && rawCoords.length >= 3) {
        geom = { type: 'Polygon', coordinates: [ensureClosedRing(rawCoords)] };
      } else if (/<LineString\b/i.test(block) && rawCoords.length >= 2) {
        geom = { type: 'LineString', coordinates: rawCoords };
      } else {
        geom = { type: 'Point', coordinates: rawCoords[0] };
      }
      features.push({
        type: 'Feature',
        id: 'kml_' + Date.now() + '_' + idx,
        geometry: geom,
        properties: { name: name, notes: desc, category: 'Nhập từ KML', source: 'kml' }
      });
    }
    return { type: 'FeatureCollection', features: features };
  }

  function parseGpxToGeoJson(gpxText) {
    var features = [];
    var idx = 0;
    var wptRegex = /<wpt\b[^>]*lat="([^"]+)"[^>]*lon="([^"]+)"[^>]*>([\s\S]*?)<\/wpt>/gi;
    var m;
    while ((m = wptRegex.exec(gpxText)) !== null) {
      idx++;
      var nameM = m[3].match(/<name>([\s\S]*?)<\/name>/i);
      var descM = m[3].match(/<desc>([\s\S]*?)<\/desc>/i);
      features.push({
        type: 'Feature',
        id: 'gpx_wpt_' + Date.now() + '_' + idx,
        geometry: { type: 'Point', coordinates: [parseFloat(m[2]), parseFloat(m[1])] },
        properties: { name: nameM ? nameM[1].trim() : ('Điểm GPX #' + idx), notes: descM ? descM[1].trim() : '', category: 'Nhập từ GPX' }
      });
    }
    var trkRegex = /<trk\b[^>]*>([\s\S]*?)<\/trk>/gi;
    while ((m = trkRegex.exec(gpxText)) !== null) {
      idx++;
      var tNameM = m[1].match(/<name>([\s\S]*?)<\/name>/i);
      var pts = [];
      var ptRegex = /<trkpt\b[^>]*lat="([^"]+)"[^>]*lon="([^"]+)"/gi;
      var pm;
      while ((pm = ptRegex.exec(m[1])) !== null) {
        pts.push([parseFloat(pm[2]), parseFloat(pm[1])]);
      }
      if (pts.length >= 2) {
        features.push({
          type: 'Feature',
          id: 'gpx_trk_' + Date.now() + '_' + idx,
          geometry: { type: 'LineString', coordinates: pts },
          properties: { name: tNameM ? tNameM[1].trim() : ('Tuyến GPX #' + idx), category: 'Nhập từ GPX' }
        });
      }
    }
    return { type: 'FeatureCollection', features: features };
  }

  function mergePolygons(polyA, polyB, turfOverride) {
    var t = getTurf(turfOverride);
    try {
      if (typeof t.featureCollection === 'function') {
        var u7 = t.union(t.featureCollection([polyA, polyB]));
        if (u7) return u7;
      }
    } catch (_e1) {
      try {
        return t.union(polyA, polyB);
      } catch (_e2) {
        return null;
      }
    }
    return null;
  }

  // Split polygon into two halves along a cutting line using thin cutter buffer + difference
  function splitPolygonByLine(polygonFeature, lineFeature, turfOverride) {
    var t = getTurf(turfOverride);
    try {
      var cutter = t.buffer(lineFeature, 0.2, { units: 'meters' });
      var diff = null;
      try {
        diff = t.difference(t.featureCollection([polygonFeature, cutter]));
      } catch (_e1) {
        diff = t.difference(polygonFeature, cutter);
      }
      if (!diff || !diff.geometry) return [];
      if (diff.geometry.type === 'Polygon') return [diff];
      if (diff.geometry.type === 'MultiPolygon') {
        return diff.geometry.coordinates.map(function (coords, i) {
          return {
            type: 'Feature',
            id: (polygonFeature.id || 'split') + '_p' + (i + 1),
            geometry: { type: 'Polygon', coordinates: coords },
            properties: Object.assign({}, polygonFeature.properties || {}, {
              name: ((polygonFeature.properties && polygonFeature.properties.name) || 'Lô rừng') + ' (Phần ' + (i + 1) + ')'
            })
          };
        });
      }
    } catch (_e) {
      return [];
    }
    return [];
  }

  function validateEudrDataset(features, turfOverride) {
    var t = getTurf(turfOverride);
    var list = Array.isArray(features) ? features : [];
    var audit = auditDataset(list, t);
    var eudrErrors = [];
    var eudrWarnings = [];
    var eligibleCount = 0;

    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      var p = f.properties || {};
      var label = p.name || ('Lô #' + (i + 1));
      var gType = f.geometry ? f.geometry.type : 'Unknown';
      var areaHa = (p.metrics && p.metrics.areaHa) || 0;
      if (gType === 'Polygon' && !areaHa) {
        try { areaHa = t.area(f) / 10000; } catch (_ea) { areaHa = 0; }
      }
      if (gType === 'Point') {
        if (Number(p.declaredAreaHa || 0) >= 4.0) {
          eudrErrors.push(label + ': Diện tích >= 4 ha BẮT BUỘC phải là vùng khép kín (Polygon), không được chỉ lưu Điểm (EU 2023/1115).');
        } else {
          eligibleCount++;
          eudrWarnings.push(label + ': Điểm đơn hợp lệ cho lô < 4 ha (khuyến nghị đo ranh Polygon nếu gần 4 ha).');
        }
      } else if (gType === 'Polygon') {
        var m = analyzeGeometry(f, list, t);
        if (m.selfIntersecting) {
          eudrErrors.push(label + ': Ranh lô tự cắt (' + m.kinkCount + ' điểm) — không đạt EUDR.');
        } else if (m.overlaps.length > 0) {
          eudrErrors.push(label + ': Chồng lấn ranh với ' + m.overlaps.map(function (o) { return o.name; }).join(', ') + ' — không đạt EUDR.');
        } else {
          eligibleCount++;
        }
        if (areaHa >= 4.0) {
          // Verified >= 4ha polygon
        } else if (areaHa > 0 && areaHa < 0.01) {
          eudrWarnings.push(label + ': Lô < 100 m², kiểm tra lại ranh đo.');
        }
      }
    }
    return {
      compliant: eudrErrors.length === 0,
      eligibleCount: eligibleCount,
      eudrErrors: eudrErrors,
      eudrWarnings: eudrWarnings,
      audit: audit
    };
  }

  // ===== U13: EUDR RFC 7946 Right-Hand Rule (Exterior CCW, Holes CW, Dedupe < 0.5m, 6-dec) =====
  function signedRingArea(ring) {
    if (!Array.isArray(ring) || ring.length < 3) return 0;
    var sum = 0;
    for (var i = 0; i < ring.length - 1; i++) {
      sum += (ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]);
    }
    return sum / 2;
  }

  function cleanAndOrientRing(ring, wantCcw, minMeters) {
    if (!Array.isArray(ring) || ring.length < 4) return ring;
    var minD = (minMeters === undefined || minMeters === null) ? 0.5 : minMeters;
    var out = [[Number(ring[0][0].toFixed(6)), Number(ring[0][1].toFixed(6))]];
    for (var i = 1; i < ring.length - 1; i++) {
      var prev = out[out.length - 1];
      var cur = [Number(ring[i][0].toFixed(6)), Number(ring[i][1].toFixed(6))];
      var dx = (cur[0] - prev[0]) * 106000;
      var dy = (cur[1] - prev[1]) * 111000;
      if (Math.sqrt(dx * dx + dy * dy) >= minD) out.push(cur);
    }
    out.push([out[0][0], out[0][1]]);
    if (out.length < 4) return ring;
    var area = signedRingArea(out);
    if (wantCcw && area < 0) out.reverse();
    if (!wantCcw && area > 0) out.reverse();
    return out;
  }

  function normalizePolygonEudrRfc7946(feature) {
    if (!feature || !feature.geometry || feature.geometry.type !== 'Polygon') return feature;
    var rings = feature.geometry.coordinates || [];
    var normRings = rings.map(function (ring, idx) {
      return cleanAndOrientRing(ring, idx === 0, 0.5);
    });
    return Object.assign({}, feature, {
      geometry: { type: 'Polygon', coordinates: normRings }
    });
  }

  function fastBbox(feature) {
    if (!feature || !feature.geometry) return null;
    var g = feature.geometry;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    function visit(c) {
      if (!c) return;
      if (typeof c[0] === 'number' && typeof c[1] === 'number') {
        if (c[0] < minX) minX = c[0];
        if (c[0] > maxX) maxX = c[0];
        if (c[1] < minY) minY = c[1];
        if (c[1] > maxY) maxY = c[1];
      } else if (Array.isArray(c)) {
        for (var i = 0; i < c.length; i++) visit(c[i]);
      }
    }
    visit(g.coordinates);
    if (!isFinite(minX)) return null;
    return [minX, minY, maxX, maxY];
  }

  function fastPolygonMetrics(ring) {
    // Equirectangular local projection (fast O(V), accurate <0.1% for forestry lots)
    if (!Array.isArray(ring) || ring.length < 4) {
      return { areaM2: 0, areaHa: 0, perimeterM: 0, centroid: null, vertexCount: 0 };
    }
    var n = ring.length;
    var latSum = 0, lonSum = 0;
    for (var i = 0; i < n - 1; i++) { lonSum += ring[i][0]; latSum += ring[i][1]; }
    var cLon = lonSum / (n - 1);
    var cLat = latSum / (n - 1);
    var mLat = 111132.92;
    var mLon = 111412.84 * Math.cos(cLat * Math.PI / 180);
    var area = 0, perim = 0;
    for (var j = 0; j < n - 1; j++) {
      var x1 = (ring[j][0] - cLon) * mLon;
      var y1 = (ring[j][1] - cLat) * mLat;
      var x2 = (ring[j + 1][0] - cLon) * mLon;
      var y2 = (ring[j + 1][1] - cLat) * mLat;
      area += (x1 * y2 - x2 * y1);
      var dx = x2 - x1, dy = y2 - y1;
      perim += Math.sqrt(dx * dx + dy * dy);
    }
    var areaM2 = Math.abs(area) * 0.5;
    return {
      areaM2: areaM2,
      areaHa: areaM2 / 10000,
      perimeterM: perim,
      centroid: [cLon, cLat],
      vertexCount: n - 1
    };
  }

  function recomputeTopologyBulk(features, vn2000Lib, lon0, k0) {
    // O(N) fast pass for large field datasets (> 200 lots) to avoid O(N^2) mobile freeze
    var minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
    for (var i = 0; i < features.length; i++) {
      var f = features[i];
      if (!f || !f.geometry) continue;
      var bb = fastBbox(f);
      if (!bb) continue;
      f._bbox = bb;
      if (bb[0] < minLon) minLon = bb[0];
      if (bb[1] < minLat) minLat = bb[1];
      if (bb[2] > maxLon) maxLon = bb[2];
      if (bb[3] > maxLat) maxLat = bb[3];

      f.properties = f.properties || {};
      var g = f.geometry;
      var m = { areaM2: 0, areaHa: 0, perimeterM: 0, lengthM: 0, lengthKm: 0, vertexCount: 0 };
      var cen = null;
      if (g.type === 'Point') {
        m.vertexCount = 1;
        cen = [g.coordinates[0], g.coordinates[1]];
      } else if (g.type === 'Polygon') {
        var ring = (g.coordinates && g.coordinates[0]) || [];
        var pm = fastPolygonMetrics(ring);
        m.areaM2 = pm.areaM2; m.areaHa = pm.areaHa; m.perimeterM = pm.perimeterM; m.vertexCount = pm.vertexCount;
        cen = pm.centroid;
      } else if (g.type === 'LineString') {
        var coords = g.coordinates || [];
        m.vertexCount = coords.length;
        var lenM = 0;
        for (var j = 1; j < coords.length; j++) {
          var latMid = (coords[j - 1][1] + coords[j][1]) * 0.5 * Math.PI / 180;
          var dxL = (coords[j][0] - coords[j - 1][0]) * 111412.84 * Math.cos(latMid);
          var dyL = (coords[j][1] - coords[j - 1][1]) * 111132.92;
          lenM += Math.sqrt(dxL * dxL + dyL * dyL);
        }
        m.lengthM = lenM; m.lengthKm = lenM / 1000;
        cen = coords[0] || null;
      } else {
        cen = [(bb[0] + bb[2]) * 0.5, (bb[1] + bb[3]) * 0.5];
      }
      f.properties.metrics = m;
      f.properties.topologyIssues = f.properties.topologyIssues || [];
      if (cen && vn2000Lib && vn2000Lib.wgs84ToVn2000) {
        f.properties.vn2000 = vn2000Lib.wgs84ToVn2000(cen[1], cen[0], lon0, k0);
      }
    }
    return isFinite(minLon) ? [minLon, minLat, maxLon, maxLat] : null;
  }

  return {
    signedRingArea: signedRingArea,
    normalizePolygonEudrRfc7946: normalizePolygonEudrRfc7946,
    analyzeGeometry: analyzeGeometry,
    fastBbox: fastBbox,
    recomputeTopologyBulk: recomputeTopologyBulk,
    trackPointsToLine: trackPointsToLine,
    trackPointsToPolygon: trackPointsToPolygon,
    filterTrackPoints: filterTrackPoints,
    auditDataset: auditDataset,
    mergePolygons: mergePolygons,
    splitPolygonByLine: splitPolygonByLine,
    validateEudrDataset: validateEudrDataset,
    ensureClosedRing: ensureClosedRing,
    parseKmlToGeoJson: parseKmlToGeoJson,
    parseGpxToGeoJson: parseGpxToGeoJson
  };
}));
