/* LPN Field AI V11 — AutoCAD DXF (VN-2000) & Technical Map Print (A4/A3/A1/A0 SVG/PDF)
 * 100% client-side, 0 CDN.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LPN_CAD_PRINT = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PAPER_MM = {
    A4: { w: 297, h: 210, label: 'A4 Ngang (297×210 mm)' },
    A3: { w: 420, h: 297, label: 'A3 Ngang (420×297 mm)' },
    A1: { w: 841, h: 594, label: 'A1 Ngang (841×594 mm)' },
    A0: { w: 1189, h: 841, label: 'A0 Ngang (1189×841 mm)' }
  };

  function xmlEsc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function toDxfVn2000(features, vn2000Lib, crsMeta) {
    var list = Array.isArray(features) ? features : [];
    var meta = crsMeta || { lon0: 106.25, k0: 0.9999 };
    var out = [];
    function push(code, val) { out.push(String(code), String(val)); }

    // Minimal valid AutoCAD R12/2000 ASCII DXF
    push(0, 'SECTION'); push(2, 'HEADER');
    push(9, '$ACADVER'); push(1, 'AC1015');
    push(9, '$INSUNITS'); push(70, 6); // meters
    push(0, 'ENDSEC');

    push(0, 'SECTION'); push(2, 'TABLES');
    push(0, 'TABLE'); push(2, 'LAYER'); push(70, 3);
    [['RanhLo', 3], ['GocRanh', 1], ['NhanDienTich', 2]].forEach(function (ly) {
      push(0, 'LAYER'); push(2, ly[0]); push(70, 0); push(62, ly[1]); push(6, 'CONTINUOUS');
    });
    push(0, 'ENDTAB');
    push(0, 'ENDSEC');

    push(0, 'SECTION'); push(2, 'ENTITIES');

    list.forEach(function (f, idx) {
      if (!f || !f.geometry) return;
      var g = f.geometry;
      var p = f.properties || {};
      var m = p.metrics || {};
      var maLo = p.maLo || ('LO-' + String(idx + 1).padStart(3, '0'));
      var areaHa = Number(m.areaHa || 0).toFixed(2);

      function toVn(pt) {
        return vn2000Lib.wgs84ToVn2000(pt[1], pt[0], meta.lon0, meta.k0);
      }

      if (g.type === 'Point') {
        var vp = toVn(g.coordinates);
        push(0, 'POINT'); push(8, 'GocRanh');
        push(10, vp.easting.toFixed(3)); push(20, vp.northing.toFixed(3)); push(30, '0.0');
        push(0, 'TEXT'); push(8, 'NhanDienTich');
        push(10, (vp.easting + 2).toFixed(3)); push(20, (vp.northing + 2).toFixed(3)); push(40, '3.5');
        push(1, maLo);
      } else if (g.type === 'LineString' && g.coordinates.length >= 2) {
        push(0, 'POLYLINE'); push(8, 'RanhLo'); push(66, 1); push(70, 0);
        g.coordinates.forEach(function (pt) {
          var v = toVn(pt);
          push(0, 'VERTEX'); push(8, 'RanhLo');
          push(10, v.easting.toFixed(3)); push(20, v.northing.toFixed(3)); push(30, '0.0');
        });
        push(0, 'SEQEND');
      } else if (g.type === 'Polygon' && g.coordinates[0] && g.coordinates[0].length >= 4) {
        var ring = g.coordinates[0];
        var uniqueCount = ring.length - 1;
        push(0, 'POLYLINE'); push(8, 'RanhLo'); push(66, 1); push(70, 1); // 1=closed
        var sx = 0, sy = 0;
        for (var i = 0; i < uniqueCount; i++) {
          var vv = toVn(ring[i]);
          sx += vv.easting; sy += vv.northing;
          push(0, 'VERTEX'); push(8, 'RanhLo');
          push(10, vv.easting.toFixed(3)); push(20, vv.northing.toFixed(3)); push(30, '0.0');
        }
        push(0, 'SEQEND');
        for (var j = 0; j < uniqueCount; j++) {
          var vc = toVn(ring[j]);
          push(0, 'CIRCLE'); push(8, 'GocRanh');
          push(10, vc.easting.toFixed(3)); push(20, vc.northing.toFixed(3)); push(40, '1.2');
        }
        var cx = sx / uniqueCount, cy = sy / uniqueCount;
        push(0, 'TEXT'); push(8, 'NhanDienTich');
        push(10, cx.toFixed(3)); push(20, cy.toFixed(3)); push(40, '4.0');
        push(1, maLo + ' (' + areaHa + ' ha)');
      }
    });

    push(0, 'ENDSEC');
    push(0, 'EOF');
    return out.join('\r\n') + '\r\n';
  }

  function toTechnicalMapSvg(features, vn2000Lib, crsMeta, options) {
    var opts = options || {};
    var paperKey = PAPER_MM[opts.paper] ? opts.paper : 'A4';
    var paper = PAPER_MM[paperKey];
    var unitName = opts.unitName || 'HTX Lâm Nghiệp Bền Vững Keo Sơn — Cam Lộ, Quảng Trị';
    var title = opts.title || 'BẢN ĐỒ HIỆN TRẠNG RỪNG & GÓC RANH VN-2000';
    var meta = crsMeta || { provinceName: 'Quảng Trị', lon0: 106.25, k0: 0.9999 };
    var list = Array.isArray(features) ? features : [];

    // Use consistent 1000-unit canvas scaled cleanly to physical paper ratio
    var W = 1200;
    var H = Math.round(W * (paper.h / paper.w));
    var mapX = 44, mapY = 72, mapW = Math.round(W * 0.68), mapH = H - 118;

    var allPts = [];
    var cornerRows = [];
    var vnFeatures = list.map(function (f, idx) {
      var g = f.geometry;
      var p = f.properties || {};
      var maLo = p.maLo || ('LO-' + String(idx + 1).padStart(3, '0'));
      function conv(pt) {
        var r = vn2000Lib.wgs84ToVn2000(pt[1], pt[0], meta.lon0, meta.k0);
        allPts.push(r);
        return r;
      }
      if (!g) return null;
      if (g.type === 'Point') {
        var v0 = conv(g.coordinates);
        if (cornerRows.length < 18) cornerRows.push([maLo, 1, v0.northing.toFixed(2), v0.easting.toFixed(2)]);
        return { type: 'Point', pt: v0, label: maLo, areaHa: 0 };
      }
      if (g.type === 'LineString') {
        var lpts = (g.coordinates || []).map(conv);
        return { type: 'LineString', pts: lpts, label: maLo };
      }
      if (g.type === 'Polygon') {
        var rpts = (g.coordinates[0] || []).map(conv);
        var uniq = rpts.length > 1 ? rpts.slice(0, -1) : rpts;
        uniq.forEach(function (u, vi) {
          if (cornerRows.length < 18) cornerRows.push([maLo, vi + 1, u.northing.toFixed(2), u.easting.toFixed(2)]);
        });
        return { type: 'Polygon', pts: rpts, label: maLo, areaHa: Number((p.metrics && p.metrics.areaHa) || 0) };
      }
      return null;
    }).filter(Boolean);

    var minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
    allPts.forEach(function (pt) {
      if (pt.easting < minE) minE = pt.easting;
      if (pt.easting > maxE) maxE = pt.easting;
      if (pt.northing < minN) minN = pt.northing;
      if (pt.northing > maxN) maxN = pt.northing;
    });
    if (!isFinite(minE)) { minE = 577800; maxE = 578200; minN = 1858800; maxN = 1859200; }
    var spanE = Math.max(40, maxE - minE);
    var spanN = Math.max(40, maxN - minN);
    minE -= spanE * 0.12; maxE += spanE * 0.12;
    minN -= spanN * 0.12; maxN += spanN * 0.12;
    var scale = Math.min(mapW / (maxE - minE), mapH / (maxN - minN));
    var usedW = (maxE - minE) * scale;
    var usedH = (maxN - minN) * scale;
    var offX = mapX + (mapW - usedW) / 2;
    var offY = mapY + (mapH - usedH) / 2;

    function projX(e) { return offX + (e - minE) * scale; }
    function projY(n) { return offY + (maxN - n) * scale; }

    var elems = [];
    // Border & title
    elems.push('<rect x="12" y="12" width="' + (W - 24) + '" height="' + (H - 24) + '" fill="#fff" stroke="#064e3b" stroke-width="3"/>');
    elems.push('<text x="' + (W / 2) + '" y="42" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" font-weight="700" fill="#064e3b">' + xmlEsc(title) + '</text>');
    elems.push('<text x="' + (W / 2) + '" y="60" text-anchor="middle" font-family="Arial,sans-serif" font-size="12" fill="#444">' + xmlEsc(unitName) + ' • Khổ ' + xmlEsc(paper.label) + ' • VN-2000 (' + xmlEsc(meta.provinceName) + ' ' + meta.lon0 + '°)</text>');

    // Map box & VN-2000 coordinate grid
    elems.push('<rect x="' + mapX + '" y="' + mapY + '" width="' + mapW + '" height="' + mapH + '" fill="#f8fafc" stroke="#1e293b" stroke-width="1.5"/>');
    for (var gi = 1; gi < 4; gi++) {
      var ge = minE + ((maxE - minE) * gi) / 4;
      var gn = minN + ((maxN - minN) * gi) / 4;
      var gx = projX(ge);
      var gy = projY(gn);
      elems.push('<line x1="' + gx.toFixed(1) + '" y1="' + mapY + '" x2="' + gx.toFixed(1) + '" y2="' + (mapY + mapH) + '" stroke="#cbd5e1" stroke-dasharray="4 4"/>');
      elems.push('<text x="' + gx.toFixed(1) + '" y="' + (mapY + mapH + 14) + '" text-anchor="middle" font-family="monospace" font-size="10" fill="#334155">Y=' + Math.round(ge) + '</text>');
      elems.push('<line x1="' + mapX + '" y1="' + gy.toFixed(1) + '" x2="' + (mapX + mapW) + '" y2="' + gy.toFixed(1) + '" stroke="#cbd5e1" stroke-dasharray="4 4"/>');
      elems.push('<text x="' + (mapX - 4) + '" y="' + (gy + 3).toFixed(1) + '" text-anchor="end" font-family="monospace" font-size="9" fill="#334155">' + Math.round(gn) + '</text>');
    }

    // Features
    vnFeatures.forEach(function (vf) {
      if (vf.type === 'Polygon') {
        var ptsStr = vf.pts.map(function (pt) { return projX(pt.easting).toFixed(1) + ',' + projY(pt.northing).toFixed(1); }).join(' ');
        elems.push('<polygon points="' + ptsStr + '" fill="rgba(16,185,129,0.28)" stroke="#047857" stroke-width="2.5"/>');
        var cx = 0, cy = 0, n = Math.max(1, vf.pts.length - 1);
        for (var i = 0; i < n; i++) { cx += projX(vf.pts[i].easting); cy += projY(vf.pts[i].northing); }
        elems.push('<text x="' + (cx / n).toFixed(1) + '" y="' + (cy / n).toFixed(1) + '" text-anchor="middle" font-family="Arial,sans-serif" font-size="11" font-weight="700" fill="#064e3b">' + xmlEsc(vf.label) + (vf.areaHa ? (' (' + vf.areaHa.toFixed(2) + 'ha)') : '') + '</text>');
      } else if (vf.type === 'LineString') {
        var lStr = vf.pts.map(function (pt) { return projX(pt.easting).toFixed(1) + ',' + projY(pt.northing).toFixed(1); }).join(' ');
        elems.push('<polyline points="' + lStr + '" fill="none" stroke="#0284c7" stroke-width="2.5"/>');
      } else if (vf.type === 'Point') {
        elems.push('<circle cx="' + projX(vf.pt.easting).toFixed(1) + '" cy="' + projY(vf.pt.northing).toFixed(1) + '" r="5" fill="#dc2626" stroke="#fff" stroke-width="1.5"/>');
      }
    });

    // North arrow
    var naX = mapX + mapW - 36, naY = mapY + 34;
    elems.push('<g transform="translate(' + naX + ',' + naY + ')"><polygon points="0,-20 8,10 0,4 -8,10" fill="#064e3b"/><text x="0" y="-24" text-anchor="middle" font-family="Arial" font-size="12" font-weight="700" fill="#064e3b">B (N)</text></g>');

    // Scale bar
    var meterBar = Math.max(10, Math.round((100 / scale) / 10) * 10);
    var pxBar = meterBar * scale;
    var sbX = mapX + 18, sbY = mapY + mapH - 18;
    elems.push('<rect x="' + sbX + '" y="' + sbY + '" width="' + pxBar.toFixed(1) + '" height="7" fill="#0f172a"/>');
    elems.push('<text x="' + (sbX + pxBar / 2).toFixed(1) + '" y="' + (sbY - 4) + '" text-anchor="middle" font-family="Arial" font-size="10" font-weight="700" fill="#0f172a">0 — ' + meterBar + ' m</text>');

    // Right panel: Corner coordinate table + Title block
    var rpX = mapX + mapW + 18, rpW = W - rpX - 28;
    elems.push('<rect x="' + rpX + '" y="' + mapY + '" width="' + rpW + '" height="' + mapH + '" fill="#fffdf7" stroke="#064e3b" stroke-width="1.5"/>');
    elems.push('<text x="' + (rpX + rpW / 2) + '" y="' + (mapY + 22) + '" text-anchor="middle" font-family="Arial" font-size="13" font-weight="700" fill="#064e3b">BẢNG TỌA ĐỘ GÓC RANH VN-2000</text>');
    elems.push('<text x="' + (rpX + 10) + '" y="' + (mapY + 42) + '" font-family="monospace" font-size="10" font-weight="700" fill="#1e293b">MÃ LÔ   #   X (BẮC)      Y (ĐÔNG)</text>');
    elems.push('<line x1="' + (rpX + 8) + '" y1="' + (mapY + 48) + '" x2="' + (rpX + rpW - 8) + '" y2="' + (mapY + 48) + '" stroke="#94a3b8"/>');

    cornerRows.forEach(function (cr, idx) {
      var ty = mapY + 66 + idx * 18;
      if (ty > mapY + mapH - 135) return;
      var line = (cr[0].slice(0, 7) + '        ').slice(0, 7) + ' ' + (' ' + cr[1]).slice(-2) + '  ' + cr[2] + '  ' + cr[3];
      elems.push('<text x="' + (rpX + 10) + '" y="' + ty + '" font-family="monospace" font-size="9.5" fill="#1e293b">' + xmlEsc(line) + '</text>');
    });

    // Title block at bottom-right
    var tbY = mapY + mapH - 120;
    elems.push('<rect x="' + rpX + '" y="' + tbY + '" width="' + rpW + '" height="120" fill="#f1f5f9" stroke="#064e3b" stroke-width="1.5"/>');
    elems.push('<text x="' + (rpX + 12) + '" y="' + (tbY + 22) + '" font-family="Arial" font-size="11" font-weight="700" fill="#064e3b">LPN FIELD AI V11 — BẢN ĐỒ KỸ THUẬT</text>');
    elems.push('<text x="' + (rpX + 12) + '" y="' + (tbY + 42) + '" font-family="Arial" font-size="10" fill="#334155">Đơn vị: ' + xmlEsc(unitName.slice(0, 42)) + '</text>');
    elems.push('<text x="' + (rpX + 12) + '" y="' + (tbY + 60) + '" font-family="Arial" font-size="10" fill="#334155">Khổ giấy: ' + xmlEsc(paper.label) + '</text>');
    elems.push('<text x="' + (rpX + 12) + '" y="' + (tbY + 78) + '" font-family="Arial" font-size="10" fill="#334155">Số đối tượng: ' + list.length + ' • Ngày lập: ' + new Date().toLocaleDateString('vi-VN') + '</text>');
    elems.push('<text x="' + (rpX + 12) + '" y="' + (tbY + 102) + '" font-family="Arial" font-size="10" font-style="italic" fill="#047857">Người đo / Ký xác nhận: ___________________</text>');

    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + paper.w + 'mm" height="' + paper.h + 'mm">\n' +
      elems.join('\n') + '\n</svg>';
  }

  return {
    PAPER_MM: PAPER_MM,
    toDxfVn2000: toDxfVn2000,
    toTechnicalMapSvg: toTechnicalMapSvg
  };
}));
