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

  function parseRecordFromBytes(recBytes) {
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

  function compareIndexKey(cols, target) {
    // Compare (zoom_level, tile_column, tile_row)
    var len = Math.min(3, target.length);
    for (var i = 0; i < len; i++) {
      var a = (i < cols.length && typeof cols[i] === 'number') ? cols[i] : 0;
      var b = target[i];
      if (a < b) return -1;
      if (a > b) return 1;
    }
    return 0;
  }

  function createPagedSqliteReader(fileOrBlob, maxCachePages) {
    var totalSize = fileOrBlob.size;
    var cacheLimit = maxCachePages || 128;
    var cache = new Map();
    var bytesRead = 0;
    var pageLoads = 0;

    function readSlice(start, end) {
      var clampedEnd = Math.min(end, totalSize);
      if (start >= clampedEnd) return Promise.resolve(new Uint8Array(0));
      bytesRead += (clampedEnd - start);
      return fileOrBlob.slice(start, clampedEnd).arrayBuffer().then(function (ab) {
        return new Uint8Array(ab);
      });
    }

    return readSlice(0, 100).then(function (hdr) {
      if (hdr.length < 100) throw new Error('Tệp .mbtiles quá nhỏ hoặc không hợp lệ.');
      var magic = '';
      for (var mi = 0; mi < 16; mi++) magic += String.fromCharCode(hdr[mi]);
      if (magic !== SQLITE_MAGIC) throw new Error('Không phải tệp SQLite3 / MBTiles hợp lệ.');

      var hdv = new DataView(hdr.buffer, hdr.byteOffset, hdr.byteLength);
      var rawPageSize = hdv.getUint16(16, false);
      var pageSize = rawPageSize === 1 ? 65536 : rawPageSize;
      var reserved = hdv.getUint8(20);
      var usableSize = pageSize - reserved;
      var maxLocalTable = usableSize - 35;
      var minLocalTable = Math.floor((usableSize - 12) * 32 / 255) - 23;
      var maxLocalIndex = Math.floor((usableSize - 12) * 64 / 255) - 23;
      var minLocalIndex = minLocalTable;

      function getPage(pageNum) {
        if (cache.has(pageNum)) {
          var hit = cache.get(pageNum);
          cache.delete(pageNum);
          cache.set(pageNum, hit);
          return Promise.resolve(hit);
        }
        var off = (pageNum - 1) * pageSize;
        if (off >= totalSize) return Promise.resolve(null);
        pageLoads++;
        return readSlice(off, off + pageSize).then(function (buf) {
          if (cache.size >= cacheLimit) {
            var oldest = cache.keys().next().value;
            cache.delete(oldest);
          }
          cache.set(pageNum, buf);
          return buf;
        });
      }

      function computeLocalSize(payloadSize, isIndex) {
        var X = isIndex ? maxLocalIndex : maxLocalTable;
        var M = isIndex ? minLocalIndex : minLocalTable;
        if (payloadSize <= X) return payloadSize;
        var K = M + ((payloadSize - M) % (usableSize - 4));
        return (K <= X) ? K : M;
      }

      function readPayloadAsync(pageBytes, startOff, payloadSize, isIndex) {
        var localSize = computeLocalSize(payloadSize, isIndex);
        var out = new Uint8Array(payloadSize);
        var copyLocal = Math.min(localSize, pageBytes.length - startOff, payloadSize);
        if (copyLocal > 0) out.set(pageBytes.subarray(startOff, startOff + copyLocal), 0);
        if (localSize >= payloadSize) return Promise.resolve(out);

        var dv = new DataView(pageBytes.buffer, pageBytes.byteOffset, pageBytes.byteLength);
        var ovOff = startOff + localSize;
        if (ovOff + 4 > pageBytes.length) return Promise.resolve(out);
        var nextPage = dv.getUint32(ovOff, false);
        var pos = localSize;
        var steps = 0;

        function followOverflow() {
          if (nextPage === 0 || pos >= payloadSize || steps >= 65536) return Promise.resolve(out);
          steps++;
          var off = (nextPage - 1) * pageSize;
          if (off + 4 > totalSize) return Promise.resolve(out);
          var chunkLen = Math.min(usableSize - 4, payloadSize - pos);
          // Bypass LRU cache for single-use overflow pages so 512KB page cache stays hot for B-tree nodes!
          return readSlice(off, off + 4 + chunkLen).then(function (ovBuf) {
            if (ovBuf.length < 4) return out;
            var odv = new DataView(ovBuf.buffer, ovBuf.byteOffset, ovBuf.byteLength);
            nextPage = odv.getUint32(0, false);
            var take = Math.min(chunkLen, ovBuf.length - 4);
            if (take > 0) out.set(ovBuf.subarray(4, 4 + take), pos);
            pos += take;
            return followOverflow();
          });
        }

        return followOverflow();
      }

      function scanTableAsync(rootPage, onRow, maxRows) {
        var visited = {};
        var count = 0;
        var limit = maxRows || 250000;

        function walk(pageNum) {
          if (pageNum <= 0 || visited[pageNum] || count >= limit) return Promise.resolve();
          visited[pageNum] = true;
          return getPage(pageNum).then(function (pBytes) {
            if (!pBytes) return;
            var dv = new DataView(pBytes.buffer, pBytes.byteOffset, pBytes.byteLength);
            var hdrBase = (pageNum === 1) ? 100 : 0;
            if (hdrBase + 8 > pBytes.length) return;
            var pageType = dv.getUint8(hdrBase);
            var cellCount = dv.getUint16(hdrBase + 3, false);

            if (pageType === 0x0D) {
              var ptrBase = hdrBase + 8;
              var i = 0;
              function nextCell() {
                if (i >= cellCount || count >= limit) return Promise.resolve();
                var cellPtr = dv.getUint16(ptrBase + i * 2, false);
                i++;
                var pInfo = readVarint(pBytes, cellPtr);
                var rInfo = readVarint(pBytes, cellPtr + pInfo.length);
                return readPayloadAsync(pBytes, cellPtr + pInfo.length + rInfo.length, pInfo.value, false).then(function (payload) {
                  var row = parseRecordFromBytes(payload);
                  count++;
                  if (onRow(row, rInfo.value) === false) { count = limit; return; }
                  return nextCell();
                });
              }
              return nextCell();
            } else if (pageType === 0x05) {
              var rightChild = dv.getUint32(hdrBase + 8, false);
              var ptrBase5 = hdrBase + 12;
              var children = [];
              for (var j = 0; j < cellCount; j++) {
                var cp5 = dv.getUint16(ptrBase5 + j * 2, false);
                children.push(dv.getUint32(cp5, false));
              }
              children.push(rightChild);
              var ci = 0;
              function nextChild() {
                if (ci >= children.length || count >= limit) return Promise.resolve();
                var ch = children[ci++];
                return walk(ch).then(nextChild);
              }
              return nextChild();
            }
          });
        }

        return walk(rootPage).then(function () { return count; });
      }

      function scanTableTilePointers(rootPage, onPointer, maxRows) {
        // Fallback for unindexed MBTiles: read ONLY first 3 int columns (z, x, tmsY) from local cell prefix
        var visited = {};
        var count = 0;
        var limit = maxRows || 250000;

        function walk(pageNum) {
          if (pageNum <= 0 || visited[pageNum] || count >= limit) return Promise.resolve();
          visited[pageNum] = true;
          return getPage(pageNum).then(function (pBytes) {
            if (!pBytes) return;
            var dv = new DataView(pBytes.buffer, pBytes.byteOffset, pBytes.byteLength);
            var hdrBase = (pageNum === 1) ? 100 : 0;
            if (hdrBase + 8 > pBytes.length) return;
            var pageType = dv.getUint8(hdrBase);
            var cellCount = dv.getUint16(hdrBase + 3, false);

            if (pageType === 0x0D) {
              var ptrBase = hdrBase + 8;
              for (var i = 0; i < cellCount && count < limit; i++) {
                var cellPtr = dv.getUint16(ptrBase + i * 2, false);
                var pInfo = readVarint(pBytes, cellPtr);
                var rInfo = readVarint(pBytes, cellPtr + pInfo.length);
                var payOff = cellPtr + pInfo.length + rInfo.length;
                if (payOff + 8 <= pBytes.length) {
                  var hdrInf = readVarint(pBytes, payOff);
                  var hp = payOff + hdrInf.length;
                  var sts = [];
                  for (var sIdx = 0; sIdx < 3 && hp < payOff + hdrInf.value; sIdx++) {
                    var stv = readVarint(pBytes, hp);
                    sts.push(stv.value);
                    hp += stv.length;
                  }
                  if (sts.length === 3) {
                    var dp = payOff + hdrInf.value;
                    var vals = [];
                    var ok = true;
                    for (var cIdx = 0; cIdx < 3; cIdx++) {
                      var s = sts[cIdx];
                      if (s === 8) vals.push(0);
                      else if (s === 9) vals.push(1);
                      else if (s >= 1 && s <= 5) {
                        var ln = (s === 5) ? 6 : s;
                        if (dp + ln > pBytes.length) { ok = false; break; }
                        vals.push(readSignedInt(dv, dp, ln));
                        dp += ln;
                      } else { ok = false; break; }
                    }
                    if (ok) {
                      count++;
                      onPointer(vals[0], vals[1], vals[2], pageNum, cellPtr);
                    }
                  }
                }
              }
              return Promise.resolve();
            } else if (pageType === 0x05) {
              var rightChild = dv.getUint32(hdrBase + 8, false);
              var ptrBase5 = hdrBase + 12;
              var children = [];
              for (var j = 0; j < cellCount; j++) {
                var cp5 = dv.getUint16(ptrBase5 + j * 2, false);
                children.push(dv.getUint32(cp5, false));
              }
              children.push(rightChild);
              var ci = 0;
              function nextChild() {
                if (ci >= children.length || count >= limit) return Promise.resolve();
                return walk(children[ci++]).then(nextChild);
              }
              return nextChild();
            }
          });
        }

        return walk(rootPage).then(function () { return count; });
      }

      function readTileAtPointer(pageNum, cellPtr) {
        return getPage(pageNum).then(function (pBytes) {
          if (!pBytes) return null;
          var pInfo = readVarint(pBytes, cellPtr);
          var rInfo = readVarint(pBytes, cellPtr + pInfo.length);
          return readPayloadAsync(pBytes, cellPtr + pInfo.length + rInfo.length, pInfo.value, false).then(function (payload) {
            var row = parseRecordFromBytes(payload);
            return (row && row.length >= 4 && row[3] instanceof Uint8Array) ? row[3] : null;
          });
        });
      }

      function lookupRowByRowid(tableRootPage, targetRowid) {
        var depth = 0;
        function descend(pageNum) {
          if (pageNum <= 0 || depth > 24) return Promise.resolve(null);
          depth++;
          return getPage(pageNum).then(function (pBytes) {
            if (!pBytes) return null;
            var dv = new DataView(pBytes.buffer, pBytes.byteOffset, pBytes.byteLength);
            var hdrBase = (pageNum === 1) ? 100 : 0;
            var pageType = dv.getUint8(hdrBase);
            var cellCount = dv.getUint16(hdrBase + 3, false);

            if (pageType === 0x0D) {
              var ptrBase = hdrBase + 8;
              var lo = 0, hi = cellCount - 1;
              while (lo <= hi) {
                var mid = (lo + hi) >> 1;
                var cellPtr = dv.getUint16(ptrBase + mid * 2, false);
                var pInfo = readVarint(pBytes, cellPtr);
                var rInfo = readVarint(pBytes, cellPtr + pInfo.length);
                if (rInfo.value === targetRowid) {
                  return readPayloadAsync(pBytes, cellPtr + pInfo.length + rInfo.length, pInfo.value, false).then(parseRecordFromBytes);
                } else if (rInfo.value < targetRowid) {
                  lo = mid + 1;
                } else {
                  hi = mid - 1;
                }
              }
              return null;
            } else if (pageType === 0x05) {
              var rightChild = dv.getUint32(hdrBase + 8, false);
              var ptrBase5 = hdrBase + 12;
              var lo5 = 0, hi5 = cellCount - 1;
              var chosenChild = rightChild;
              while (lo5 <= hi5) {
                var mid5 = (lo5 + hi5) >> 1;
                var cp5 = dv.getUint16(ptrBase5 + mid5 * 2, false);
                var childPtr = dv.getUint32(cp5, false);
                var keyInfo = readVarint(pBytes, cp5 + 4);
                if (targetRowid <= keyInfo.value) {
                  chosenChild = childPtr;
                  hi5 = mid5 - 1;
                } else {
                  lo5 = mid5 + 1;
                }
              }
              return descend(chosenChild);
            }
            return null;
          });
        }
        return descend(tableRootPage);
      }

      function lookupRowidByIndex(indexRootPage, targetTuple) {
        var depth = 0;
        function descend(pageNum) {
          if (pageNum <= 0 || depth > 24) return Promise.resolve(null);
          depth++;
          return getPage(pageNum).then(function (pBytes) {
            if (!pBytes) return null;
            var dv = new DataView(pBytes.buffer, pBytes.byteOffset, pBytes.byteLength);
            var hdrBase = (pageNum === 1) ? 100 : 0;
            var pageType = dv.getUint8(hdrBase);
            var cellCount = dv.getUint16(hdrBase + 3, false);

            if (pageType === 0x0A) {
              // Leaf index B-tree page: payload_size_varint + payload (NO separate rowid prefix)
              var ptrBase = hdrBase + 8;
              var lo = 0, hi = cellCount - 1;
              function bsearch() {
                if (lo > hi) return Promise.resolve(null);
                var mid = (lo + hi) >> 1;
                var cOff = dv.getUint16(ptrBase + mid * 2, false);
                var pInfo = readVarint(pBytes, cOff);
                return readPayloadAsync(pBytes, cOff + pInfo.length, pInfo.value, true).then(function (payload) {
                  var cols = parseRecordFromBytes(payload);
                  var cmp = compareIndexKey(cols, targetTuple);
                  if (cmp === 0) {
                    return cols.length >= 4 ? cols[cols.length - 1] : null;
                  } else if (cmp < 0) {
                    lo = mid + 1;
                  } else {
                    hi = mid - 1;
                  }
                  return bsearch();
                });
              }
              return bsearch();
            } else if (pageType === 0x02) {
              // Interior index B-tree page: left_child_4B + payload_size_varint + payload
              var rightChild = dv.getUint32(hdrBase + 8, false);
              var ptrBase2 = hdrBase + 12;
              var lo2 = 0, hi2 = cellCount - 1;
              var nextChild = rightChild;
              function bsearch2() {
                if (lo2 > hi2) return descend(nextChild);
                var mid2 = (lo2 + hi2) >> 1;
                var cOff2 = dv.getUint16(ptrBase2 + mid2 * 2, false);
                var leftChild = dv.getUint32(cOff2, false);
                var pInfo2 = readVarint(pBytes, cOff2 + 4);
                return readPayloadAsync(pBytes, cOff2 + 4 + pInfo2.length, pInfo2.value, true).then(function (payload) {
                  var cols = parseRecordFromBytes(payload);
                  var cmp = compareIndexKey(cols, targetTuple);
                  if (cmp === 0) {
                    return cols.length >= 4 ? cols[cols.length - 1] : null;
                  } else if (cmp > 0) {
                    nextChild = leftChild;
                    hi2 = mid2 - 1;
                  } else {
                    lo2 = mid2 + 1;
                  }
                  return bsearch2();
                });
              }
              return bsearch2();
            }
            return null;
          });
        }
        return descend(indexRootPage);
      }

      return {
        pageSize: pageSize,
        fileSize: totalSize,
        scanTableAsync: scanTableAsync,
        scanTableTilePointers: scanTableTilePointers,
        readTileAtPointer: readTileAtPointer,
        lookupRowidByIndex: lookupRowidByIndex,
        lookupRowByRowid: lookupRowByRowid,
        getStats: function () {
          return {
            pageSize: pageSize,
            fileSizeMB: Math.round((totalSize / (1024 * 1024)) * 100) / 100,
            cachedPages: cache.size,
            cacheLimit: cacheLimit,
            pageLoads: pageLoads,
            bytesReadKB: Math.round(bytesRead / 1024)
          };
        }
      };
    });
  }

  function openMbTilesFile(fileOrBlob) {
    return createPagedSqliteReader(fileOrBlob, 128).then(function (sqlite) {
      var tables = {};
      var tileIndexRoot = null;

      return sqlite.scanTableAsync(1, function (row) {
        if (row[0] === 'table' && typeof row[1] === 'string' && typeof row[3] === 'number') {
          tables[row[1].toLowerCase()] = row[3];
        } else if (
          row[0] === 'index' &&
          typeof row[2] === 'string' && row[2].toLowerCase() === 'tiles' &&
          typeof row[3] === 'number' &&
          typeof row[4] === 'string' &&
          /zoom_level[\s\S]*tile_column[\s\S]*tile_row/i.test(row[4])
        ) {
          tileIndexRoot = row[3];
        }
      }).then(function () {
        if (!tables.tiles) throw new Error('Tệp MBTiles thiếu bảng tiles.');

        var metadata = {};
        var metaPromise = tables.metadata
          ? sqlite.scanTableAsync(tables.metadata, function (row) {
              if (typeof row[0] === 'string') metadata[row[0]] = row[1];
            })
          : Promise.resolve();

        return metaPromise.then(function () {
          var pointerMap = null;
          var pointerCount = 0;
          var minZoom = metadata.minzoom !== undefined ? Number(metadata.minzoom) : 0;
          var maxZoom = metadata.maxzoom !== undefined ? Number(metadata.maxzoom) : 18;
          var tileCache = new Map();
          var TILE_CACHE_MAX = 64;

          var prepPromise;
          if (tileIndexRoot) {
            prepPromise = Promise.resolve();
          } else {
            pointerMap = new Map();
            prepPromise = sqlite.scanTableTilePointers(tables.tiles, function (z, x, tmsY, pageNum, cellPtr) {
              var xyzY = (Math.pow(2, z) - 1) - tmsY;
              pointerMap.set(z + '/' + x + '/' + xyzY, [pageNum, cellPtr]);
              pointerCount++;
              if (pointerCount === 1) { minZoom = z; maxZoom = z; }
              else {
                if (z < minZoom) minZoom = z;
                if (z > maxZoom) maxZoom = z;
              }
            });
          }

          return prepPromise.then(function () {
            var format = metadata.format || 'png';
            var mime = format === 'jpg' || format === 'jpeg'
              ? 'image/jpeg'
              : (format === 'webp' ? 'image/webp' : (format === 'pbf' ? 'application/x-protobuf-gzip' : 'image/png'));
            var bounds = null;
            if (typeof metadata.bounds === 'string') {
              var parts = metadata.bounds.split(',').map(Number);
              if (parts.length === 4 && parts.every(function (v) { return !isNaN(v); })) bounds = parts;
            }

            function getTileAsync(z, x, xyzY) {
              var key = z + '/' + x + '/' + xyzY;
              if (tileCache.has(key)) {
                var c = tileCache.get(key);
                tileCache.delete(key);
                tileCache.set(key, c);
                return Promise.resolve(c);
              }
              var tmsY = (Math.pow(2, z) - 1) - xyzY;
              var p;
              if (tileIndexRoot) {
                p = sqlite.lookupRowidByIndex(tileIndexRoot, [z, x, tmsY]).then(function (rowid) {
                  if (rowid === null || rowid === undefined) return null;
                  return sqlite.lookupRowByRowid(tables.tiles, rowid).then(function (row) {
                    return (row && row.length >= 4 && row[3] instanceof Uint8Array) ? row[3] : null;
                  });
                });
              } else if (pointerMap && pointerMap.has(key)) {
                var ptr = pointerMap.get(key);
                p = sqlite.readTileAtPointer(ptr[0], ptr[1]);
              } else {
                p = Promise.resolve(null);
              }
              return p.then(function (data) {
                if (data) {
                  if (tileCache.size >= TILE_CACHE_MAX) {
                    tileCache.delete(tileCache.keys().next().value);
                  }
                  tileCache.set(key, data);
                }
                return data;
              });
            }

            return {
              mode: 'paged-file-slice',
              indexed: Boolean(tileIndexRoot),
              metadata: metadata,
              name: metadata.name || (fileOrBlob.name || 'MBTiles Offline'),
              format: format,
              mime: mime,
              tileCount: tileIndexRoot ? -1 : pointerCount,
              minZoom: isNaN(minZoom) ? 0 : minZoom,
              maxZoom: isNaN(maxZoom) ? 18 : maxZoom,
              bounds: bounds,
              getTileAsync: getTileAsync,
              getCacheStats: function () {
                var st = sqlite.getStats();
                st.indexed = Boolean(tileIndexRoot);
                st.tileCacheCount = tileCache.size;
                return st;
              },
              createLeafletLayer: function (L) {
                var selfMb = this;
                var MbLayer = L.GridLayer.extend({
                  createTile: function (coords, done) {
                    var img = document.createElement('img');
                    img.alt = '';
                    selfMb.getTileAsync(coords.z, coords.x, coords.y).then(function (data) {
                      if (!data) {
                        done(null, img);
                        return;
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
                        return;
                      }
                      var mimeUse = detectTileMime(data);
                      var url = URL.createObjectURL(new Blob([data], { type: mimeUse !== 'application/octet-stream' ? mimeUse : selfMb.mime }));
                      img.onload = function () { URL.revokeObjectURL(url); done(null, img); };
                      img.onerror = function () { URL.revokeObjectURL(url); done(null, img); };
                      img.src = url;
                    }).catch(function () {
                      done(null, img);
                    });
                    return img;
                  }
                });
                return new MbLayer({ minZoom: this.minZoom, maxZoom: this.maxZoom });
              }
            };
          });
        });
      });
    });
  }

  return {
    createSqliteReader: createSqliteReader,
    createPagedSqliteReader: createPagedSqliteReader,
    detectTileMime: detectTileMime,
    openMbTiles: openMbTiles,
    openMbTilesFile: openMbTilesFile
  };
}));
