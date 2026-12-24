/* LPN Field AI — VN-2000 <-> WGS-84 Geodesy Engine (UMD: Browser + Node)
 * Official Decision 05/2007/QĐ-BTNMT 7-parameter Helmert + Transverse Mercator
 * PROJ string verified against pyproj:
 *   +proj=tmerc +lat_0=0 +lon_0=<lon0> +k=0.9999 +x_0=500000 +y_0=0
 *   +ellps=WGS84 +towgs84=-191.90441429,-39.30318279,-111.45032835,
 *                         0.00928836,-0.01975479,0.00427372,-0.252906278
 *   +units=m +no_defs
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LPN_VN2000 = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DEG2RAD = Math.PI / 180;
  var RAD2DEG = 180 / Math.PI;
  var ARCSEC2RAD = Math.PI / (180 * 3600);

  // WGS-84 Ellipsoid
  var A = 6378137.0;
  var F = 1 / 298.257223563;
  var E2 = 2 * F - F * F;
  var EP2 = E2 / (1 - E2);

  // Decision 05/2007/QĐ-BTNMT 7 parameters (VN-2000 -> WGS-84, Position Vector convention)
  var DX = -191.90441429;
  var DY = -39.30318279;
  var DZ = -111.45032835;
  var RX = 0.00928836 * ARCSEC2RAD;
  var RY = -0.01975479 * ARCSEC2RAD;
  var RZ = 0.00427372 * ARCSEC2RAD;
  var S = 1 + (-0.252906278 * 1e-6);

  // Exact 3x3 rotation matrix R (VN-2000 -> WGS-84) matching PROJ +towgs84 Position Vector
  // [Xw]   [dx]       [  1  -rz   ry ] [Xv]
  // [Yw] = [dy] + s * [ rz    1  -rx ] [Yv]
  // [Zw]   [dz]       [-ry   rx    1 ] [Zv]
  var R = [
    [1, -RZ, RY],
    [RZ, 1, -RX],
    [-RY, RX, 1]
  ];

  function invert3x3(m) {
    var a = m[0][0], b = m[0][1], c = m[0][2];
    var d = m[1][0], e = m[1][1], f = m[1][2];
    var g = m[2][0], h = m[2][1], i = m[2][2];
    var det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    var inv = 1 / det;
    return [
      [(e * i - f * h) * inv, (c * h - b * i) * inv, (b * f - c * e) * inv],
      [(f * g - d * i) * inv, (a * i - c * g) * inv, (c * d - a * f) * inv],
      [(d * h - e * g) * inv, (b * g - a * h) * inv, (a * e - b * d) * inv]
    ];
  }

  var R_INV = invert3x3(R);

  function geodeticToECEF(latDeg, lonDeg, h) {
    var lat = latDeg * DEG2RAD;
    var lon = lonDeg * DEG2RAD;
    var alt = h || 0;
    var sinLat = Math.sin(lat);
    var cosLat = Math.cos(lat);
    var sinLon = Math.sin(lon);
    var cosLon = Math.cos(lon);
    var N = A / Math.sqrt(1 - E2 * sinLat * sinLat);
    return {
      x: (N + alt) * cosLat * cosLon,
      y: (N + alt) * cosLat * sinLon,
      z: (N * (1 - E2) + alt) * sinLat
    };
  }

  function ecefToGeodetic(x, y, z) {
    var p = Math.sqrt(x * x + y * y);
    var lon = Math.atan2(y, x);
    var lat = Math.atan2(z, p * (1 - E2));
    var h = 0;
    for (var i = 0; i < 12; i++) {
      var sinLat = Math.sin(lat);
      var N = A / Math.sqrt(1 - E2 * sinLat * sinLat);
      h = p / Math.cos(lat) - N;
      var nextLat = Math.atan2(z, p * (1 - E2 * (N / (N + h))));
      if (Math.abs(nextLat - lat) < 1e-13) {
        lat = nextLat;
        break;
      }
      lat = nextLat;
    }
    return { lat: lat * RAD2DEG, lon: lon * RAD2DEG, h: h };
  }

  function helmertVN2000ToWGS84(pt) {
    return {
      x: DX + S * (R[0][0] * pt.x + R[0][1] * pt.y + R[0][2] * pt.z),
      y: DY + S * (R[1][0] * pt.x + R[1][1] * pt.y + R[1][2] * pt.z),
      z: DZ + S * (R[2][0] * pt.x + R[2][1] * pt.y + R[2][2] * pt.z)
    };
  }

  function helmertWGS84ToVN2000(pt) {
    var vx = (pt.x - DX) / S;
    var vy = (pt.y - DY) / S;
    var vz = (pt.z - DZ) / S;
    return {
      x: R_INV[0][0] * vx + R_INV[0][1] * vy + R_INV[0][2] * vz,
      y: R_INV[1][0] * vx + R_INV[1][1] * vy + R_INV[1][2] * vz,
      z: R_INV[2][0] * vx + R_INV[2][1] * vy + R_INV[2][2] * vz
    };
  }

  function meridionalArc(phi) {
    var e4 = E2 * E2;
    var e6 = e4 * E2;
    var c0 = 1 - E2 / 4 - (3 * e4) / 64 - (5 * e6) / 256;
    var c2 = (3 * E2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024;
    var c4 = (15 * e4) / 256 + (45 * e6) / 1024;
    var c6 = (35 * e6) / 3072;
    return A * (
      c0 * phi -
      c2 * Math.sin(2 * phi) +
      c4 * Math.sin(4 * phi) -
      c6 * Math.sin(6 * phi)
    );
  }

  // Forward Transverse Mercator (Snyder/Redfearn full precision)
  function latLonToTM(latDeg, lonDeg, lon0Deg, k0, fe, fn) {
    var scale = (k0 === undefined || k0 === null) ? 0.9999 : k0;
    var falseE = (fe === undefined || fe === null) ? 500000.0 : fe;
    var falseN = (fn === undefined || fn === null) ? 0.0 : fn;
    var phi = latDeg * DEG2RAD;
    var lam = lonDeg * DEG2RAD;
    var lam0 = lon0Deg * DEG2RAD;
    var sinPhi = Math.sin(phi);
    var cosPhi = Math.cos(phi);
    var tanPhi = Math.tan(phi);
    var N = A / Math.sqrt(1 - E2 * sinPhi * sinPhi);
    var T = tanPhi * tanPhi;
    var C = EP2 * cosPhi * cosPhi;
    var AA = cosPhi * (lam - lam0);
    var M = meridionalArc(phi);

    var AA2 = AA * AA;
    var AA3 = AA2 * AA;
    var AA4 = AA2 * AA2;
    var AA5 = AA4 * AA;
    var AA6 = AA4 * AA2;

    var easting = falseE + scale * N * (
      AA +
      ((1 - T + C) * AA3) / 6 +
      ((5 - 18 * T + T * T + 72 * C - 58 * EP2) * AA5) / 120
    );

    var northing = falseN + scale * (
      M + N * tanPhi * (
        AA2 / 2 +
        ((5 - T + 9 * C + 4 * C * C) * AA4) / 24 +
        ((61 - 58 * T + T * T + 600 * C - 330 * EP2) * AA6) / 720
      )
    );

    return { easting: easting, northing: northing };
  }

  // Inverse Transverse Mercator (Snyder/Redfearn full precision)
  function tmToLatLon(easting, northing, lon0Deg, k0, fe, fn) {
    var scale = (k0 === undefined || k0 === null) ? 0.9999 : k0;
    var falseE = (fe === undefined || fe === null) ? 500000.0 : fe;
    var falseN = (fn === undefined || fn === null) ? 0.0 : fn;
    var lam0 = lon0Deg * DEG2RAD;

    var e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
    var M = (northing - falseN) / scale;
    var mu = M / (A * (1 - E2 / 4 - (3 * E2 * E2) / 64 - (5 * E2 * E2 * E2) / 256));

    var e12 = e1 * e1;
    var e13 = e12 * e1;
    var e14 = e12 * e12;

    var phi1 = mu +
      ((3 * e1) / 2 - (27 * e13) / 32) * Math.sin(2 * mu) +
      ((21 * e12) / 16 - (55 * e14) / 32) * Math.sin(4 * mu) +
      ((151 * e13) / 96) * Math.sin(6 * mu) +
      ((1097 * e14) / 512) * Math.sin(8 * mu);

    var sin1 = Math.sin(phi1);
    var cos1 = Math.cos(phi1);
    var tan1 = Math.tan(phi1);
    var denom = Math.sqrt(1 - E2 * sin1 * sin1);
    var N1 = A / denom;
    var R1 = (A * (1 - E2)) / (denom * denom * denom);
    var T1 = tan1 * tan1;
    var C1 = EP2 * cos1 * cos1;
    var D = (easting - falseE) / (N1 * scale);

    var D2 = D * D;
    var D3 = D2 * D;
    var D4 = D2 * D2;
    var D5 = D4 * D;
    var D6 = D4 * D2;

    var lat = phi1 - (N1 * tan1 / R1) * (
      D2 / 2 -
      ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * EP2) * D4) / 24 +
      ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * EP2 - 3 * C1 * C1) * D6) / 720
    );

    var lon = lam0 + (
      D -
      ((1 + 2 * T1 + C1) * D3) / 6 +
      ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * EP2 + 24 * T1 * T1) * D5) / 120
    ) / cos1;

    return { lat: lat * RAD2DEG, lon: lon * RAD2DEG };
  }

  function wgs84ToVn2000(lat, lon, lon0, k0, h) {
    var cm = (lon0 === undefined || lon0 === null) ? 106.25 : Number(lon0);
    var scale = (k0 === undefined || k0 === null) ? 0.9999 : Number(k0);
    var ecefW = geodeticToECEF(Number(lat), Number(lon), Number(h) || 0);
    var ecefV = helmertWGS84ToVN2000(ecefW);
    var geoV = ecefToGeodetic(ecefV.x, ecefV.y, ecefV.z);
    var tm = latLonToTM(geoV.lat, geoV.lon, cm, scale, 500000.0, 0.0);
    return {
      easting: tm.easting,
      northing: tm.northing,
      // Chuẩn địa chính VN: X là hướng Bắc (Northing), Y là hướng Đông (Easting)
      xNorth: tm.northing,
      yEast: tm.easting,
      lon0: cm,
      k0: scale
    };
  }

  function vn2000ToWgs84(easting, northing, lon0, k0, h) {
    var cm = (lon0 === undefined || lon0 === null) ? 106.25 : Number(lon0);
    var scale = (k0 === undefined || k0 === null) ? 0.9999 : Number(k0);
    var geoV = tmToLatLon(Number(easting), Number(northing), cm, scale, 500000.0, 0.0);
    var ecefV = geodeticToECEF(geoV.lat, geoV.lon, Number(h) || 0);
    var ecefW = helmertVN2000ToWGS84(ecefV);
    var geoW = ecefToGeodetic(ecefW.x, ecefW.y, ecefW.z);
    return { lat: geoW.lat, lon: geoW.lon };
  }

  // Bảng 63 tỉnh thành theo TT 973/2001/TT-TCĐC (múi chiếu 3°, k0 = 0.9999)
  var PROVINCES_63 = [
    { id: 'QT_63', name: 'Quảng Trị', lon0: 106.25, label: '106°15\u2032', group: '63' },
    { id: 'QB_63', name: 'Quảng Bình', lon0: 106.00, label: '106°00\u2032', group: '63' },
    { id: 'TTH_63', name: 'Thừa Thiên Huế', lon0: 107.00, label: '107°00\u2032', group: '63' },
    { id: 'HN_63', name: 'TP. Hà Nội', lon0: 105.00, label: '105°00\u2032', group: '63' },
    { id: 'HCM_63', name: 'TP. Hồ Chí Minh', lon0: 105.75, label: '105°45\u2032', group: '63' },
    { id: 'DN_63', name: 'TP. Đà Nẵng', lon0: 107.75, label: '107°45\u2032', group: '63' },
    { id: 'HP_63', name: 'TP. Hải Phòng', lon0: 105.75, label: '105°45\u2032', group: '63' },
    { id: 'CT_63', name: 'TP. Cần Thơ', lon0: 105.00, label: '105°00\u2032', group: '63' },
    { id: 'AG_63', name: 'An Giang', lon0: 104.75, label: '104°45\u2032', group: '63' },
    { id: 'BRVT_63', name: 'Bà Rịa – Vũng Tàu', lon0: 107.75, label: '107°45\u2032', group: '63' },
    { id: 'BG_63', name: 'Bắc Giang', lon0: 107.00, label: '107°00\u2032', group: '63' },
    { id: 'BK_63', name: 'Bắc Kạn', lon0: 106.50, label: '106°30\u2032', group: '63' },
    { id: 'BL_63', name: 'Bạc Liêu', lon0: 105.00, label: '105°00\u2032', group: '63' },
    { id: 'BN_63', name: 'Bắc Ninh', lon0: 105.50, label: '105°30\u2032', group: '63' },
    { id: 'BT_63', name: 'Bến Tre', lon0: 105.75, label: '105°45\u2032', group: '63' },
    { id: 'BDI_63', name: 'Bình Định', lon0: 108.25, label: '108°15\u2032', group: '63' },
    { id: 'BD_63', name: 'Bình Dương', lon0: 105.75, label: '105°45\u2032', group: '63' },
    { id: 'BP_63', name: 'Bình Phước', lon0: 106.25, label: '106°15\u2032', group: '63' },
    { id: 'BTH_63', name: 'Bình Thuận', lon0: 108.50, label: '108°30\u2032', group: '63' },
    { id: 'CM_63', name: 'Cà Mau', lon0: 104.50, label: '104°30\u2032', group: '63' },
    { id: 'CB_63', name: 'Cao Bằng', lon0: 105.75, label: '105°45\u2032', group: '63' },
    { id: 'DL_63', name: 'Đắk Lắk', lon0: 108.50, label: '108°30\u2032', group: '63' },
    { id: 'DNO_63', name: 'Đắk Nông', lon0: 108.50, label: '108°30\u2032', group: '63' },
    { id: 'DB_63', name: 'Điện Biên', lon0: 103.00, label: '103°00\u2032', group: '63' },
    { id: 'DNA_63', name: 'Đồng Nai', lon0: 107.75, label: '107°45\u2032', group: '63' },
    { id: 'DT_63', name: 'Đồng Tháp', lon0: 105.00, label: '105°00\u2032', group: '63' },
    { id: 'GL_63', name: 'Gia Lai', lon0: 108.50, label: '108°30\u2032', group: '63' },
    { id: 'HG_63', name: 'Hà Giang', lon0: 105.50, label: '105°30\u2032', group: '63' },
    { id: 'HNA_63', name: 'Hà Nam', lon0: 105.00, label: '105°00\u2032', group: '63' },
    { id: 'HT_63', name: 'Hà Tĩnh', lon0: 105.50, label: '105°30\u2032', group: '63' },
    { id: 'HD_63', name: 'Hải Dương', lon0: 105.50, label: '105°30\u2032', group: '63' },
    { id: 'HGI_63', name: 'Hậu Giang', lon0: 105.00, label: '105°00\u2032', group: '63' },
    { id: 'HB_63', name: 'Hòa Bình', lon0: 106.00, label: '106°00\u2032', group: '63' },
    { id: 'HY_63', name: 'Hưng Yên', lon0: 105.50, label: '105°30\u2032', group: '63' },
    { id: 'KH_63', name: 'Khánh Hòa', lon0: 108.25, label: '108°15\u2032', group: '63' },
    { id: 'KG_63', name: 'Kiên Giang', lon0: 104.50, label: '104°30\u2032', group: '63' },
    { id: 'KT_63', name: 'Kon Tum', lon0: 107.50, label: '107°30\u2032', group: '63' },
    { id: 'LC_63', name: 'Lai Châu', lon0: 103.00, label: '103°00\u2032', group: '63' },
    { id: 'LD_63', name: 'Lâm Đồng', lon0: 107.75, label: '107°45\u2032', group: '63' },
    { id: 'LS_63', name: 'Lạng Sơn', lon0: 107.25, label: '107°15\u2032', group: '63' },
    { id: 'LCA_63', name: 'Lào Cai', lon0: 104.75, label: '104°45\u2032', group: '63' },
    { id: 'LA_63', name: 'Long An', lon0: 105.75, label: '105°45\u2032', group: '63' },
    { id: 'ND_63', name: 'Nam Định', lon0: 105.50, label: '105°30\u2032', group: '63' },
    { id: 'NA_63', name: 'Nghệ An', lon0: 104.75, label: '104°45\u2032', group: '63' },
    { id: 'NB_63', name: 'Ninh Bình', lon0: 105.00, label: '105°00\u2032', group: '63' },
    { id: 'NT_63', name: 'Ninh Thuận', lon0: 108.25, label: '108°15\u2032', group: '63' },
    { id: 'PT_63', name: 'Phú Thọ', lon0: 104.75, label: '104°45\u2032', group: '63' },
    { id: 'PY_63', name: 'Phú Yên', lon0: 108.50, label: '108°30\u2032', group: '63' },
    { id: 'QNA_63', name: 'Quảng Nam', lon0: 107.75, label: '107°45\u2032', group: '63' },
    { id: 'QNG_63', name: 'Quảng Ngãi', lon0: 108.00, label: '108°00\u2032', group: '63' },
    { id: 'QN_63', name: 'Quảng Ninh', lon0: 107.75, label: '107°45\u2032', group: '63' },
    { id: 'ST_63', name: 'Sóc Trăng', lon0: 105.50, label: '105°30\u2032', group: '63' },
    { id: 'SL_63', name: 'Sơn La', lon0: 104.00, label: '104°00\u2032', group: '63' },
    { id: 'TN_63', name: 'Tây Ninh', lon0: 105.50, label: '105°30\u2032', group: '63' },
    { id: 'TB_63', name: 'Thái Bình', lon0: 105.50, label: '105°30\u2032', group: '63' },
    { id: 'TNG_63', name: 'Thái Nguyên', lon0: 106.50, label: '106°30\u2032', group: '63' },
    { id: 'TH_63', name: 'Thanh Hóa', lon0: 105.00, label: '105°00\u2032', group: '63' },
    { id: 'TG_63', name: 'Tiền Giang', lon0: 105.75, label: '105°45\u2032', group: '63' },
    { id: 'TV_63', name: 'Trà Vinh', lon0: 105.50, label: '105°30\u2032', group: '63' },
    { id: 'TQ_63', name: 'Tuyên Quang', lon0: 106.00, label: '106°00\u2032', group: '63' },
    { id: 'VL_63', name: 'Vĩnh Long', lon0: 105.50, label: '105°30\u2032', group: '63' },
    { id: 'VP_63', name: 'Vĩnh Phúc', lon0: 105.00, label: '105°00\u2032', group: '63' },
    { id: 'YB_63', name: 'Yên Bái', lon0: 104.75, label: '104°45\u2032', group: '63' }
  ];

  // Danh mục 34 tỉnh/thành sau sáp nhập (lưu ý kiểm tra hồ sơ địa chính cũ theo 63 tỉnh)
  var PROVINCES_34 = [
    { id: 'QT_34', name: 'Quảng Trị (mới — QB+QT)', lon0: 106.00, label: '106°00\u2032', group: '34', note: 'Hồ sơ địa chính cũ QT dùng 106°15\u2032' },
    { id: 'QT_LEGACY', name: 'Quảng Trị (cũ — Xứ Cùa/Cam Lộ)', lon0: 106.25, label: '106°15\u2032', group: '34', note: 'Chuẩn TT 973/2001' },
    { id: 'HUE_34', name: 'TP. Huế', lon0: 107.00, label: '107°00\u2032', group: '34' },
    { id: 'DN_34', name: 'TP. Đà Nẵng (mới)', lon0: 107.75, label: '107°45\u2032', group: '34' },
    { id: 'HN_34', name: 'TP. Hà Nội', lon0: 105.00, label: '105°00\u2032', group: '34' },
    { id: 'HCM_34', name: 'TP. Hồ Chí Minh (mới)', lon0: 105.75, label: '105°45\u2032', group: '34' },
    { id: 'HP_34', name: 'TP. Hải Phòng (mới)', lon0: 105.75, label: '105°45\u2032', group: '34' },
    { id: 'CT_34', name: 'TP. Cần Thơ (mới)', lon0: 105.00, label: '105°00\u2032', group: '34' },
    { id: 'AG_34', name: 'An Giang (mới)', lon0: 104.75, label: '104°45\u2032', group: '34' },
    { id: 'BN_34', name: 'Bắc Ninh (mới)', lon0: 107.00, label: '107°00\u2032', group: '34' },
    { id: 'CM_34', name: 'Cà Mau (mới)', lon0: 104.50, label: '104°30\u2032', group: '34' },
    { id: 'CB_34', name: 'Cao Bằng', lon0: 105.75, label: '105°45\u2032', group: '34' },
    { id: 'DL_34', name: 'Đắk Lắk (mới)', lon0: 108.50, label: '108°30\u2032', group: '34' },
    { id: 'DB_34', name: 'Điện Biên', lon0: 103.00, label: '103°00\u2032', group: '34' },
    { id: 'DNA_34', name: 'Đồng Nai (mới)', lon0: 107.75, label: '107°45\u2032', group: '34' },
    { id: 'DT_34', name: 'Đồng Tháp (mới)', lon0: 105.00, label: '105°00\u2032', group: '34' },
    { id: 'GL_34', name: 'Gia Lai (mới)', lon0: 108.25, label: '108°15\u2032', group: '34' },
    { id: 'HT_34', name: 'Hà Tĩnh', lon0: 105.50, label: '105°30\u2032', group: '34' },
    { id: 'HY_34', name: 'Hưng Yên (mới)', lon0: 105.50, label: '105°30\u2032', group: '34' },
    { id: 'KH_34', name: 'Khánh Hòa (mới)', lon0: 108.25, label: '108°15\u2032', group: '34' },
    { id: 'LC_34', name: 'Lai Châu', lon0: 103.00, label: '103°00\u2032', group: '34' },
    { id: 'LS_34', name: 'Lạng Sơn', lon0: 107.25, label: '107°15\u2032', group: '34' },
    { id: 'LCA_34', name: 'Lào Cai (mới)', lon0: 104.75, label: '104°45\u2032', group: '34' },
    { id: 'LD_34', name: 'Lâm Đồng (mới)', lon0: 107.75, label: '107°45\u2032', group: '34' },
    { id: 'NA_34', name: 'Nghệ An', lon0: 104.75, label: '104°45\u2032', group: '34' },
    { id: 'NB_34', name: 'Ninh Bình (mới)', lon0: 105.00, label: '105°00\u2032', group: '34' },
    { id: 'PT_34', name: 'Phú Thọ (mới)', lon0: 104.75, label: '104°45\u2032', group: '34' },
    { id: 'QNG_34', name: 'Quảng Ngãi (mới)', lon0: 108.00, label: '108°00\u2032', group: '34' },
    { id: 'QN_34', name: 'Quảng Ninh', lon0: 107.75, label: '107°45\u2032', group: '34' },
    { id: 'SL_34', name: 'Sơn La', lon0: 104.00, label: '104°00\u2032', group: '34' },
    { id: 'TN_34', name: 'Tây Ninh (mới)', lon0: 105.75, label: '105°45\u2032', group: '34' },
    { id: 'TNG_34', name: 'Thái Nguyên (mới)', lon0: 106.50, label: '106°30\u2032', group: '34' },
    { id: 'TH_34', name: 'Thanh Hóa', lon0: 105.00, label: '105°00\u2032', group: '34' },
    { id: 'TQ_34', name: 'Tuyên Quang (mới)', lon0: 106.00, label: '106°00\u2032', group: '34' },
    { id: 'VL_34', name: 'Vĩnh Long (mới)', lon0: 105.50, label: '105°30\u2032', group: '34' }
  ];

  function normalizeVi(str) {
    if (!str) return '';
    return String(str)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .trim();
  }

  function formatCoordVN(res) {
    if (!res || isNaN(res.xNorth) || isNaN(res.yEast)) return '—';
    return 'X=' + res.xNorth.toFixed(2) + ' m | Y=' + res.yEast.toFixed(2) + ' m';
  }

  return {
    wgs84ToVn2000: wgs84ToVn2000,
    vn2000ToWgs84: vn2000ToWgs84,
    PROVINCES_63: PROVINCES_63,
    PROVINCES_34: PROVINCES_34,
    normalizeVi: normalizeVi,
    formatCoordVN: formatCoordVN
  };
}));
