/* LPN Field AI V03 — Immortal Data Shield (UMD: Browser + Node)
 * Features:
 * - Pure-JS SHA-256 (works identically on HTTPS, HTTP LAN, Node, Playwright, Zalo WebView)
 * - Persistent Storage API shield (anti-Safari eviction) + real quota usage meter
 * - Single-file .lpn-backup archive (ZIP compressed) with strict SHA-256 integrity verification
 * - Unsaved reminder threshold (3 new plots/records)
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./zip-mini.js'));
  } else {
    root.LPN_BACKUP = factory(root.LPN_ZIP);
  }
}(typeof self !== 'undefined' ? self : this, function (defaultZip) {
  'use strict';

  var REMINDER_THRESHOLD = 3;
  var BACKUP_FORMAT = 'LPN_BACKUP_V3';

  var SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function rotr(x, n) {
    return (x >>> n) | (x << (32 - n));
  }

  function utf8Bytes(input) {
    if (input instanceof Uint8Array) return input;
    if (typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer) return new Uint8Array(input);
    var str = String(input === undefined || input === null ? '' : input);
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
      else out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
    }
    return new Uint8Array(out);
  }

  function sha256Hex(input) {
    var msg = utf8Bytes(input);
    var bitLenHi = Math.floor((msg.length * 8) / 0x100000000);
    var bitLenLo = (msg.length * 8) >>> 0;

    var paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
    var padded = new Uint8Array(paddedLen);
    padded.set(msg, 0);
    padded[msg.length] = 0x80;
    var dv = new DataView(padded.buffer);
    dv.setUint32(paddedLen - 8, bitLenHi, false);
    dv.setUint32(paddedLen - 4, bitLenLo, false);

    var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    var h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    var w = new Uint32Array(64);

    for (var off = 0; off < paddedLen; off += 64) {
      for (var i = 0; i < 16; i++) {
        w[i] = dv.getUint32(off + i * 4, false);
      }
      for (var j = 16; j < 64; j++) {
        var s0 = rotr(w[j - 15], 7) ^ rotr(w[j - 15], 18) ^ (w[j - 15] >>> 3);
        var s1 = rotr(w[j - 2], 17) ^ rotr(w[j - 2], 19) ^ (w[j - 2] >>> 10);
        w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
      }

      var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (var t = 0; t < 64; t++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ ((~e) & g);
        var temp1 = (h + S1 + ch + SHA256_K[t] + w[t]) >>> 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) >>> 0;

        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }

    var words = [h0, h1, h2, h3, h4, h5, h6, h7];
    var hex = '';
    for (var k = 0; k < words.length; k++) {
      hex += ('00000000' + words[k].toString(16)).slice(-8);
    }
    return hex;
  }

  function checkAndRequestPersistence() {
    var result = {
      supported: false,
      persisted: false,
      usageBytes: 0,
      quotaBytes: 0,
      usageMB: 0,
      quotaMB: 0,
      pct: 0,
      statusLabel: 'Nhắc cài ra MH chính để khóa vĩnh viễn'
    };
    if (typeof navigator === 'undefined' || !navigator.storage) {
      return Promise.resolve(result);
    }
    result.supported = true;

    var persistP = Promise.resolve(false);
    if (typeof navigator.storage.persisted === 'function') {
      persistP = navigator.storage.persisted().then(function (already) {
        if (already) return true;
        if (typeof navigator.storage.persist === 'function') {
          return navigator.storage.persist().catch(function () { return false; });
        }
        return false;
      }).catch(function () { return false; });
    }

    var estP = (typeof navigator.storage.estimate === 'function')
      ? navigator.storage.estimate().catch(function () { return {}; })
      : Promise.resolve({});

    return Promise.all([persistP, estP]).then(function (vals) {
      var persisted = !!vals[0];
      var est = vals[1] || {};
      var usage = Number(est.usage || 0);
      var quota = Number(est.quota || 0);
      result.persisted = persisted;
      result.usageBytes = usage;
      result.quotaBytes = quota;
      result.usageMB = Number((usage / (1024 * 1024)).toFixed(2));
      result.quotaMB = Number((quota / (1024 * 1024)).toFixed(1));
      result.pct = quota > 0 ? Math.min(100, Number(((usage / quota) * 100).toFixed(2))) : 0;
      result.statusLabel = persisted
        ? 'Đã khóa bảo vệ'
        : 'Nhắc cài ra MH chính để khóa vĩnh viễn';
      return result;
    });
  }

  function getZip(zipLib) {
    var z = zipLib || defaultZip || (typeof root !== 'undefined' ? root.LPN_ZIP : null);
    if (!z || typeof z.createZip !== 'function') {
      throw new Error('Thiếu thư viện nén cục bộ LPN_ZIP (zip-mini.js)');
    }
    return z;
  }

  function createBackupArchive(payloadObj, zipLib) {
    var z = getZip(zipLib);
    var safePayload = Object.assign({
      features: [],
      otcPlots: [],
      activeTrack: null,
      settings: {},
      meta: {}
    }, payloadObj || {});

    var payloadText = JSON.stringify(safePayload);
    var digest = sha256Hex(payloadText);
    var nowIso = new Date().toISOString();
    var stamp = nowIso.slice(0, 19).replace(/[-:T]/g, '');

    var manifest = {
      format: BACKUP_FORMAT,
      version: 'V03',
      createdAt: nowIso,
      sha256: digest,
      payloadBytes: utf8Bytes(payloadText).length,
      counts: {
        features: Array.isArray(safePayload.features) ? safePayload.features.length : 0,
        otcPlots: Array.isArray(safePayload.otcPlots) ? safePayload.otcPlots.length : 0,
        hasActiveTrack: !!(safePayload.activeTrack && Array.isArray(safePayload.activeTrack.points) && safePayload.activeTrack.points.length)
      }
    };

    var entries = [
      { name: 'manifest.json', data: JSON.stringify(manifest, null, 2) },
      { name: 'backup_payload.json', data: payloadText }
    ];

    return z.createZip(entries, { compress: true }).then(function (bytes) {
      return {
        bytes: bytes,
        sha256: digest,
        manifest: manifest,
        filename: 'LPN_FieldAI_' + stamp + '.lpn-backup'
      };
    });
  }

  function parseAndVerifyBackup(inputBytes, zipLib) {
    var z = getZip(zipLib);
    return z.readZip(inputBytes).then(function (map) {
      var manBytes = map.get('manifest.json');
      var payBytes = map.get('backup_payload.json');
      if (!manBytes || !payBytes) {
        throw new Error('Tệp sao lưu không đúng chuẩn LPN_BACKUP_V3 (thiếu manifest.json hoặc backup_payload.json).');
      }
      var manifest = JSON.parse(z.fromUtf8Bytes(manBytes));
      var payloadText = z.fromUtf8Bytes(payBytes);
      var actualSha = sha256Hex(payloadText);
      if (!manifest || !manifest.sha256 || actualSha !== String(manifest.sha256).toLowerCase()) {
        throw new Error('CẢNH BÁO TOÀN VẸN: Mã băm SHA-256 không khớp! Tệp sao lưu có thể đã bị hỏng hoặc chỉnh sửa.');
      }
      var payload = JSON.parse(payloadText);
      return {
        verified: true,
        sha256: actualSha,
        manifest: manifest,
        payload: payload
      };
    });
  }

  return {
    REMINDER_THRESHOLD: REMINDER_THRESHOLD,
    BACKUP_FORMAT: BACKUP_FORMAT,
    sha256Hex: sha256Hex,
    checkAndRequestPersistence: checkAndRequestPersistence,
    createBackupArchive: createBackupArchive,
    parseAndVerifyBackup: parseAndVerifyBackup
  };
}));
