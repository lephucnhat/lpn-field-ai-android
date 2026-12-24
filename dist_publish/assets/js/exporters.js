/* LPN Field AI — QGIS-Compatible Exporters (UMD: Browser + Node)
 * Formats: GeoJSON (RFC 7946 / EUDR 6-dec), KML 2.2, GPX 1.1, CSV (UTF-8 BOM),
 *          Markdown Report, Word (.doc HTML UTF-8), Zalo WebView Safe Download.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LPN_EXPORTERS = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function round6(num) {
    return Number(Number(num).toFixed(6));
  }

  function roundCoords(coords) {
    if (!Array.isArray(coords)) return coords;
    if (typeof coords[0] === 'number') {
      return [round6(coords[0]), round6(coords[1])];
    }
    return coords.map(roundCoords);
  }

  function xmlEscape(val) {
    return String(val === undefined || val === null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function csvCell(val) {
    var s = String(val === undefined || val === null ? '' : val);
    if (/[",\r\n]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function getRefPoint(feature) {
    var g = feature && feature.geometry;
    if (!g) return null;
    if (g.type === 'Point') return g.coordinates;
    if (g.type === 'LineString' && g.coordinates.length) return g.coordinates[0];
    if (g.type === 'Polygon' && g.coordinates[0] && g.coordinates[0].length) {
      var ring = g.coordinates[0];
      var count = ring.length > 1 ? ring.length - 1 : ring.length;
      var sl = 0, sn = 0;
      for (var i = 0; i < count; i++) {
        sn += ring[i][0];
        sl += ring[i][1];
      }
      return [sn / count, sl / count];
    }
    return null;
  }

  function toGeoJSON(features, crsMeta) {
    var list = Array.isArray(features) ? features : [];
    var meta = crsMeta || { provinceName: 'Quảng Trị', lon0: 106.25, k0: 0.9999 };
    var out = {
      type: 'FeatureCollection',
      name: 'LPN_Field_AI_Export',
      metadata: {
        generator: 'LPN Field AI V01',
        crs_wgs84: 'urn:ogc:def:crs:OGC:1.3:CRS84',
        vn2000_province: meta.provinceName,
        vn2000_central_meridian: meta.lon0,
        vn2000_scale_factor: meta.k0,
        exported_at: new Date().toISOString()
      },
      features: list.map(function (f) {
        var p = Object.assign({}, f.properties || {});
        // Strip heavy base64 images from lightweight GIS GeoJSON export (keep count)
        if (Array.isArray(p.photos)) {
          p.photoCount = p.photos.length;
          delete p.photos;
        }
        return {
          type: 'Feature',
          id: f.id || p.id,
          geometry: {
            type: f.geometry.type,
            coordinates: roundCoords(f.geometry.coordinates)
          },
          properties: p
        };
      })
    };
    return JSON.stringify(out, null, 2);
  }

  function toKML(features) {
    var list = Array.isArray(features) ? features : [];
    var placemarks = list.map(function (f, idx) {
      var p = f.properties || {};
      var m = p.metrics || {};
      var vn = p.vn2000 || {};
      var name = p.name || ('Đối tượng #' + (idx + 1));
      var descLines = [
        '<b>Nhóm:</b> ' + xmlEscape(p.category || '—'),
        '<b>Loài/Sự cố:</b> ' + xmlEscape(p.species || '—'),
        '<b>Hiện trạng:</b> ' + xmlEscape(p.status || '—') + ' | <b>Mức độ:</b> ' + xmlEscape(p.severity || '—'),
        m.areaHa ? ('<b>Diện tích:</b> ' + Number(m.areaHa).toFixed(4) + ' ha (' + Number(m.areaM2).toFixed(1) + ' m²)') : '',
        (vn.xNorth !== undefined) ? ('<b>VN-2000:</b> X=' + Number(vn.xNorth).toFixed(2) + ', Y=' + Number(vn.yEast).toFixed(2)) : '',
        p.notes ? ('<b>Ghi chú:</b> ' + xmlEscape(p.notes)) : ''
      ].filter(Boolean).join('<br/>');

      var g = f.geometry;
      var geomXml = '';
      var styleUrl = '#lpnPoint';
      if (g.type === 'Point') {
        geomXml = '<Point><coordinates>' + round6(g.coordinates[0]) + ',' + round6(g.coordinates[1]) + ',0</coordinates></Point>';
      } else if (g.type === 'LineString') {
        styleUrl = '#lpnLine';
        var lCoords = g.coordinates.map(function (c) { return round6(c[0]) + ',' + round6(c[1]) + ',0'; }).join(' ');
        geomXml = '<LineString><tessellate>1</tessellate><coordinates>' + lCoords + '</coordinates></LineString>';
      } else if (g.type === 'Polygon') {
        styleUrl = (p.topologyIssues && p.topologyIssues.length) ? '#lpnPolyErr' : '#lpnPoly';
        var rCoords = (g.coordinates[0] || []).map(function (c) { return round6(c[0]) + ',' + round6(c[1]) + ',0'; }).join(' ');
        geomXml = '<Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>' + rCoords + '</coordinates></LinearRing></outerBoundaryIs></Polygon>';
      }
      var ext = '<ExtendedData>' +
        '<Data name="category"><value>' + xmlEscape(p.category || '') + '</value></Data>' +
        '<Data name="species"><value>' + xmlEscape(p.species || '') + '</value></Data>' +
        '<Data name="area_ha"><value>' + xmlEscape(m.areaHa ? Number(m.areaHa).toFixed(4) : '') + '</value></Data>' +
        '<Data name="vn2000_x"><value>' + xmlEscape(vn.xNorth !== undefined ? Number(vn.xNorth).toFixed(2) : '') + '</value></Data>' +
        '<Data name="vn2000_y"><value>' + xmlEscape(vn.yEast !== undefined ? Number(vn.yEast).toFixed(2) : '') + '</value></Data>' +
        '</ExtendedData>';

      return '    <Placemark>\n' +
        '      <name>' + xmlEscape(name) + '</name>\n' +
        '      <styleUrl>' + styleUrl + '</styleUrl>\n' +
        '      <description><![CDATA[' + descLines + ']]></description>\n' +
        '      ' + ext + '\n' +
        '      ' + geomXml + '\n' +
        '    </Placemark>';
    }).join('\n');

    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<kml xmlns="http://www.opengis.net/kml/2.2">\n' +
      '  <Document>\n' +
      '    <name>LPN Field AI Export</name>\n' +
      '    <Style id="lpnPoint"><IconStyle><color>ff32a852</color><scale>1.1</scale></IconStyle></Style>\n' +
      '    <Style id="lpnLine"><LineStyle><color>ff00b4ff</color><width>3</width></LineStyle></Style>\n' +
      '    <Style id="lpnPoly"><LineStyle><color>ff2e7d32</color><width>3</width></LineStyle><PolyStyle><color>5532a852</color></PolyStyle></Style>\n' +
      '    <Style id="lpnPolyErr"><LineStyle><color>ff2626dc</color><width>4</width></LineStyle><PolyStyle><color>552626dc</color></PolyStyle></Style>\n' +
      placemarks + '\n' +
      '  </Document>\n' +
      '</kml>';
  }

  function toGPX(features) {
    var list = Array.isArray(features) ? features : [];
    var wpts = [];
    var trks = [];
    list.forEach(function (f, idx) {
      var p = f.properties || {};
      var name = xmlEscape(p.name || ('Đối tượng #' + (idx + 1)));
      var desc = xmlEscape([p.category, p.species, p.notes].filter(Boolean).join(' | '));
      var g = f.geometry;
      if (g.type === 'Point') {
        wpts.push(
          '  <wpt lat="' + round6(g.coordinates[1]) + '" lon="' + round6(g.coordinates[0]) + '">\n' +
          '    <name>' + name + '</name>\n' +
          '    <desc>' + desc + '</desc>\n' +
          '  </wpt>'
        );
      } else if (g.type === 'LineString' || g.type === 'Polygon') {
        var pts = g.type === 'LineString' ? g.coordinates : (g.coordinates[0] || []);
        var segs = pts.map(function (c) {
          return '      <trkpt lat="' + round6(c[1]) + '" lon="' + round6(c[0]) + '"></trkpt>';
        }).join('\n');
        trks.push(
          '  <trk>\n' +
          '    <name>' + name + '</name>\n' +
          '    <desc>' + desc + '</desc>\n' +
          '    <trkseg>\n' + segs + '\n    </trkseg>\n' +
          '  </trk>'
        );
      }
    });
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<gpx version="1.1" creator="LPN Field AI V01" xmlns="http://www.topografix.com/GPX/1/1">\n' +
      '  <metadata><name>LPN Field AI Export</name><time>' + new Date().toISOString() + '</time></metadata>\n' +
      wpts.join('\n') + (wpts.length ? '\n' : '') +
      trks.join('\n') + (trks.length ? '\n' : '') +
      '</gpx>';
  }

  function toCSV(features) {
    var list = Array.isArray(features) ? features : [];
    var headers = [
      'ID', 'Ten_Doi_Tuong', 'Loai_Hinh_Hoc', 'Nhom_Nghiep_Vu',
      'Loai_Cay_Su_Co', 'Hien_Trang', 'Muc_Do',
      'Dien_Tich_m2', 'Dien_Tich_ha', 'Chu_Vi_Chieu_Dai_m',
      'Lat_WGS84', 'Lon_WGS84', 'VN2000_X_Bac', 'VN2000_Y_Dong', 'Kinh_Tuyen_Truc',
      'Sai_So_GPS_m', 'Loi_Hinh_Hoc_EUDR', 'Ghi_Chu', 'Thoi_Gian'
    ];
    var rows = [headers.map(csvCell).join(',')];
    list.forEach(function (f, idx) {
      var p = f.properties || {};
      var m = p.metrics || {};
      var vn = p.vn2000 || {};
      var ref = getRefPoint(f);
      var lenOrPerim = f.geometry.type === 'Polygon' ? (m.perimeterM || 0) : (m.lengthM || 0);
      var issues = Array.isArray(p.topologyIssues) ? p.topologyIssues.join(' ; ') : '';
      var row = [
        f.id || ('F' + (idx + 1)),
        p.name || '',
        f.geometry ? f.geometry.type : '',
        p.category || '',
        p.species || '',
        p.status || '',
        p.severity || '',
        m.areaM2 ? Number(m.areaM2).toFixed(2) : '',
        m.areaHa ? Number(m.areaHa).toFixed(4) : '',
        lenOrPerim ? Number(lenOrPerim).toFixed(2) : '',
        ref ? round6(ref[1]) : '',
        ref ? round6(ref[0]) : '',
        vn.xNorth !== undefined ? Number(vn.xNorth).toFixed(2) : '',
        vn.yEast !== undefined ? Number(vn.yEast).toFixed(2) : '',
        vn.lon0 !== undefined ? vn.lon0 : '',
        typeof p.gpsAccuracy === 'number' ? p.gpsAccuracy.toFixed(1) : '',
        issues,
        p.notes || '',
        p.createdAt || ''
      ];
      rows.push(row.map(csvCell).join(','));
    });
    // UTF-8 BOM để mở Excel tiếng Việt không bao giờ lỗi font
    return '\uFEFF' + rows.join('\r\n');
  }

  function toMarkdownReport(features, audit, aiSummary, provinceLabel) {
    var list = Array.isArray(features) ? features : [];
    var a = audit || { totalCount: list.length, totalAreaHa: 0, totalLengthM: 0, score: 100, selfIntersections: [], overlaps: [], gpsOutliers: [] };
    var now = new Date().toLocaleString('vi-VN');
    var lines = [
      '# BÁO CÁO HIỆN TRƯỜNG — LPN FIELD AI',
      '',
      '- **Thời gian lập:** ' + now,
      '- **Hệ tọa độ VN-2000:** ' + (provinceLabel || 'Quảng Trị (106°15′)'),
      '- **Tổng đối tượng:** ' + a.totalCount + ' (Điểm: ' + (a.pointCount || 0) + ', Tuyến: ' + (a.lineCount || 0) + ', Vùng: ' + (a.polygonCount || 0) + ')',
      '- **Tổng diện tích đo đạc:** ' + Number(a.totalAreaHa || 0).toFixed(4) + ' ha (' + Number(a.totalAreaM2 || 0).toFixed(1) + ' m²)',
      '- **Tổng chiều dài tuyến:** ' + Number(a.totalLengthM || 0).toFixed(1) + ' m',
      '- **Điểm chất lượng dữ liệu EUDR:** **' + a.score + '/100**',
      ''
    ];
    if (aiSummary) {
      lines.push('## Nhận định & Đề xuất (Geo-Copilot AI)', '', aiSummary, '');
    }
    if ((a.selfIntersections && a.selfIntersections.length) || (a.overlaps && a.overlaps.length) || (a.gpsOutliers && a.gpsOutliers.length)) {
      lines.push('## Cảnh báo kiểm lỗi hình học & GPS');
      (a.selfIntersections || []).forEach(function (x) {
        lines.push('- ❌ **Tự cắt EUDR:** ' + x.name + ' (' + x.kinks + ' điểm cắt)');
      });
      (a.overlaps || []).forEach(function (x) {
        lines.push('- ⚠️ **Chồng lấn ranh:** ' + x.pairKey + ' (~' + Number(x.overlapM2).toFixed(1) + ' m²)');
      });
      (a.gpsOutliers || []).forEach(function (x) {
        lines.push('- 📍 **Điểm lệch xa bất thường:** ' + x.name + ' (cách tâm ' + x.distanceKm + ' km)');
      });
      lines.push('');
    }
    lines.push('## Bảng chi tiết đối tượng khảo sát', '');
    lines.push('| # | Tên đối tượng | Loại | Nhóm | Diện tích (ha) / Dài (m) | VN-2000 (X Bắc, Y Đông) | Hiện trạng |');
    lines.push('| :-: | :--- | :-: | :--- | ---: | :--- | :--- |');
    list.forEach(function (f, i) {
      var p = f.properties || {};
      var m = p.metrics || {};
      var vn = p.vn2000 || {};
      var sizeStr = f.geometry.type === 'Polygon'
        ? (Number(m.areaHa || 0).toFixed(4) + ' ha')
        : (f.geometry.type === 'LineString' ? (Number(m.lengthM || 0).toFixed(1) + ' m') : '—');
      var vnStr = vn.xNorth !== undefined ? (Number(vn.xNorth).toFixed(1) + ', ' + Number(vn.yEast).toFixed(1)) : '—';
      lines.push('| ' + (i + 1) + ' | ' + (p.name || '—') + ' | ' + f.geometry.type + ' | ' + (p.category || '—') + ' | ' + sizeStr + ' | ' + vnStr + ' | ' + (p.status || '—') + ' |');
    });
    return lines.join('\n');
  }

  function toWordDocHtml(features, audit, aiSummary, provinceLabel) {
    var list = Array.isArray(features) ? features : [];
    var a = audit || { totalCount: list.length, totalAreaHa: 0, totalLengthM: 0, score: 100 };
    var rows = list.map(function (f, i) {
      var p = f.properties || {};
      var m = p.metrics || {};
      var vn = p.vn2000 || {};
      var sizeStr = f.geometry.type === 'Polygon'
        ? (Number(m.areaHa || 0).toFixed(4) + ' ha')
        : (f.geometry.type === 'LineString' ? (Number(m.lengthM || 0).toFixed(1) + ' m') : '—');
      var vnStr = vn.xNorth !== undefined ? ('X=' + Number(vn.xNorth).toFixed(2) + '<br/>Y=' + Number(vn.yEast).toFixed(2)) : '—';
      return '<tr><td>' + (i + 1) + '</td><td>' + xmlEscape(p.name || '') + '</td><td>' +
        xmlEscape(p.category || '') + '</td><td>' + xmlEscape(p.species || '') + '</td><td>' +
        xmlEscape(sizeStr) + '</td><td>' + vnStr + '</td><td>' +
        xmlEscape(p.status || '') + '</td><td>' + xmlEscape(p.notes || '') + '</td></tr>';
    }).join('');
    return '\uFEFF<!DOCTYPE html><html lang="vi"><head><meta charset="UTF-8"><title>Báo cáo LPN Field AI</title>' +
      '<style>body{font-family:Arial,sans-serif;font-size:12pt;color:#111}h1{color:#0f4c3a}table{border-collapse:collapse;width:100%;margin-top:12px}th,td{border:1px solid #444;padding:6px;text-align:left;font-size:10pt}th{background:#e6f4ee}</style></head><body>' +
      '<h1>BÁO CÁO HIỆN TRƯỜNG — LPN FIELD AI</h1>' +
      '<p><b>Thời gian:</b> ' + xmlEscape(new Date().toLocaleString('vi-VN')) + ' | <b>Hệ quy chiếu:</b> ' + xmlEscape(provinceLabel || 'VN-2000') + '</p>' +
      '<p><b>Tổng đối tượng:</b> ' + a.totalCount + ' | <b>Tổng diện tích:</b> ' + Number(a.totalAreaHa || 0).toFixed(4) + ' ha | <b>Điểm chất lượng EUDR:</b> ' + a.score + '/100</p>' +
      (aiSummary ? ('<div style="background:#f7f1e3;padding:10px;border-left:4px solid #0f4c3a;margin:10px 0"><b>Nhận định Geo-Copilot AI:</b><br/>' + xmlEscape(aiSummary).replace(/\n/g, '<br/>') + '</div>') : '') +
      '<table><thead><tr><th>#</th><th>Tên</th><th>Nhóm</th><th>Loài/Sự cố</th><th>Diện tích/Dài</th><th>VN-2000</th><th>Hiện trạng</th><th>Ghi chú</th></tr></thead><tbody>' +
      rows + '</tbody></table></body></html>';
  }

  function isZaloWebView() {
    if (typeof navigator === 'undefined') return false;
    return /Zalo/i.test(navigator.userAgent || '');
  }

  function safeDownload(filename, content, mimeType, onZaloModal) {
    if (isZaloWebView() && typeof onZaloModal === 'function') {
      onZaloModal(filename, content, mimeType);
      return { mode: 'zalo-modal' };
    }
    try {
      var blob = new Blob([content], { type: mimeType || 'text/plain;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      return { mode: 'download' };
    } catch (_err) {
      if (typeof onZaloModal === 'function') {
        onZaloModal(filename, content, mimeType);
      }
      return { mode: 'fallback-modal' };
    }
  }

  function ensureEudrCcwRing(ring, wantCcw) {
    if (!Array.isArray(ring) || ring.length < 4) return roundCoords(ring);
    var out = [[round6(ring[0][0]), round6(ring[0][1])]];
    for (var i = 1; i < ring.length - 1; i++) {
      var prev = out[out.length - 1];
      var cur = [round6(ring[i][0]), round6(ring[i][1])];
      var dx = (cur[0] - prev[0]) * 106000;
      var dy = (cur[1] - prev[1]) * 111000;
      if (Math.sqrt(dx * dx + dy * dy) >= 0.5) out.push(cur);
    }
    out.push([out[0][0], out[0][1]]);
    if (out.length < 4) return roundCoords(ring);
    var a2 = 0;
    for (var j = 0; j < out.length - 1; j++) a2 += (out[j][0] * out[j + 1][1] - out[j + 1][0] * out[j][1]);
    if (wantCcw && a2 < 0) out.reverse();
    if (!wantCcw && a2 > 0) out.reverse();
    return out;
  }

  function toEudrGeoJSON(features, options) {
    var list = Array.isArray(features) ? features : [];
    var opts = options || {};
    var pointUnder4Ha = opts.pointUnder4Ha !== false;
    var producerName = opts.producerName || 'HTX Lâm Nghiệp Bền Vững Keo Sơn';
    var country = opts.country || 'VN';

    var outFeatures = [];
    list.forEach(function (f, idx) {
      if (!f || !f.geometry) return;
      var p = f.properties || {};
      var m = p.metrics || {};
      var areaHa = Number(m.areaHa || p.declaredAreaHa || 0);
      var geom = f.geometry;
      var exportGeom;
      if (geom.type === 'Polygon') {
        exportGeom = {
          type: 'Polygon',
          coordinates: (geom.coordinates || []).map(function (rg, rIdx) { return ensureEudrCcwRing(rg, rIdx === 0); })
        };
      } else {
        exportGeom = { type: geom.type, coordinates: roundCoords(geom.coordinates) };
      }

      if (geom.type === 'LineString') return; // EUDR only accepts Point or Polygon
      if (geom.type === 'Polygon' && pointUnder4Ha && areaHa > 0 && areaHa < 4.0) {
        var ref = getRefPoint(f);
        if (ref) {
          exportGeom = { type: 'Point', coordinates: [round6(ref[0]), round6(ref[1])] };
        }
      }

      outFeatures.push({
        type: 'Feature',
        geometry: exportGeom,
        properties: {
          ProducerName: producerName,
          ProductionPlace: p.name || ('Plot_' + (idx + 1)),
          ProducerCountry: country,
          Area: Number(areaHa.toFixed(4)),
          Commodity: p.species || p.category || 'Wood/Forestry',
          EUDR_Rule: areaHa >= 4.0 ? 'Polygon (>= 4 ha)' : (exportGeom.type === 'Point' ? 'Point (< 4 ha)' : 'Polygon (< 4 ha)'),
          VN2000_X: (p.vn2000 && p.vn2000.xNorth !== undefined) ? Number(Number(p.vn2000.xNorth).toFixed(2)) : null,
          VN2000_Y: (p.vn2000 && p.vn2000.yEast !== undefined) ? Number(Number(p.vn2000.yEast).toFixed(2)) : null
        }
      });
    });

    return JSON.stringify({
      type: 'FeatureCollection',
      name: 'LPN_Field_AI_EUDR_EU_2023_1115',
      crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } },
      features: outFeatures
    }, null, 2);
  }

  function safeDownloadBinary(filename, uint8Array, mimeType, onFallback) {
    try {
      var blob = new Blob([uint8Array], { type: mimeType || 'application/octet-stream' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 6000);
      return { mode: 'download' };
    } catch (_err) {
      if (typeof onFallback === 'function') onFallback(filename, uint8Array);
      return { mode: 'fallback' };
    }
  }

  // ===== V03: QGIS & CheckCCRQT / FRMS Vietnamese Forestry Bridge =====
  function buildForestryFeatureRecord(feature, idx, opts) {
    var p = (feature && feature.properties) || {};
    var m = p.metrics || {};
    var o = opts || {};
    var hasTopoErr = Array.isArray(p.topologyIssues) && p.topologyIssues.length > 0;
    var defaultYear = new Date().getFullYear();
    return {
      MaLo: p.maLo || ('LO-' + String((idx || 0) + 1).padStart(3, '0')),
      TieuKhu: p.tieuKhu || o.defaultTieuKhu || 'TK-01',
      Khoanh: p.khoanh || o.defaultKhoanh || 'K-01',
      LoaiRung: p.loaiRung || (p.category === 'Lâm nghiệp / Rừng' ? 'Rừng trồng sản xuất' : (p.category || 'Khác')),
      LoaiCay: p.species || 'Chưa xác định',
      NamTrong: Number(p.namTrong || o.defaultNamTrong || defaultYear),
      DienTich_Ha: Number(Number(m.areaHa || p.declaredAreaHa || 0).toFixed(4)),
      TruLuong_M3Ha: Number(Number(p.truLuongM3Ha || o.defaultTruLuong || 0).toFixed(2)),
      TrangThai_EUDR: hasTopoErr ? 'LOI_EUDR' : 'DAT_EUDR',
      NguoiDo: p.nguoiDo || o.defaultNguoiDo || 'HTX Keo Sơn',
      NgayDo: (p.createdAt || new Date().toISOString()).slice(0, 10)
    };
  }

  function toForestryGeoJSON(features, crsMeta, opts) {
    var list = Array.isArray(features) ? features : [];
    var meta = crsMeta || { provinceName: 'Quảng Trị', lon0: 106.25, k0: 0.9999 };
    var out = {
      type: 'FeatureCollection',
      name: 'LPN_LamNghiep_LoRung',
      metadata: {
        generator: 'LPN Field AI V03 (FRMS / CheckCCRQT)',
        crs_wgs84: 'urn:ogc:def:crs:OGC:1.3:CRS84',
        vn2000_province: meta.provinceName,
        vn2000_central_meridian: meta.lon0,
        vn2000_scale_factor: meta.k0,
        exported_at: new Date().toISOString()
      },
      features: list.map(function (f, idx) {
        var p = Object.assign({}, f.properties || {});
        if (Array.isArray(p.photos)) {
          p.photoCount = p.photos.length;
          delete p.photos;
        }
        var frms = buildForestryFeatureRecord(f, idx, opts);
        var vn = p.vn2000 || {};
        return {
          type: 'Feature',
          id: f.id || frms.MaLo,
          geometry: {
            type: f.geometry.type,
            coordinates: roundCoords(f.geometry.coordinates)
          },
          properties: Object.assign({}, frms, {
            TenLo: p.name || frms.MaLo,
            HienTrang: p.status || '',
            MucDo: p.severity || '',
            VN2000_X: vn.xNorth !== undefined ? Number(Number(vn.xNorth).toFixed(2)) : null,
            VN2000_Y: vn.yEast !== undefined ? Number(Number(vn.yEast).toFixed(2)) : null,
            KinhTuyenTruc: meta.lon0,
            GhiChu: p.notes || ''
          })
        };
      })
    };
    return JSON.stringify(out, null, 2);
  }

  function toForestryAttributesCsv(features, opts) {
    var list = Array.isArray(features) ? features : [];
    var headers = [
      'MaLo', 'TieuKhu', 'Khoanh', 'LoaiRung', 'LoaiCay',
      'NamTrong', 'DienTich_Ha', 'TruLuong_M3Ha', 'TrangThai_EUDR', 'NguoiDo', 'NgayDo'
    ];
    var rows = [headers.join(',')];
    list.forEach(function (f, idx) {
      var r = buildForestryFeatureRecord(f, idx, opts);
      rows.push(headers.map(function (h) { return csvCell(r[h]); }).join(','));
    });
    return '\uFEFF' + rows.join('\r\n');
  }

  function haversineM(lon1, lat1, lon2, lat2) {
    var R = 6371008.8;
    var tr = Math.PI / 180;
    var dLat = (lat2 - lat1) * tr;
    var dLon = (lon2 - lon1) * tr;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * tr) * Math.cos(lat2 * tr) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function toCornerCoordsCsv(features, vn2000Lib, crsMeta, opts) {
    var list = Array.isArray(features) ? features : [];
    var meta = crsMeta || { lon0: 106.25, k0: 0.9999 };
    var headers = [
      'MaLo', 'TenLo', 'Dinh_So', 'VN2000_X_Bac', 'VN2000_Y_Dong',
      'Lat_WGS84', 'Lon_WGS84', 'KinhTuyenTruc', 'Canh_m'
    ];
    var rows = [headers.join(',')];
    list.forEach(function (f, idx) {
      if (!f || !f.geometry) return;
      var p = f.properties || {};
      var frms = buildForestryFeatureRecord(f, idx, opts);
      var coords = [];
      if (f.geometry.type === 'Point') coords = [f.geometry.coordinates];
      else if (f.geometry.type === 'LineString') coords = f.geometry.coordinates || [];
      else if (f.geometry.type === 'Polygon') {
        coords = (f.geometry.coordinates[0] || []).slice();
        if (coords.length > 1) {
          var first = coords[0], last = coords[coords.length - 1];
          if (first[0] === last[0] && first[1] === last[1]) coords.pop();
        }
      }
      coords.forEach(function (pt, vIdx) {
        var lon = pt[0], lat = pt[1];
        var vn = (vn2000Lib && vn2000Lib.wgs84ToVn2000)
          ? vn2000Lib.wgs84ToVn2000(lat, lon, meta.lon0, meta.k0)
          : { xNorth: '', yEast: '' };
        var edgeM = '';
        if (coords.length >= 2) {
          var nextIdx = (f.geometry.type === 'Polygon') ? ((vIdx + 1) % coords.length) : (vIdx + 1);
          if (nextIdx < coords.length) {
            edgeM = haversineM(lon, lat, coords[nextIdx][0], coords[nextIdx][1]).toFixed(2);
          }
        }
        rows.push([
          frms.MaLo, p.name || frms.MaLo, vIdx + 1,
          vn.xNorth !== '' ? Number(vn.xNorth).toFixed(3) : '',
          vn.yEast !== '' ? Number(vn.yEast).toFixed(3) : '',
          round6(lat), round6(lon), meta.lon0, edgeM
        ].map(csvCell).join(','));
      });
    });
    return '\uFEFF' + rows.join('\r\n');
  }

  function toQgisQmlStyle() {
    return '<!DOCTYPE qgis PUBLIC "http://mrcc.com/qgis.dtd" "SYSTEM">\n' +
      '<qgis version="3.34.0-Prizren" styleCategories="Symbology|Labeling">\n' +
      '  <renderer-v2 type="RuleRenderer" symbollevels="0" enableorderby="0">\n' +
      '    <rules key="{lpn-field-ai-rules-v03}">\n' +
      '      <rule key="{lpn-rule-ok}" label="Đạt chuẩn EUDR" filter="&quot;TrangThai_EUDR&quot; != \'LOI_EUDR\'" symbol="0"/>\n' +
      '      <rule key="{lpn-rule-err}" label="Cảnh báo lỗi EUDR" filter="&quot;TrangThai_EUDR&quot; = \'LOI_EUDR\'" symbol="1"/>\n' +
      '    </rules>\n' +
      '    <symbols>\n' +
      '      <symbol type="fill" name="0" alpha="0.45" clip_to_extent="1">\n' +
      '        <layer class="SimpleFill" enabled="1" locked="0" pass="0">\n' +
      '          <Option type="Map">\n' +
      '            <Option name="color" type="QString" value="16,185,129,110"/>\n' +
      '            <Option name="outline_color" type="QString" value="4,120,87,255"/>\n' +
      '            <Option name="outline_style" type="QString" value="solid"/>\n' +
      '            <Option name="outline_width" type="QString" value="0.86"/>\n' +
      '            <Option name="outline_width_unit" type="QString" value="MM"/>\n' +
      '          </Option>\n' +
      '        </layer>\n' +
      '      </symbol>\n' +
      '      <symbol type="fill" name="1" alpha="0.55" clip_to_extent="1">\n' +
      '        <layer class="SimpleFill" enabled="1" locked="0" pass="0">\n' +
      '          <Option type="Map">\n' +
      '            <Option name="color" type="QString" value="239,68,68,125"/>\n' +
      '            <Option name="outline_color" type="QString" value="220,38,38,255"/>\n' +
      '            <Option name="outline_style" type="QString" value="dash"/>\n' +
      '            <Option name="outline_width" type="QString" value="1.06"/>\n' +
      '            <Option name="outline_width_unit" type="QString" value="MM"/>\n' +
      '          </Option>\n' +
      '        </layer>\n' +
      '      </symbol>\n' +
      '    </symbols>\n' +
      '  </renderer-v2>\n' +
      '  <labeling type="simple">\n' +
      '    <settings calloutType="simple">\n' +
      '      <text-style fieldName="&quot;MaLo&quot; || \'\\n\' || round(&quot;DienTich_Ha&quot;, 2) || \' ha\'" isExpression="1" fontFamily="Arial" fontSize="9" fontWeight="75" textColor="6,78,59,255">\n' +
      '        <text-buffer bufferDraw="1" bufferSize="1.1" bufferColor="255,255,255,235"/>\n' +
      '      </text-style>\n' +
      '      <placement placement="1" centroidWhole="1"/>\n' +
      '    </settings>\n' +
      '  </labeling>\n' +
      '</qgis>\n';
  }

  function toQgisPackageZip(features, vn2000Lib, zipLib, crsMeta, opts) {
    if (!zipLib || typeof zipLib.createZip !== 'function') {
      return Promise.reject(new Error('Thiếu thư viện nén LPN_ZIP (zip-mini.js)'));
    }
    var meta = crsMeta || { provinceName: 'Quảng Trị', lon0: 106.25, k0: 0.9999 };
    var guide =
      'HUONG DAN MO GOI QGIS HOAN CHINH — LPN FIELD AI V03\n' +
      '==================================================\n' +
      '1. Giai nen thu muc nay vao may tinh.\n' +
      '2. Keo tha tep LPN_LamNghiep_LoRung.geojson vao cua so QGIS.\n' +
      '3. QGIS tu dong nhan tep kieu dang cung ten LPN_LamNghiep_LoRung.qml:\n' +
      '   - Lo dat chuan EUDR: vien xanh la dam (#047857).\n' +
      '   - Lo loi topology/EUDR: vien do net dut (#DC2626).\n' +
      '   - Tu dong hien thi nhan: Ma lo + Dien tich (ha).\n' +
      '4. Tep LPN_ToaDo_GocRanh_VN2000.csv chua toa do tung goc ranh VN-2000 (UTF-8 BOM).\n' +
      '   He quy chieu: ' + meta.provinceName + ' | Kinh tuyen truc: ' + meta.lon0 + ' deg | k0=' + meta.k0 + '\n' +
      '5. Tep LPN_BangThuocTinh_FRMS.csv chuan 11 truong CheckCCRQT / FRMS.\n';

    var entries = [
      { name: 'LPN_LamNghiep_LoRung.geojson', data: toForestryGeoJSON(features, meta, opts) },
      { name: 'LPN_LamNghiep_LoRung.qml', data: toQgisQmlStyle() },
      { name: 'LPN_ToaDo_GocRanh_VN2000.csv', data: toCornerCoordsCsv(features, vn2000Lib, meta, opts) },
      { name: 'LPN_BangThuocTinh_FRMS.csv', data: toForestryAttributesCsv(features, opts) },
      { name: 'HUONG_DAN_MO_QGIS.txt', data: guide }
    ];
    return zipLib.createZip(entries, { compress: true });
  }

  return {
    toGeoJSON: toGeoJSON,
    toEudrGeoJSON: toEudrGeoJSON,
    toKML: toKML,
    toGPX: toGPX,
    toCSV: toCSV,
    toMarkdownReport: toMarkdownReport,
    toWordDocHtml: toWordDocHtml,
    buildForestryFeatureRecord: buildForestryFeatureRecord,
    toForestryGeoJSON: toForestryGeoJSON,
    toForestryAttributesCsv: toForestryAttributesCsv,
    toCornerCoordsCsv: toCornerCoordsCsv,
    toQgisQmlStyle: toQgisQmlStyle,
    toQgisPackageZip: toQgisPackageZip,
    isZaloWebView: isZaloWebView,
    safeDownload: safeDownload,
    safeDownloadBinary: safeDownloadBinary
  };
}));
