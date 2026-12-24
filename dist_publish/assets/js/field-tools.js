/* LPN Field AI V10 — Offline Field Tools Suite (UMD: Browser + Node, 0 CDN)
 * Implements real production code for:
 * - U03: Horn 3x3 DEM slope (%) & aspect + landslide risk classification
 * - U05: Elevation Profile along patrol route + Canvas chart renderer
 * - U06: Two-station compass bearing triangulation (fire/landslide spotting)
 * - U09: Go-To Waypoint vector to VN-2000 monument (distance, azimuth, VN compass dir)
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LPN_TOOLS = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VN_DIRS = ['Bắc', 'Đông Bắc', 'Đông', 'Đông Nam', 'Nam', 'Tây Nam', 'Tây', 'Tây Bắc'];

  function compassLabel(deg) {
    var d = ((Number(deg) || 0) % 360 + 360) % 360;
    return VN_DIRS[Math.round(d / 45) % 8];
  }

  function haversineMeters(lat1, lon1, lat2, lon2) {
    var R = 6371008.8;
    var tr = Math.PI / 180;
    var dLat = (lat2 - lat1) * tr;
    var dLon = (lon2 - lon1) * tr;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * tr) * Math.cos(lat2 * tr) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  // ===== U03: Horn's 3x3 Slope & Aspect (DEM) =====
  // grid3x3: [[NW, N, NE], [W, C, E], [SW, S, SE]] (meters), cellSizeM > 0
  function calcHornSlopeAspect(grid3x3, cellSizeM) {
    if (!Array.isArray(grid3x3) || grid3x3.length !== 3) {
      throw new Error('Lưới DEM phải có kích thước đúng 3×3.');
    }
    var cell = Math.max(0.1, Number(cellSizeM) || 10);
    var g = grid3x3;
    var dzdx = ((g[0][2] + 2 * g[1][2] + g[2][2]) - (g[0][0] + 2 * g[1][0] + g[2][0])) / (8 * cell);
    var dzdy = ((g[2][0] + 2 * g[2][1] + g[2][2]) - (g[0][0] + 2 * g[0][1] + g[0][2])) / (8 * cell);

    var mag = Math.sqrt(dzdx * dzdx + dzdy * dzdy);
    var slopePct = mag * 100;
    var slopeDeg = Math.atan(mag) * (180 / Math.PI);

    // Downhill direction: gx = -dzdx (east), gy = +dzdy (north)
    var aspectDeg = mag < 1e-9 ? 0 : ((Math.atan2(-dzdx, dzdy) * 180 / Math.PI) + 360) % 360;
    var aspectLabel = mag < 1e-9 ? 'Bằng phẳng' : compassLabel(aspectDeg);

    var landslideRisk = 'Thấp';
    if (slopePct > 45) landslideRisk = 'Rất cao (nguy cơ sạt lở)';
    else if (slopePct > 35) landslideRisk = 'Cao (cảnh báo sạt lở)';
    else if (slopePct > 20) landslideRisk = 'Trung bình';

    return {
      slopeDeg: Number(slopeDeg.toFixed(2)),
      slopePct: Number(slopePct.toFixed(2)),
      aspectDeg: Number(aspectDeg.toFixed(1)),
      aspectLabel: aspectLabel,
      landslideRisk: landslideRisk
    };
  }

  function calcSegmentSlope(p1, p2) {
    var d = haversineMeters(p1.lat, p1.lon, p2.lat, p2.lon);
    if (d < 0.01) return 0;
    var dz = (Number(p2.alt) || 0) - (Number(p1.alt) || 0);
    return (dz / d) * 100;
  }

  // ===== U05: Elevation Profile & Canvas Chart =====
  function buildElevationProfile(points) {
    var list = Array.isArray(points) ? points.filter(function (p) {
      return p && typeof p.lat === 'number' && typeof p.lon === 'number' && typeof p.alt === 'number' && !isNaN(p.alt);
    }) : [];
    if (!list.length) {
      return { samples: [], totalDistM: 0, minAltM: 0, maxAltM: 0, ascentM: 0, descentM: 0, maxGradePct: 0 };
    }
    var cumDist = 0;
    var minAlt = list[0].alt;
    var maxAlt = list[0].alt;
    var ascent = 0;
    var descent = 0;
    var maxGrade = 0;
    var samples = [{ distM: 0, altM: Number(list[0].alt.toFixed(1)), gradePct: 0 }];

    for (var i = 1; i < list.length; i++) {
      var prev = list[i - 1];
      var cur = list[i];
      var seg = haversineMeters(prev.lat, prev.lon, cur.lat, cur.lon);
      var dz = cur.alt - prev.alt;
      cumDist += seg;
      if (dz > 0) ascent += dz;
      else descent += Math.abs(dz);
      var grade = seg >= 0.5 ? (Math.abs(dz) / seg) * 100 : 0;
      if (grade > maxGrade) maxGrade = grade;
      if (cur.alt < minAlt) minAlt = cur.alt;
      if (cur.alt > maxAlt) maxAlt = cur.alt;
      samples.push({ distM: Number(cumDist.toFixed(1)), altM: Number(cur.alt.toFixed(1)), gradePct: Number(grade.toFixed(1)) });
    }
    return {
      samples: samples,
      totalDistM: Number(cumDist.toFixed(1)),
      minAltM: Number(minAlt.toFixed(1)),
      maxAltM: Number(maxAlt.toFixed(1)),
      ascentM: Number(ascent.toFixed(1)),
      descentM: Number(descent.toFixed(1)),
      maxGradePct: Number(maxGrade.toFixed(1))
    };
  }

  function renderElevationChart(canvasEl, profile, theme) {
    if (!canvasEl || !canvasEl.getContext || !profile || !Array.isArray(profile.samples) || profile.samples.length < 2) return;
    var ctx = canvasEl.getContext('2d');
    var w = canvasEl.width = canvasEl.clientWidth || 560;
    var h = canvasEl.height = 180;
    var isDark = theme === 'dark';
    var bg = isDark ? '#12221d' : (theme === 'warm-sepia' ? '#fffdf7' : '#ffffff');
    var ink = isDark ? '#e2e8f0' : '#0f172a';
    var stroke = isDark ? '#34d399' : '#047857';
    var fill = isDark ? 'rgba(52,211,153,0.18)' : 'rgba(16,185,129,0.22)';
    var grid = isDark ? '#26443a' : '#cbd5e1';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    var padL = 44, padR = 14, padT = 22, padB = 28;
    var pw = w - padL - padR;
    var ph = h - padT - padB;
    var maxDist = Math.max(1, profile.totalDistM);
    var minA = profile.minAltM;
    var spanA = Math.max(5, profile.maxAltM - minA);

    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, padT);
    ctx.lineTo(padL, h - padB);
    ctx.lineTo(w - padR, h - padB);
    ctx.stroke();

    ctx.beginPath();
    profile.samples.forEach(function (s, idx) {
      var x = padL + (s.distM / maxDist) * pw;
      var y = h - padB - ((s.altM - minA) / spanA) * ph;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = stroke;
    ctx.stroke();

    ctx.lineTo(padL + pw, h - padB);
    ctx.lineTo(padL, h - padB);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();

    ctx.fillStyle = ink;
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('Mặt cắt cao độ (m) • Dài ' + (maxDist >= 1000 ? (maxDist / 1000).toFixed(2) + ' km' : Math.round(maxDist) + ' m'), padL, 14);
    ctx.textAlign = 'right';
    ctx.font = '10px system-ui, sans-serif';
    ctx.fillText(profile.maxAltM + 'm', padL - 4, padT + 6);
    ctx.fillText(profile.minAltM + 'm', padL - 4, h - padB);
    ctx.textAlign = 'center';
    ctx.fillText('0m', padL, h - 10);
    ctx.fillText(maxDist >= 1000 ? (maxDist / 1000).toFixed(1) + 'km' : Math.round(maxDist) + 'm', w - padR - 14, h - 10);
  }

  // ===== U06: Two-Station Bearing Triangulation =====
  function triangulateBearingIntersection(lat1, lon1, az1Deg, lat2, lon2, az2Deg) {
    var rad = Math.PI / 180;
    var phi = ((Number(lat1) + Number(lat2)) / 2) * rad;
    var mPerLat = 111132.92 - 559.82 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi);
    var mPerLon = 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi);

    var dx = (Number(lon2) - Number(lon1)) * mPerLon;
    var dy = (Number(lat2) - Number(lat1)) * mPerLat;

    var a1 = Number(az1Deg) * rad;
    var a2 = Number(az2Deg) * rad;
    var d1x = Math.sin(a1), d1y = Math.cos(a1);
    var d2x = Math.sin(a2), d2y = Math.cos(a2);

    var det = d2x * d1y - d1x * d2y;
    if (Math.abs(det) < 1e-6) {
      return { ok: false, error: 'Hai tia phương vị song song hoặc trùng nhau — không thể cắt hội giao.' };
    }

    var t1 = (d2x * dy - d2y * dx) / det;
    var t2 = (d1x * dy - d1y * dx) / det;
    if (t1 < 0 || t2 < 0) {
      return { ok: false, error: 'Hai tia phân kỳ ra phía sau trạm đo — kiểm tra lại góc phương vị.' };
    }

    var ix = t1 * d1x;
    var iy = t1 * d1y;
    var targetLat = Number(lat1) + iy / mPerLat;
    var targetLon = Number(lon1) + ix / mPerLon;
    var dot = Math.max(-1, Math.min(1, d1x * d2x + d1y * d2y));
    var ang = Math.acos(dot) / rad;

    return {
      ok: true,
      lat: Number(targetLat.toFixed(6)),
      lon: Number(targetLon.toFixed(6)),
      dist1M: Number(t1.toFixed(1)),
      dist2M: Number(t2.toFixed(1)),
      intersectAngleDeg: Number(ang.toFixed(1))
    };
  }

  // ===== U09: Go-To Waypoint Vector =====
  function computeGoToVector(curLat, curLon, targetLat, targetLon) {
    var rad = Math.PI / 180;
    var distM = haversineMeters(curLat, curLon, targetLat, targetLon);
    var p1 = Number(curLat) * rad;
    var p2 = Number(targetLat) * rad;
    var dl = (Number(targetLon) - Number(curLon)) * rad;
    var y = Math.sin(dl) * Math.cos(p2);
    var x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    var bearingDeg = ((Math.atan2(y, x) / rad) + 360) % 360;

    return {
      distanceM: Number(distM.toFixed(1)),
      bearingDeg: Number(bearingDeg.toFixed(1)),
      directionLabel: compassLabel(bearingDeg)
    };
  }

  // Sample hill track near Cam Lộ, Quảng Trị for immediate demo testing when offline
  var DEMO_TERRAIN_TRACK = [
    { lat: 16.8055, lon: 106.9825, alt: 42 },
    { lat: 16.8062, lon: 106.9830, alt: 56 },
    { lat: 16.8069, lon: 106.9836, alt: 78 },
    { lat: 16.8075, lon: 106.9844, alt: 94 },
    { lat: 16.8081, lon: 106.9852, alt: 88 },
    { lat: 16.8088, lon: 106.9860, alt: 69 },
    { lat: 16.8094, lon: 106.9867, alt: 53 }
  ];

  return {
    DEMO_TERRAIN_TRACK: DEMO_TERRAIN_TRACK,
    haversineMeters: haversineMeters,
    compassLabel: compassLabel,
    calcHornSlopeAspect: calcHornSlopeAspect,
    calcSegmentSlope: calcSegmentSlope,
    buildElevationProfile: buildElevationProfile,
    renderElevationChart: renderElevationChart,
    triangulateBearingIntersection: triangulateBearingIntersection,
    computeGoToVector: computeGoToVector
  };
}));
