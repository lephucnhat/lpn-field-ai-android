/* LPN Field AI V11 — Pure-JS GeoTIFF DEM Reader (UMD: Browser + Node, 0 CDN)
 * Supports Little-Endian (II) & Big-Endian (MM), Int16/UInt16/Float32/Float64,
 * Strip-based uncompressed (1) & Deflate (8/32946), ModelPixelScaleTag (33550),
 * ModelTiepointTag (33922), GDAL_NODATA (42113).
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LPN_DEM = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TYPE_SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

  function readAscii(bytes, off, len) {
    var s = '';
    for (var i = 0; i < len; i++) {
      var c = bytes[off + i];
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s;
  }

  function inflateBytes(comp) {
    if (typeof require === 'function') {
      try {
        var zlib = require('zlib');
        var out = zlib.inflateSync(Buffer.from(comp.buffer, comp.byteOffset, comp.byteLength));
        return Promise.resolve(new Uint8Array(out.buffer, out.byteOffset, out.byteLength));
      } catch (_e) { /* fall through */ }
    }
    if (typeof DecompressionStream === 'function') {
      var ds = new DecompressionStream('deflate');
      var w = ds.writable.getWriter();
      w.write(comp);
      w.close();
      var reader = ds.readable.getReader();
      var chunks = [];
      var total = 0;
      var pump = function () {
        return reader.read().then(function (r) {
          if (r.done) {
            var out = new Uint8Array(total);
            var pos = 0;
            for (var i = 0; i < chunks.length; i++) { out.set(chunks[i], pos); pos += chunks[i].length; }
            return out;
          }
          chunks.push(r.value);
          total += r.value.length;
          return pump();
        });
      };
      return pump();
    }
    return Promise.reject(new Error('Không hỗ trợ giải nén GeoTIFF Deflate trên môi trường này.'));
  }

  function readTagValues(dv, bytes, off, fieldType, count, le) {
    var sz = TYPE_SIZES[fieldType] || 1;
    var total = sz * count;
    var valPos = total <= 4 ? off : dv.getUint32(off, le);
    if (fieldType === 2) return readAscii(bytes, valPos, count);
    var out = [];
    for (var i = 0; i < count; i++) {
      var p = valPos + i * sz;
      if (fieldType === 1 || fieldType === 7) out.push(dv.getUint8(p));
      else if (fieldType === 3) out.push(dv.getUint16(p, le));
      else if (fieldType === 4) out.push(dv.getUint32(p, le));
      else if (fieldType === 8) out.push(dv.getInt16(p, le));
      else if (fieldType === 9) out.push(dv.getInt32(p, le));
      else if (fieldType === 11) out.push(dv.getFloat32(p, le));
      else if (fieldType === 12) out.push(dv.getFloat64(p, le));
      else out.push(0);
    }
    return count === 1 ? out[0] : out;
  }

  function parseGeoTiff(arrayBuffer) {
    var bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 8) return Promise.reject(new Error('Tệp GeoTIFF quá nhỏ.'));

    var b0 = bytes[0], b1 = bytes[1];
    var le;
    if (b0 === 0x49 && b1 === 0x49) le = true;
    else if (b0 === 0x4D && b1 === 0x4D) le = false;
    else return Promise.reject(new Error('Tệp không đúng chuẩn TIFF/GeoTIFF.'));

    var magic = dv.getUint16(2, le);
    if (magic !== 42) return Promise.reject(new Error('Phiên bản TIFF không được hỗ trợ (cần ClassicTIFF 42).'));

    var ifdOff = dv.getUint32(4, le);
    var entryCount = dv.getUint16(ifdOff, le);
    var tags = {};
    for (var i = 0; i < entryCount; i++) {
      var eOff = ifdOff + 2 + i * 12;
      var tag = dv.getUint16(eOff, le);
      var fType = dv.getUint16(eOff + 2, le);
      var cnt = dv.getUint32(eOff + 4, le);
      tags[tag] = readTagValues(dv, bytes, eOff + 8, fType, cnt, le);
    }

    var width = Number(tags[256] || 0);
    var height = Number(tags[257] || 0);
    var bitsPerSample = Array.isArray(tags[258]) ? tags[258][0] : Number(tags[258] || 32);
    var compression = Number(tags[259] || 1);
    var sampleFormat = Array.isArray(tags[339]) ? tags[339][0] : Number(tags[339] || 1); // 1=uint,2=int,3=float
    var stripOffsets = Array.isArray(tags[273]) ? tags[273] : [tags[273]];
    var stripCounts = Array.isArray(tags[279]) ? tags[279] : [tags[279]];
    var pixelScale = Array.isArray(tags[33550]) ? tags[33550] : [0.0001, 0.0001, 0];
    var tiepoint = Array.isArray(tags[33922]) ? tags[33922] : [0, 0, 0, 106.98, 16.81, 0];
    var nodata = (tags[42113] !== undefined) ? parseFloat(tags[42113]) : NaN;

    if (!width || !height || !stripOffsets[0]) {
      return Promise.reject(new Error('GeoTIFF thiếu kích thước hoặc strip dữ liệu.'));
    }

    var readStripPromises = stripOffsets.map(function (sOff, idx) {
      var len = Number(stripCounts[idx] || 0);
      var slice = bytes.subarray(sOff, sOff + len);
      if (compression === 1) return Promise.resolve(slice);
      if (compression === 8 || compression === 32946) return inflateBytes(slice);
      return Promise.reject(new Error('Thuật toán nén GeoTIFF chưa hỗ trợ: ' + compression));
    });

    return Promise.all(readStripPromises).then(function (strips) {
      var totalLen = strips.reduce(function (a, s) { return a + s.length; }, 0);
      var raw = new Uint8Array(totalLen);
      var pos = 0;
      for (var s = 0; s < strips.length; s++) { raw.set(strips[s], pos); pos += strips[s].length; }

      var rdv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      var elev = new Float32Array(width * height);
      var bytesPerPx = bitsPerSample / 8;
      var minElev = Infinity, maxElev = -Infinity;
      for (var k = 0; k < width * height; k++) {
        var bp = k * bytesPerPx;
        if (bp + bytesPerPx > raw.length) { elev[k] = NaN; continue; }
        var v;
        if (sampleFormat === 3 && bitsPerSample === 32) v = rdv.getFloat32(bp, le);
        else if (sampleFormat === 3 && bitsPerSample === 64) v = rdv.getFloat64(bp, le);
        else if (sampleFormat === 2 && bitsPerSample === 16) v = rdv.getInt16(bp, le);
        else if (bitsPerSample === 16) v = rdv.getUint16(bp, le);
        else if (bitsPerSample === 8) v = rdv.getUint8(bp);
        else v = rdv.getFloat32(bp, le);
        if (!isFinite(v) || (!isNaN(nodata) && Math.abs(v - nodata) < 1e-4)) {
          elev[k] = NaN;
        } else {
          elev[k] = v;
          if (v < minElev) minElev = v;
          if (v > maxElev) maxElev = v;
        }
      }

      var originLon = tiepoint[3] - tiepoint[0] * pixelScale[0];
      var originLat = tiepoint[4] + tiepoint[1] * pixelScale[1];
      var scaleX = pixelScale[0];
      var scaleY = pixelScale[1];
      // Approximate cell size in meters
      var cellSizeM = Math.max(1, scaleX * (scaleX < 0.1 ? 106000 : 1));

      return {
        width: width,
        height: height,
        originLon: originLon,
        originLat: originLat,
        scaleX: scaleX,
        scaleY: scaleY,
        cellSizeM: Number(cellSizeM.toFixed(2)),
        minElev: isFinite(minElev) ? Number(minElev.toFixed(2)) : 0,
        maxElev: isFinite(maxElev) ? Number(maxElev.toFixed(2)) : 0,
        bounds: [originLon, originLat - height * scaleY, originLon + width * scaleX, originLat],
        data: elev
      };
    });
  }

  function sampleElevation(dem, lon, lat) {
    if (!dem || !dem.data) return null;
    var fx = (lon - dem.originLon) / dem.scaleX;
    var fy = (dem.originLat - lat) / dem.scaleY;
    if (fx < 0 || fy < 0 || fx > dem.width - 1 || fy > dem.height - 1) return null;
    var x0 = Math.floor(fx), y0 = Math.floor(fy);
    var x1 = Math.min(dem.width - 1, x0 + 1);
    var y1 = Math.min(dem.height - 1, y0 + 1);
    var dx = fx - x0, dy = fy - y0;
    var v00 = dem.data[y0 * dem.width + x0];
    var v10 = dem.data[y0 * dem.width + x1];
    var v01 = dem.data[y1 * dem.width + x0];
    var v11 = dem.data[y1 * dem.width + x1];
    if ([v00, v10, v01, v11].some(function (v) { return isNaN(v); })) {
      return isNaN(v00) ? null : Number(v00.toFixed(2));
    }
    var top = v00 * (1 - dx) + v10 * dx;
    var bot = v01 * (1 - dx) + v11 * dx;
    return Number((top * (1 - dy) + bot * dy).toFixed(2));
  }

  function sample3x3Grid(dem, lon, lat) {
    if (!dem || !dem.data) return null;
    var cx = Math.round((lon - dem.originLon) / dem.scaleX);
    var cy = Math.round((dem.originLat - lat) / dem.scaleY);
    if (cx < 0 || cy < 0 || cx >= dem.width || cy >= dem.height) {
      cx = Math.floor(dem.width / 2);
      cy = Math.floor(dem.height / 2);
    }
    var grid = [];
    for (var dr = -1; dr <= 1; dr++) {
      var row = [];
      for (var dc = -1; dc <= 1; dc++) {
        var r = Math.max(0, Math.min(dem.height - 1, cy + dr));
        var c = Math.max(0, Math.min(dem.width - 1, cx + dc));
        var v = dem.data[r * dem.width + c];
        row.push(isNaN(v) ? dem.minElev : v);
      }
      grid.push(row);
    }
    return grid;
  }

  function sampleProfileAlongPoints(dem, points) {
    if (!dem || !Array.isArray(points)) return points || [];
    return points.map(function (p) {
      var e = sampleElevation(dem, p.lon, p.lat);
      return Object.assign({}, p, { alt: e !== null ? e : p.alt });
    });
  }

  return {
    parseGeoTiff: parseGeoTiff,
    sampleElevation: sampleElevation,
    sample3x3Grid: sample3x3Grid,
    sampleProfileAlongPoints: sampleProfileAlongPoints
  };
}));
