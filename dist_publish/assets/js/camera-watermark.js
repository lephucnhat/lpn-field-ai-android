/* LPN Field AI — Camera Watermark Engine (WGS-84 + VN-2000 + Timestamp + Note) */
(function (root) {
  'use strict';

  function formatVnTime(dateObj) {
    var d = dateObj || new Date();
    function pad(n) { return n < 10 ? '0' + n : '' + n; }
    return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear() +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  function loadImageFromFile(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function (ev) {
        var img = new Image();
        img.onload = function () { resolve(img); };
        img.onerror = function () { reject(new Error('Không đọc được ảnh tải lên')); };
        img.src = ev.target.result;
      };
      reader.onerror = function () { reject(new Error('Lỗi đọc tệp ảnh')); };
      reader.readAsDataURL(file);
    });
  }

  function stampWatermark(file, meta) {
    var info = meta || {};
    return loadImageFromFile(file).then(function (img) {
      var maxW = 1280;
      var w = img.naturalWidth || img.width;
      var h = img.naturalHeight || img.height;
      if (w > maxW) {
        h = Math.round((h * maxW) / w);
        w = maxW;
      }
      var canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);

      var fontSize = Math.max(14, Math.round(w * 0.022));
      var lineH = Math.round(fontSize * 1.45);
      var padX = Math.round(w * 0.022);
      var padY = Math.round(fontSize * 0.7);
      var boxH = lineH * 3 + padY * 2;

      ctx.fillStyle = 'rgba(10, 22, 18, 0.78)';
      ctx.fillRect(0, h - boxH, w, boxH);

      // Gold accent bar
      ctx.fillStyle = '#f5c542';
      ctx.fillRect(0, h - boxH, w, 4);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold ' + fontSize + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      ctx.textBaseline = 'top';

      var accText = (typeof info.accuracy === 'number') ? ('\u00b1' + info.accuracy.toFixed(1) + ' m') : 'Ch\u01b0a r\u00f5';
      var line1 = 'LPN Field AI  |  ' + formatVnTime(info.timestamp) + '  |  Sai s\u1ed1 GPS: ' + accText;

      var wgsText = (typeof info.lat === 'number' && typeof info.lon === 'number')
        ? (info.lat.toFixed(6) + ', ' + info.lon.toFixed(6))
        : 'Ch\u01b0a c\u00f3 GPS';
      var vnText = (info.vn2000 && !isNaN(info.vn2000.xNorth))
        ? ('X=' + info.vn2000.xNorth.toFixed(2) + ' Y=' + info.vn2000.yEast.toFixed(2) + ' (' + (info.provinceName || 'QT') + ' ' + info.vn2000.lon0 + '\u00b0)')
        : 'VN-2000: —';
      var line2 = 'WGS-84: ' + wgsText + '  |  ' + vnText;

      ctx.fillStyle = '#fde68a';
      ctx.fillText(line1, padX, h - boxH + padY);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 ' + Math.round(fontSize * 0.92) + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      ctx.fillText(line2, padX, h - boxH + padY + lineH);

      var noteStr = (info.note && info.note.trim()) ? info.note.trim().slice(0, 90) : 'Kh\u1ea3o s\u00e1t hi\u1ec7n tr\u01b0\u1eddng';
      ctx.fillStyle = '#d1fae5';
      ctx.fillText('Ghi ch\u00fa: ' + noteStr, padX, h - boxH + padY + lineH * 2);

      var dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      var sizeKB = Math.round((dataUrl.length * 0.75) / 1024);
      return {
        dataUrl: dataUrl,
        sizeKB: sizeKB,
        width: w,
        height: h,
        takenAt: new Date().toISOString()
      };
    });
  }

  root.LPN_CAMERA = {
    stampWatermark: stampWatermark
  };
}(typeof self !== 'undefined' ? self : this));
