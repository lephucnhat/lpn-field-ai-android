/* LPN Field AI V11 — Pure-JS SQLite3 MBTiles Reader (UMD: Browser + Node, 0 CDN, 0 WASM)
 * Supports standard SQLite3 format (header, leaf/interior table B-trees 0x0D/0x05,
 * varints, serial types, overflow pages, metadata + tiles tables, XYZ <-> TMS).
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LPN_MBTILES = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SQLITE_MAGIC = 'SQLite format 3\u0000';

  function decodeUtf8(bytes) {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(bytes);
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }

  function readVarint(bytes, offset) {
    var val = 0;
    for (var i = 0; i < 8; i++) {
      var b = bytes[offset + i];
      val = val * 128 + (b & 0x7F);
      if ((b & 0x80) === 0) return { value: val, length: i + 1 };
    }
    val = val * 256 + bytes[offset + 8];
    return { value: val, length: 9 };
  }

  function readSignedInt(dv, pos, len) {
    if (len === 0) return 0;
    var val = 0;
    var first = dv.getUint8(pos);
    var neg = (first & 0x80) !== 0;
    for (var i = 0; i < len; i++) {
      val = val * 256 + dv.getUint8(pos + i);
    }
    if (neg && len <= 6) {
      val -= Math.pow(2, len * 8);
    }
    return val;
  }

  function createSqliteReader(arrayBuffer) {
    var bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
    if (bytes.length < 100) throw new Error('Tệp .mbtiles quá nhỏ hoặc không hợp lệ.');
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    var magic = '';
    for (var mi = 0; mi < 16; mi++) magic += String.fromCharCode(bytes[mi]);
    if (magic !== SQLITE_MAGIC) {
      throw new Error('Không phải tệp SQLite3 / MBTiles hợp lệ.');
    }

    var rawPageSize = dv.getUint16(16, false);
    var pageSize = rawPageSize === 1 ? 65536 : rawPageSize;
    var reserved = dv.getUint8(20);
    var usableSize = pageSize - reserved;
    var maxLocal = usableSize - 35;
    var minLocal = Math.floor((usableSize - 12) * 32 / 255) - 23;

    function pageOffset(pageNum) {
      return (pageNum - 1) * pageSize;
    }

    function readPayload(startOff, payloadSize) {
      var X = maxLocal;
      var M = minLocal;
      var K = M + ((payloadSize - M) % (usableSize - 4));
      var localSize;
      if (payloadSize <= X) {
        localSize = payloadSize;
      } else if (K <= X) {
        localSize = K;
      } else {
        localSize = M;
      }
      var out = new Uint8Array(payloadSize);
      out.set(bytes.subarray(startOff, startOff + localSize), 0);
      if (localSize < payloadSize) {
        var pos = localSize;
        var nextPage = dv.getUint32(startOff + localSize, false);
        var safety = 0;
        while (nextPage !== 0 && pos < payloadSize && safety < 50000) {
          safety++;
          var pOff = pageOffset(nextPage);
          if (pOff + 4 > bytes.length) break;
          nextPage = dv.getUint32(pOff, false);
          var chunkLen = Math.min(usableSize - 4, payloadSize - pos);
          out.set(bytes.subarray(pOff + 4, pOff + 4 + chunkLen), pos);
          pos += chunkLen;
        }
      }
      return out;
    }

    function parseRecord(recBytes) {
      var rdv = new DataView(recBytes.buffer, recBytes.byteOffset, recBytes.byteLength);
      var hdrInfo = readVarint(recBytes, 0);
      var hdrSize = hdrInfo.value;
      var hPos = hdrInfo.length;
      var serialTypes = [];
      while (hPos < hdrSize) {
        var st = readVarint(recBytes, hPos);
        serialTypes.push(st.value);
        hPos += st.length;
      }
      var dPos = hdrSize;
      var cols = [];
      for (var i = 0; i < serialTypes.length; i++) {
        var s = serialTypes[i];
        if (s === 0) { cols.push(null); }
        else if (s === 1) { cols.push(readSignedInt(rdv, dPos, 1)); dPos += 1; }
        else if (s === 2) { cols.push(readSignedInt(rdv, dPos, 2)); dPos += 2; }
        else if (s === 3) { cols.push(readSignedInt(rdv, dPos, 3)); dPos += 3; }
        else if (s === 4) { cols.push(readSignedInt(rdv, dPos, 4)); dPos += 4; }
        else if (s === 5) { cols.push(readSignedInt(rdv, dPos, 6)); dPos += 6; }
        else if (s === 6) {
          var hi = rdv.getInt32(dPos, false);
          var lo = rdv.getUint32(dPos + 4, false);
          cols.push(hi * 4294967296 + lo);
          dPos += 8;
        } else if (s === 7) {
          cols.push(rdv.getFloat64(dPos, false));
          dPos += 8;
        } else if (s === 8) { cols.push(0); }
        else if (s === 9) { cols.push(1); }
        else if (s >= 12 && (s % 2) === 0) {
          var bLen = (s - 12) / 2;
          cols.push(recBytes.slice(dPos, dPos + bLen));
          dPos += bLen;
        } else if (s >= 13 && (s % 2) === 1) {
          var tLen = (s - 13) / 2;
          cols.push(decodeUtf8(recBytes.subarray(dPos, dPos + tLen)));
          dPos += tLen;
        } else {
          cols.push(null);
        }
      }
      return cols;
    }

    function scanTable(rootPage, onRow, maxRows) {
      var visited = {};
      var count = 0;
      var limit = maxRows || 250000;

      function walk(pageNum) {
        if (pageNum <= 0 || visited[pageNum] || count >= limit) return;
        visited[pageNum] = true;
        var pOff = pageOffset(pageNum);
        var hdrBase = (pageNum === 1) ? 100 : 0;
        if (pOff + hdrBase + 8 > bytes.length) return;
        var pageType = dv.getUint8(pOff + hdrBase);
        var cellCount = dv.getUint16(pOff + hdrBase + 3, false);

        if (pageType === 0x0D) {
          // Leaf table B-tree page
          var ptrBase = pOff + hdrBase + 8;
          for (var i = 0; i < cellCount && count < limit; i++) {
            var cellPtr = dv.getUint16(ptrBase + i * 2, false);
            var cOff = pOff + cellPtr;
            var pInfo = readVarint(bytes, cOff);
            var rInfo = readVarint(bytes, cOff + pInfo.length);
            var payload = readPayload(cOff + pInfo.length + rInfo.length, pInfo.value);
            var row = parseRecord(payload);
            count++;
            if (onRow(row, rInfo.value) === false) { count = limit; return; }
          }
        } else if (pageType === 0x05) {
          // Interior table B-tree page
          var rightChild = dv.getUint32(pOff + hdrBase + 8, false);
          var ptrBase5 = pOff + hdrBase + 12;
          for (var j = 0; j < cellCount && count < limit; j++) {
            var cp5 = dv.getUint16(ptrBase5 + j * 2, false);
            var leftChild = dv.getUint32(pOff + cp5, false);
            walk(leftChild);
          }
          walk(rightChild);
        }
      }

      walk(rootPage);
      return count;
    }

    return {
      pageSize: pageSize,
      scanTable: scanTable
    };
  }

  function detectTileMime(tileBytes) {
    if (!tileBytes || tileBytes.length < 4) return 'application/octet-stream';
    if (tileBytes[0] === 0x89 && tileBytes[1] === 0x50 && tileBytes[2] === 0x4E && tileBytes[3] === 0x47) return 'image/png';
    if (tileBytes[0] === 0xFF && tileBytes[1] === 0xD8 && tileBytes[2] === 0xFF) return 'image/jpeg';
    if (tileBytes[0] === 0x52 && tileBytes[1] === 0x49 && tileBytes[2] === 0x46 && tileBytes[3] === 0x46) return 'image/webp';
    if (tileBytes[0] === 0x1F && tileBytes[1] === 0x8B) return 'application/x-protobuf-gzip';
    return 'application/octet-stream';
  }

  function openMbTiles(arrayBuffer) {
    var sqlite = createSqliteReader(arrayBuffer);
    var tables = {};
    sqlite.scanTable(1, function (row) {
      // sqlite_master: type, name, tbl_name, rootpage, sql
      if (row[0] === 'table' && typeof row[1] === 'string' && typeof row[3] === 'number') {
        tables[row[1].toLowerCase()] = row[3];
      }
    });

    var metadata = {};
    if (tables.metadata) {
      sqlite.scanTable(tables.metadata, function (row) {
        if (typeof row[0] === 'string') metadata[row[0]] = row[1];
      });
    }

    var tileMap = {};
    var tileCount = 0;
    var minZoom = 99, maxZoom = -1;
    var sampleMime = 'image/png';

    function indexTile(z, x, tmsY, data) {
      if (!(data instanceof Uint8Array) || data.length === 0) return;
      var xyzY = (Math.pow(2, z) - 1) - tmsY;
      var key = z + '/' + x + '/' + xyzY;
      if (tileCount === 0) sampleMime = detectTileMime(data);
      tileMap[key] = data;
      tileCount++;
      if (z < minZoom) minZoom = z;
      if (z > maxZoom) maxZoom = z;
    }

    if (tables.tiles) {
      sqlite.scanTable(tables.tiles, function (row) {
        // tiles: zoom_level, tile_column, tile_row, tile_data
        if (row.length >= 4 && typeof row[0] === 'number' && typeof row[1] === 'number' && typeof row[2] === 'number') {
          indexTile(row[0], row[1], row[2], row[3]);
        }
      });
    } else if (tables.map && tables.images) {
      var images = {};
      sqlite.scanTable(tables.images, function (row) {
        if (row.length >= 2 && row[1] !== null) images[String(row[1])] = row[0];
      });
      sqlite.scanTable(tables.map, function (row) {
        if (row.length >= 4 && images[String(row[3])]) {
          indexTile(row[0], row[1], row[2], images[String(row[3])]);
        }
      });
    } else {
      throw new Error('Tệp MBTiles thiếu bảng tiles hoặc map/images.');
    }

    var format = metadata.format || (sampleMime === 'image/jpeg' ? 'jpg' : (sampleMime === 'image/webp' ? 'webp' : (sampleMime.indexOf('protobuf') >= 0 ? 'pbf' : 'png')));
    var bounds = null;
    if (typeof metadata.bounds === 'string') {
      var parts = metadata.bounds.split(',').map(Number);
      if (parts.length === 4 && parts.every(function (v) { return !isNaN(v); })) bounds = parts;
    }

    return {
      metadata: metadata,
      name: metadata.name || 'MBTiles Offline',
      format: format,
      mime: sampleMime,
      tileCount: tileCount,
      minZoom: tileCount ? minZoom : 0,
      maxZoom: tileCount ? maxZoom : 18,
      bounds: bounds,
      getTile: function (z, x, xyzY) {
        return tileMap[z + '/' + x + '/' + xyzY] || null;
      },
      getTileKeys: function () {
        return Object.keys(tileMap);
      },
      createLeafletLayer: function (L) {
        var selfMb = this;
        var MbLayer = L.GridLayer.extend({
          createTile: function (coords, done) {
            var data = selfMb.getTile(coords.z, coords.x, coords.y);
            if (!data) {
              var empty = document.createElement('canvas');
              empty.width = 1; empty.height = 1;
              done(null, empty);
              return empty;
            }
            if (selfMb.format === 'pbf' || selfMb.mime.indexOf('protobuf') >= 0) {
              var cv = document.createElement('canvas');
              cv.width = 256; cv.height = 256;
              var ctx = cv.getContext('2d');
              ctx.strokeStyle = 'rgba(16,185,129,0.75)';
              ctx.strokeRect(0, 0, 256, 256);
              ctx.fillStyle = '#064e3b';
              ctx.font = 'bold 11px monospace';
              ctx.fillText('MVT ' + coords.z + '/' + coords.x + '/' + coords.y, 10, 22);
              done(null, cv);
              return cv;
            }
            var img = document.createElement('img');
            img.alt = '';
            var url = URL.createObjectURL(new Blob([data], { type: selfMb.mime }));
            img.onload = function () { URL.revokeObjectURL(url); done(null, img); };
            img.onerror = function () { URL.revokeObjectURL(url); done(null, img); };
            img.src = url;
            return img;
          }
        });
        return new MbLayer({ minZoom: this.minZoom, maxZoom: this.maxZoom });
      }
    };
  }

  return {
    createSqliteReader: createSqliteReader,
    detectTileMime: detectTileMime,
    openMbTiles: openMbTiles
  };
}));
