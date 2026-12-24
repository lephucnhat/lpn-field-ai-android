/* LPN Field AI V03 — Offline QR Forest Plot Sharing & Pure-JS ISO/IEC 18004 Encoder (UMD)
 * - Encodes 01 forest plot (Point / LineString / Polygon) into compact LPN3:... Base64URL string
 * - Generates scannable QR Code matrix (Byte Mode, Version 1..12, ECC Level L) 100% offline
 * - Renders to <canvas> or SVG, plus optional BarcodeDetector live camera scanner
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LPN_QR = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PREFIX = 'LPN3:';
  var MAX_VERTICES = 36;

  // ========== UTF-8 & Base64URL ==========
  function toUtf8Bytes(str) {
    var s = String(str || '');
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
      else out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
    }
    return new Uint8Array(out);
  }

  function fromUtf8Bytes(bytes) {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(bytes);
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    return out;
  }

  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

  function base64UrlEncode(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i += 3) {
      var b0 = bytes[i];
      var b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
      var b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
      out += B64[b0 >> 2];
      out += B64[((b0 & 3) << 4) | (b1 >> 4)];
      if (i + 1 < bytes.length) out += B64[((b1 & 15) << 2) | (b2 >> 6)];
      if (i + 2 < bytes.length) out += B64[b2 & 63];
    }
    return out;
  }

  function base64UrlDecode(str) {
    var clean = String(str || '').replace(/\s+/g, '').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    var out = [];
    for (var i = 0; i < clean.length; i += 4) {
      var c0 = B64.indexOf(clean[i]);
      var c1 = i + 1 < clean.length ? B64.indexOf(clean[i + 1]) : -1;
      var c2 = i + 2 < clean.length ? B64.indexOf(clean[i + 2]) : -1;
      var c3 = i + 3 < clean.length ? B64.indexOf(clean[i + 3]) : -1;
      if (c0 < 0 || c1 < 0) throw new Error('Chuỗi Base64URL không hợp lệ');
      out.push((c0 << 2) | (c1 >> 4));
      if (c2 >= 0) out.push(((c1 & 15) << 4) | (c2 >> 2));
      if (c3 >= 0) out.push(((c2 & 3) << 6) | c3);
    }
    return new Uint8Array(out);
  }

  // ========== Compact Feature Codec (Delta quantized 1e-6 deg ≈ 0.11 m) ==========
  function downsampleRing(coords, maxCount) {
    if (!Array.isArray(coords) || coords.length <= maxCount) return coords;
    var out = [];
    var step = (coords.length - 1) / (maxCount - 1);
    for (var i = 0; i < maxCount - 1; i++) {
      out.push(coords[Math.round(i * step)]);
    }
    out.push(coords[coords.length - 1]);
    return out;
  }

  function encodeCoordsDelta(coords) {
    if (!coords.length) return [];
    var lon0 = Math.round(coords[0][0] * 1e6);
    var lat0 = Math.round(coords[0][1] * 1e6);
    var flat = [lon0, lat0];
    var prevLon = lon0, prevLat = lat0;
    for (var i = 1; i < coords.length; i++) {
      var cl = Math.round(coords[i][0] * 1e6);
      var ca = Math.round(coords[i][1] * 1e6);
      flat.push(cl - prevLon, ca - prevLat);
      prevLon = cl;
      prevLat = ca;
    }
    return flat;
  }

  function decodeCoordsDelta(flat) {
    if (!Array.isArray(flat) || flat.length < 2) return [];
    var lon = flat[0];
    var lat = flat[1];
    var out = [[Number((lon / 1e6).toFixed(6)), Number((lat / 1e6).toFixed(6))]];
    for (var i = 2; i + 1 < flat.length; i += 2) {
      lon += flat[i];
      lat += flat[i + 1];
      out.push([Number((lon / 1e6).toFixed(6)), Number((lat / 1e6).toFixed(6))] );
    }
    return out;
  }

  function encodeFeaturePayload(feature) {
    if (!feature || !feature.geometry) throw new Error('Thiếu dữ liệu hình học lô rừng.');
    var g = feature.geometry;
    var p = feature.properties || {};
    var typeCode = g.type === 'Point' ? 'P' : (g.type === 'LineString' ? 'L' : 'G');
    var rawCoords;
    if (typeCode === 'P') rawCoords = [g.coordinates];
    else if (typeCode === 'L') rawCoords = downsampleRing(g.coordinates, MAX_VERTICES);
    else {
      var ring = (g.coordinates[0] || []).slice();
      if (ring.length > 1) {
        var f = ring[0], l = ring[ring.length - 1];
        if (Math.abs(f[0] - l[0]) < 1e-7 && Math.abs(f[1] - l[1]) < 1e-7) ring.pop();
      }
      rawCoords = downsampleRing(ring, MAX_VERTICES);
    }

    var obj = {
      t: typeCode,
      n: String(p.name || 'Lo rung').slice(0, 32),
      s: String(p.species || '').slice(0, 20),
      m: String(p.maLo || '').slice(0, 14),
      c: encodeCoordsDelta(rawCoords)
    };
    var bytes = toUtf8Bytes(JSON.stringify(obj));
    return PREFIX + base64UrlEncode(bytes);
  }

  function decodeFeaturePayload(rawInput) {
    var s = String(rawInput || '').trim();
    var idx = s.indexOf('#share=');
    if (idx >= 0) s = s.slice(idx + 7);
    if (s.indexOf(PREFIX) === 0) s = s.slice(PREFIX.length);
    else {
      var pIdx = s.indexOf(PREFIX);
      if (pIdx >= 0) s = s.slice(pIdx + PREFIX.length);
    }
    // Trim any accidental trailing query/whitespace
    s = s.split(/[&\s]/)[0];
    var obj = JSON.parse(fromUtf8Bytes(base64UrlDecode(s)));
    if (!obj || !obj.t || !Array.isArray(obj.c)) {
      throw new Error('Mã QR LPN không đúng định dạng.');
    }
    var coords = decodeCoordsDelta(obj.c);
    var geom;
    if (obj.t === 'P') {
      geom = { type: 'Point', coordinates: coords[0] };
    } else if (obj.t === 'L') {
      geom = { type: 'LineString', coordinates: coords };
    } else {
      if (coords.length >= 3) {
        var first = coords[0], last = coords[coords.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) coords.push([first[0], first[1]]);
      }
      geom = { type: 'Polygon', coordinates: [coords] };
    }
    var id = 'qr_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    return {
      type: 'Feature',
      id: id,
      geometry: geom,
      properties: {
        id: id,
        name: obj.n || 'Lô nhận từ QR',
        maLo: obj.m || '',
        category: 'Lâm nghiệp / Rừng',
        species: obj.s || 'Chưa xác định',
        status: 'Đang khảo sát',
        severity: 'Thấp',
        notes: 'Nhận ngoại tuyến qua Mã QR LPN Field AI V03.',
        photos: [],
        createdAt: new Date().toISOString()
      }
    };
  }

  // ========== Pure-JS ISO/IEC 18004 QR Code Matrix (ECC Level L, Versions 1..12) ==========
  var GF_EXP = new Uint8Array(512);
  var GF_LOG = new Uint8Array(256);
  (function initGf() {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11D;
    }
    for (var j = 255; j < 512; j++) GF_EXP[j] = GF_EXP[j - 255];
  }());

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    var poly = [1];
    for (var i = 0; i < degree; i++) {
      var next = new Array(poly.length + 1).fill(0);
      var factor = GF_EXP[i];
      for (var j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeEcc(dataBytes, eccCount) {
    var gen = rsGeneratorPoly(eccCount);
    var rem = new Uint8Array(eccCount);
    for (var i = 0; i < dataBytes.length; i++) {
      var coef = dataBytes[i] ^ rem[0];
      for (var j = 0; j < eccCount - 1; j++) rem[j] = rem[j + 1];
      rem[eccCount - 1] = 0;
      if (coef !== 0) {
        for (var k = 0; k < eccCount; k++) {
          rem[k] ^= gfMul(gen[k + 1], coef);
        }
      }
    }
    return rem;
  }

  // ISO-18004 ECC Level L specs for Versions 1..12
  var QR_SPECS = [
    null,
    { v: 1, sz: 21, ec: 7,  blocks: [[1, 19]],           align: [] },
    { v: 2, sz: 25, ec: 10, blocks: [[1, 34]],           align: [6, 18] },
    { v: 3, sz: 29, ec: 15, blocks: [[1, 55]],           align: [6, 22] },
    { v: 4, sz: 33, ec: 20, blocks: [[1, 80]],           align: [6, 26] },
    { v: 5, sz: 37, ec: 26, blocks: [[1, 108]],          align: [6, 30] },
    { v: 6, sz: 41, ec: 18, blocks: [[2, 68]],           align: [6, 34] },
    { v: 7, sz: 45, ec: 20, blocks: [[2, 78]],           align: [6, 22, 38] },
    { v: 8, sz: 49, ec: 24, blocks: [[2, 97]],           align: [6, 24, 42] },
    { v: 9, sz: 53, ec: 30, blocks: [[2, 116]],          align: [6, 26, 46] },
    { v: 10, sz: 57, ec: 18, blocks: [[2, 68], [2, 69]], align: [6, 28, 50] },
    { v: 11, sz: 61, ec: 20, blocks: [[4, 81]],          align: [6, 30, 54] },
    { v: 12, sz: 65, ec: 24, blocks: [[2, 92], [2, 93]], align: [6, 32, 58] }
  ];

  function pickSpec(byteLen) {
    for (var v = 1; v < QR_SPECS.length; v++) {
      var sp = QR_SPECS[v];
      var dataTotal = 0;
      for (var i = 0; i < sp.blocks.length; i++) dataTotal += sp.blocks[i][0] * sp.blocks[i][1];
      var ccBits = v <= 9 ? 8 : 16;
      var maxPayloadBits = dataTotal * 8 - 4 - ccBits;
      if (byteLen * 8 <= maxPayloadBits) return sp;
    }
    throw new Error('Dữ liệu QR quá dài (> 367 bytes). Hãy chọn lô ít đỉnh hơn.');
  }

  function pushBits(arr, val, len) {
    for (var i = len - 1; i >= 0; i--) arr.push((val >>> i) & 1);
  }

  function buildCodewords(bytes, sp) {
    var dataTotal = 0;
    for (var i = 0; i < sp.blocks.length; i++) dataTotal += sp.blocks[i][0] * sp.blocks[i][1];

    var bits = [];
    pushBits(bits, 0b0100, 4); // Byte mode
    pushBits(bits, bytes.length, sp.v <= 9 ? 8 : 16);
    for (var b = 0; b < bytes.length; b++) pushBits(bits, bytes[b], 8);

    var totalDataBits = dataTotal * 8;
    var term = Math.min(4, totalDataBits - bits.length);
    pushBits(bits, 0, term);
    while (bits.length % 8 !== 0) bits.push(0);

    var dataCw = [];
    for (var p = 0; p < bits.length; p += 8) {
      var byteVal = 0;
      for (var k = 0; k < 8; k++) byteVal = (byteVal << 1) | bits[p + k];
      dataCw.push(byteVal);
    }
    var padIdx = 0;
    while (dataCw.length < dataTotal) {
      dataCw.push((padIdx++ % 2 === 0) ? 0xEC : 0x11);
    }

    // Split into RS blocks
    var dataBlocks = [];
    var eccBlocks = [];
    var offset = 0;
    for (var g = 0; g < sp.blocks.length; g++) {
      var count = sp.blocks[g][0];
      var len = sp.blocks[g][1];
      for (var c = 0; c < count; c++) {
        var blk = dataCw.slice(offset, offset + len);
        offset += len;
        dataBlocks.push(blk);
        eccBlocks.push(rsComputeEcc(blk, sp.ec));
      }
    }

    // Interleave data codewords, then EC codewords
    var out = [];
    var maxDataLen = 0;
    for (var d = 0; d < dataBlocks.length; d++) maxDataLen = Math.max(maxDataLen, dataBlocks[d].length);
    for (var col = 0; col < maxDataLen; col++) {
      for (var r = 0; r < dataBlocks.length; r++) {
        if (col < dataBlocks[r].length) out.push(dataBlocks[r][col]);
      }
    }
    for (var ec = 0; ec < sp.ec; ec++) {
      for (var er = 0; er < eccBlocks.length; er++) {
        out.push(eccBlocks[er][ec]);
      }
    }
    return out;
  }

  function bchFormatBits(mask) {
    // ECC Level L = 01 (2 bits) + mask (3 bits)
    var data = (0b01 << 3) | mask;
    var rem = data << 10;
    for (var i = 4; i >= 0; i--) {
      if ((rem >>> (i + 10)) & 1) rem ^= (0x537 << i);
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function bchVersionBits(version) {
    var rem = version << 12;
    for (var i = 5; i >= 0; i--) {
      if ((rem >>> (i + 12)) & 1) rem ^= (0x1F25 << i);
    }
    return (version << 12) | rem;
  }

  function maskFn(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function penaltyScore(mat) {
    var n = mat.length;
    var score = 0;

    // Rule 1: runs of 5+
    for (var r = 0; r < n; r++) {
      var run = 1;
      for (var c = 1; c < n; c++) {
        if (mat[r][c] === mat[r][c - 1]) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else run = 1;
      }
    }
    for (var c2 = 0; c2 < n; c2++) {
      var run2 = 1;
      for (var r2 = 1; r2 < n; r2++) {
        if (mat[r2][c2] === mat[r2 - 1][c2]) {
          run2++;
          if (run2 === 5) score += 3;
          else if (run2 > 5) score += 1;
        } else run2 = 1;
      }
    }

    // Rule 2: 2x2 blocks
    for (var r3 = 0; r3 < n - 1; r3++) {
      for (var c3 = 0; c3 < n - 1; c3++) {
        var v = mat[r3][c3];
        if (v === mat[r3][c3 + 1] && v === mat[r3 + 1][c3] && v === mat[r3 + 1][c3 + 1]) score += 3;
      }
    }

    // Rule 4: balance
    var dark = 0;
    for (var r4 = 0; r4 < n; r4++) for (var c4 = 0; c4 < n; c4++) if (mat[r4][c4]) dark++;
    var pct = (dark * 100) / (n * n);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  function createBaseMatrix(sp) {
    var n = sp.sz;
    var mat = [];
    var isFunc = [];
    for (var i = 0; i < n; i++) {
      mat.push(new Array(n).fill(0));
      isFunc.push(new Array(n).fill(false));
    }

    function setFunc(r, c, dark) {
      if (r < 0 || r >= n || c < 0 || c >= n) return;
      mat[r][c] = dark ? 1 : 0;
      isFunc[r][c] = true;
    }

    function drawFinder(tr, tc) {
      for (var dr = -1; dr <= 7; dr++) {
        for (var dc = -1; dc <= 7; dc++) {
          var r = tr + dr, c = tc + dc;
          if (r < 0 || r >= n || c < 0 || c >= n) continue;
          var inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          var dark = inBox && (
            dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
          );
          setFunc(r, c, dark);
        }
      }
    }

    drawFinder(0, 0);
    drawFinder(0, n - 7);
    drawFinder(n - 7, 0);

    // Alignment patterns
    var centers = sp.align;
    for (var ai = 0; ai < centers.length; ai++) {
      for (var aj = 0; aj < centers.length; aj++) {
        var cr = centers[ai], cc = centers[aj];
        if ((ai === 0 && aj === 0) || (ai === 0 && aj === centers.length - 1) || (ai === centers.length - 1 && aj === 0)) continue;
        for (var dr = -2; dr <= 2; dr++) {
          for (var dc = -2; dc <= 2; dc++) {
            var d = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setFunc(cr + dr, cc + dc, d);
          }
        }
      }
    }

    // Timing patterns
    for (var t = 8; t < n - 8; t++) {
      if (!isFunc[6][t]) setFunc(6, t, t % 2 === 0);
      if (!isFunc[t][6]) setFunc(t, 6, t % 2 === 0);
    }

    // Dark module
    setFunc(4 * sp.v + 9, 8, true);

    // Reserve format info spots
    for (var f = 0; f <= 8; f++) {
      if (f !== 6) {
        if (!isFunc[8][f]) setFunc(8, f, false);
        if (!isFunc[f][8]) setFunc(f, 8, false);
      }
    }
    for (var f2 = 0; f2 < 8; f2++) {
      if (!isFunc[8][n - 1 - f2]) setFunc(8, n - 1 - f2, false);
    }
    for (var f3 = 0; f3 < 7; f3++) {
      if (!isFunc[n - 1 - f3][8]) setFunc(n - 1 - f3, 8, false);
    }

    // Version info for v >= 7
    if (sp.v >= 7) {
      var vBits = bchVersionBits(sp.v);
      for (var vi = 0; vi < 18; vi++) {
        var bit = ((vBits >>> vi) & 1) === 1;
        var vr = Math.floor(vi / 3);
        var vc = (n - 11) + (vi % 3);
        setFunc(vr, vc, bit);
        setFunc(vc, vr, bit);
      }
    }

    return { mat: mat, isFunc: isFunc };
  }

  function applyFormatInfo(mat, n, mask) {
    var fBits = bchFormatBits(mask);
    // Bit 0..14 LSB first
    for (var i = 0; i <= 5; i++) mat[8][i] = (fBits >>> (14 - i)) & 1;
    mat[8][7] = (fBits >>> 8) & 1;
    mat[8][8] = (fBits >>> 7) & 1;
    mat[7][8] = (fBits >>> 6) & 1;
    for (var j = 9; j <= 14; j++) mat[14 - j][8] = (fBits >>> (14 - j)) & 1;

    for (var k = 0; k <= 6; k++) mat[n - 1 - k][8] = (fBits >>> (14 - k)) & 1;
    for (var m = 7; m <= 14; m++) mat[8][n - 15 + m] = (fBits >>> (14 - m)) & 1;
  }

  function generateQrMatrix(text) {
    var bytes = toUtf8Bytes(text);
    var sp = pickSpec(bytes.length);
    var codewords = buildCodewords(bytes, sp);
    var n = sp.sz;

    var base = createBaseMatrix(sp);
    var dataBits = [];
    for (var i = 0; i < codewords.length; i++) pushBits(dataBits, codewords[i], 8);

    // Place data bits in zigzag column pairs
    var bitIdx = 0;
    var upward = true;
    for (var right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var step = 0; step < n; step++) {
        var r = upward ? (n - 1 - step) : step;
        for (var dx = 0; dx < 2; dx++) {
          var c = right - dx;
          if (!base.isFunc[r][c]) {
            base.mat[r][c] = bitIdx < dataBits.length ? dataBits[bitIdx++] : 0;
          }
        }
      }
      upward = !upward;
    }

    var bestMat = null;
    var bestScore = Infinity;
    for (var m = 0; m < 8; m++) {
      var cand = base.mat.map(function (row) { return row.slice(); });
      for (var r2 = 0; r2 < n; r2++) {
        for (var c2 = 0; c2 < n; c2++) {
          if (!base.isFunc[r2][c2] && maskFn(m, r2, c2)) {
            cand[r2][c2] ^= 1;
          }
        }
      }
      applyFormatInfo(cand, n, m);
      var sc = penaltyScore(cand);
      if (sc < bestScore) {
        bestScore = sc;
        bestMat = cand;
      }
    }
    return bestMat;
  }

  function renderQrToCanvas(canvas, text, scale) {
    var mat = generateQrMatrix(text);
    var quiet = 4;
    var n = mat.length;
    var mod = scale || Math.max(4, Math.floor(280 / (n + quiet * 2)));
    var size = (n + quiet * 2) * mod;
    canvas.width = size;
    canvas.height = size;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#000000';
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        if (mat[r][c]) ctx.fillRect((c + quiet) * mod, (r + quiet) * mod, mod, mod);
      }
    }
    return { size: size, modules: n };
  }

  function renderQrToSvg(text, scale) {
    var mat = generateQrMatrix(text);
    var quiet = 4;
    var n = mat.length;
    var mod = scale || 4;
    var total = (n + quiet * 2) * mod;
    var rects = [];
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        if (mat[r][c]) rects.push('<rect x="' + ((c + quiet) * mod) + '" y="' + ((r + quiet) * mod) + '" width="' + mod + '" height="' + mod + '"/>');
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + total + ' ' + total + '" width="' + total + '" height="' + total + '">' +
      '<rect width="' + total + '" height="' + total + '" fill="#fff"/>' +
      '<g fill="#000">' + rects.join('') + '</g></svg>';
  }

  function startCameraQrScan(videoEl, onDecoded, onError) {
    var stream = null;
    var stopped = false;
    var stopFn = function () {
      stopped = true;
      if (stream) {
        stream.getTracks().forEach(function (t) { try { t.stop(); } catch (_e) {} });
        stream = null;
      }
    };
    if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (onError) onError('Thiết bị không hỗ trợ camera trực tiếp — hãy dán mã LPN3:... bên dưới.');
      return stopFn;
    }
    if (typeof BarcodeDetector === 'undefined') {
      if (onError) onError('Trình duyệt chưa hỗ trợ BarcodeDetector — dùng Camera mặc định iPhone/Android hoặc dán mã LPN3:... bên dưới.');
      return stopFn;
    }
    var detector;
    try { detector = new BarcodeDetector({ formats: ['qr_code'] }); }
    catch (_e) {
      if (onError) onError('BarcodeDetector không sẵn sàng — hãy dán mã LPN3:... bên dưới.');
      return stopFn;
    }

    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then(function (s) {
      if (stopped) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
      stream = s;
      videoEl.srcObject = s;
      videoEl.play().catch(function () {});
      var tick = function () {
        if (stopped) return;
        detector.detect(videoEl).then(function (codes) {
          if (codes && codes.length && codes[0].rawValue) {
            stopFn();
            if (onDecoded) onDecoded(codes[0].rawValue);
            return;
          }
          setTimeout(tick, 220);
        }).catch(function () {
          setTimeout(tick, 350);
        });
      };
      setTimeout(tick, 350);
    }).catch(function (err) {
      if (onError) onError('Không mở được camera: ' + err.message);
    });
    return stopFn;
  }

  return {
    PREFIX: PREFIX,
    encodeFeaturePayload: encodeFeaturePayload,
    decodeFeaturePayload: decodeFeaturePayload,
    generateQrMatrix: generateQrMatrix,
    renderQrToCanvas: renderQrToCanvas,
    renderQrToSvg: renderQrToSvg,
    startCameraQrScan: startCameraQrScan
  };
}));
