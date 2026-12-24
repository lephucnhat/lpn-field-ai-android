/* LPN Field AI V03 — Lightweight Pure-JS PKZIP Creator & Reader (UMD: Browser + Node)
 * Supports IEEE 802.3 CRC-32, UTF-8 filenames (flag 0x0800), Method 0 (STORE) and Method 8 (DEFLATE).
 * Compatible with Python zipfile, QGIS, Windows Explorer, macOS/iOS Files.
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LPN_ZIP = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CRC_TABLE = (function () {
    var tbl = new Uint32Array(256);
    for (var i = 0; i < 256; i++) {
      var c = i;
      for (var k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      tbl[i] = c >>> 0;
    }
    return tbl;
  }());

  function crc32(bytes) {
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function toUtf8Bytes(input) {
    if (input instanceof Uint8Array) return input;
    if (typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer) {
      return new Uint8Array(input);
    }
    var str = String(input === undefined || input === null ? '' : input);
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str);
    }
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var cp = str.charCodeAt(i);
      if (cp < 0x80) out.push(cp);
      else if (cp < 0x800) {
        out.push(0xC0 | (cp >> 6), 0x80 | (cp & 0x3F));
      } else {
        out.push(0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
      }
    }
    return new Uint8Array(out);
  }

  function fromUtf8Bytes(bytes) {
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8').decode(bytes);
    }
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      out += String.fromCharCode(bytes[i]);
    }
    return out;
  }

  function getNodeZlib() {
    if (typeof require === 'function') {
      try { return require('zlib'); } catch (_e) { return null; }
    }
    return null;
  }

  function readStreamAll(stream) {
    var reader = stream.getReader();
    var chunks = [];
    var total = 0;
    function pump() {
      return reader.read().then(function (res) {
        if (res.done) {
          var out = new Uint8Array(total);
          var pos = 0;
          for (var i = 0; i < chunks.length; i++) {
            out.set(chunks[i], pos);
            pos += chunks[i].length;
          }
          return out;
        }
        chunks.push(res.value);
        total += res.value.length;
        return pump();
      });
    }
    return pump();
  }

  function deflateRaw(bytes) {
    var nz = getNodeZlib();
    if (nz && typeof nz.deflateRawSync === 'function') {
      try {
        var buf = nz.deflateRawSync(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
        return Promise.resolve({ method: 8, data: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) });
      } catch (_e) {
        return Promise.resolve({ method: 0, data: bytes });
      }
    }
    if (typeof CompressionStream === 'function') {
      try {
        var cs = new CompressionStream('deflate-raw');
        var writer = cs.writable.getWriter();
        writer.write(bytes);
        writer.close();
        return readStreamAll(cs.readable).then(function (comp) {
          if (comp.length < bytes.length) return { method: 8, data: comp };
          return { method: 0, data: bytes };
        }).catch(function () {
          return { method: 0, data: bytes };
        });
      } catch (_e2) {
        return Promise.resolve({ method: 0, data: bytes });
      }
    }
    return Promise.resolve({ method: 0, data: bytes });
  }

  function inflateRaw(bytes) {
    var nz = getNodeZlib();
    if (nz && typeof nz.inflateRawSync === 'function') {
      var buf = nz.inflateRawSync(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      return Promise.resolve(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
    }
    if (typeof DecompressionStream === 'function') {
      var ds = new DecompressionStream('deflate-raw');
      var writer = ds.writable.getWriter();
      writer.write(bytes);
      writer.close();
      return readStreamAll(ds.readable);
    }
    return Promise.reject(new Error('Trình duyệt không hỗ trợ giải nén DEFLATE raw'));
  }

  function dosDateTime(dateObj) {
    var d = dateObj || new Date();
    var year = Math.max(1980, d.getFullYear()) - 1980;
    var dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
    var dosDate = (year << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return { dosTime: dosTime & 0xFFFF, dosDate: dosDate & 0xFFFF };
  }

  function createZip(entries, options) {
    var list = Array.isArray(entries) ? entries : [];
    var opts = options || {};
    var wantCompress = opts.compress !== false;
    var dt = dosDateTime(opts.date || new Date());

    var jobs = list.map(function (entry) {
      var nameBytes = toUtf8Bytes(entry.name);
      var rawBytes = toUtf8Bytes(entry.data);
      var crc = crc32(rawBytes);
      var p = (wantCompress && rawBytes.length > 64)
        ? deflateRaw(rawBytes)
        : Promise.resolve({ method: 0, data: rawBytes });
      return p.then(function (comp) {
        return {
          nameBytes: nameBytes,
          rawSize: rawBytes.length,
          compSize: comp.data.length,
          method: comp.method,
          data: comp.data,
          crc: crc
        };
      });
    });

    return Promise.all(jobs).then(function (items) {
      var localParts = [];
      var centralParts = [];
      var offset = 0;
      var cdSize = 0;

      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var lh = new Uint8Array(30 + it.nameBytes.length);
        var lv = new DataView(lh.buffer);
        lv.setUint32(0, 0x04034B50, true);
        lv.setUint16(4, 20, true);          // version needed
        lv.setUint16(6, 0x0800, true);      // UTF-8 flag
        lv.setUint16(8, it.method, true);
        lv.setUint16(10, dt.dosTime, true);
        lv.setUint16(12, dt.dosDate, true);
        lv.setUint32(14, it.crc, true);
        lv.setUint32(18, it.compSize, true);
        lv.setUint32(22, it.rawSize, true);
        lv.setUint16(26, it.nameBytes.length, true);
        lv.setUint16(28, 0, true);
        lh.set(it.nameBytes, 30);

        localParts.push(lh, it.data);

        var ch = new Uint8Array(46 + it.nameBytes.length);
        var cv = new DataView(ch.buffer);
        cv.setUint32(0, 0x02014B50, true);
        cv.setUint16(4, 20, true);          // version made by
        cv.setUint16(6, 20, true);          // version needed
        cv.setUint16(8, 0x0800, true);      // UTF-8 flag
        cv.setUint16(10, it.method, true);
        cv.setUint16(12, dt.dosTime, true);
        cv.setUint16(14, dt.dosDate, true);
        cv.setUint32(16, it.crc, true);
        cv.setUint32(20, it.compSize, true);
        cv.setUint32(24, it.rawSize, true);
        cv.setUint16(28, it.nameBytes.length, true);
        cv.setUint16(30, 0, true);
        cv.setUint16(32, 0, true);
        cv.setUint16(34, 0, true);
        cv.setUint16(36, 0, true);
        cv.setUint32(38, 0, true);
        cv.setUint32(42, offset, true);
        ch.set(it.nameBytes, 46);

        centralParts.push(ch);
        offset += lh.length + it.data.length;
        cdSize += ch.length;
      }

      var eocd = new Uint8Array(22);
      var ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054B50, true);
      ev.setUint16(4, 0, true);
      ev.setUint16(6, 0, true);
      ev.setUint16(8, items.length, true);
      ev.setUint16(10, items.length, true);
      ev.setUint32(12, cdSize, true);
      ev.setUint32(16, offset, true);
      ev.setUint16(20, 0, true);

      var totalLen = offset + cdSize + eocd.length;
      var out = new Uint8Array(totalLen);
      var pos = 0;
      for (var a = 0; a < localParts.length; a++) {
        out.set(localParts[a], pos);
        pos += localParts[a].length;
      }
      for (var b = 0; b < centralParts.length; b++) {
        out.set(centralParts[b], pos);
        pos += centralParts[b].length;
      }
      out.set(eocd, pos);
      return out;
    });
  }

  function readZip(input) {
    var bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    // Find End of Central Directory (search backwards up to 65557 bytes)
    var minOff = Math.max(0, bytes.length - 65557);
    var eocdOff = -1;
    for (var i = bytes.length - 22; i >= minOff; i--) {
      if (dv.getUint32(i, true) === 0x06054B50) {
        eocdOff = i;
        break;
      }
    }
    if (eocdOff < 0) {
      return Promise.reject(new Error('Tệp không phải định dạng ZIP hợp lệ (thiếu EOCD).'));
    }

    var totalEntries = dv.getUint16(eocdOff + 10, true);
    var cdOffset = dv.getUint32(eocdOff + 16, true);
    var entries = [];
    var pos = cdOffset;

    for (var e = 0; e < totalEntries; e++) {
      if (pos + 46 > bytes.length || dv.getUint32(pos, true) !== 0x02014B50) {
        return Promise.reject(new Error('Cấu trúc Central Directory ZIP bị hỏng.'));
      }
      var method = dv.getUint16(pos + 10, true);
      var expectedCrc = dv.getUint32(pos + 16, true);
      var compSize = dv.getUint32(pos + 20, true);
      var nameLen = dv.getUint16(pos + 28, true);
      var extraLen = dv.getUint16(pos + 30, true);
      var commentLen = dv.getUint16(pos + 32, true);
      var localOff = dv.getUint32(pos + 42, true);
      var nameBytes = bytes.subarray(pos + 46, pos + 46 + nameLen);
      var name = fromUtf8Bytes(nameBytes);
      entries.push({ name: name, method: method, expectedCrc: expectedCrc, compSize: compSize, localOff: localOff });
      pos += 46 + nameLen + extraLen + commentLen;
    }

    var map = new Map();
    var tasks = entries.map(function (ent) {
      if (ent.name.endsWith('/')) return Promise.resolve();
      var lOff = ent.localOff;
      if (lOff + 30 > bytes.length || dv.getUint32(lOff, true) !== 0x04034B50) {
        return Promise.reject(new Error('Local header hỏng cho tệp: ' + ent.name));
      }
      var lNameLen = dv.getUint16(lOff + 26, true);
      var lExtraLen = dv.getUint16(lOff + 28, true);
      var dataStart = lOff + 30 + lNameLen + lExtraLen;
      var compSlice = bytes.subarray(dataStart, dataStart + ent.compSize);

      var decodeP;
      if (ent.method === 0) decodeP = Promise.resolve(new Uint8Array(compSlice));
      else if (ent.method === 8) decodeP = inflateRaw(compSlice);
      else return Promise.reject(new Error('Phương thức nén ZIP không hỗ trợ: ' + ent.method));

      return decodeP.then(function (data) {
        var actualCrc = crc32(data);
        if (actualCrc !== ent.expectedCrc) {
          throw new Error('CRC-32 không khớp cho tệp: ' + ent.name);
        }
        map.set(ent.name, data);
      });
    });

    return Promise.all(tasks).then(function () { return map; });
  }

  return {
    crc32: crc32,
    toUtf8Bytes: toUtf8Bytes,
    fromUtf8Bytes: fromUtf8Bytes,
    createZip: createZip,
    readZip: readZip
  };
}));
