/* LPN Field AI V11 — 4-Language Field i18n (VI / EN / LO / ID) — UMD Browser + Node */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LPN_I18N = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DICTS = {
    vi: {
      tab_map: 'Bản đồ',
      tab_otc: 'OTC Rừng',
      tab_form: 'Biểu mẫu AI',
      tab_data: 'Dữ liệu',
      tab_team: 'Tổ đội & Cơm',
      tab_settings: 'Cài đặt',
      btn_gps: '📡 Bật GPS',
      btn_pin: '📍 Chấm GPS',
      btn_save_form: '💾 Lưu hồ sơ',
      btn_pocket: '🌙 Đút túi OLED',
      btn_more_map: '🧰 Công cụ mở rộng (Nạp SHP / MBTiles / GeoTIFF / DEM / La bàn / Mẫu)',
      btn_qgis_zip: '📦 Gói QGIS (.zip)',
      btn_eudr: '🌿 EUDR CCW',
      btn_dxf: '📐 CAD (.dxf)',
      btn_print_map: '🖨️ In A4–A0',
      btn_backup: '💾 .lpn-backup',
      btn_restore: '♻️ Khôi phục',
      btn_copilot: '🤖 [AI 3] Kiểm lỗi',
      btn_more_data: '📂 Định dạng & Tiện ích khác (GeoJSON / KML / GPX / CSV / QR / Plugin QGIS)',
      team_title: 'Quản lý Tổ đội, Chấm công & Chấm cơm Thực địa',
      cloud_title: 'Đồng bộ Đám mây Miễn phí (Google Drive / Sheets Webhook)',
      lang_label: 'Ngôn ngữ giao diện (4 thứ tiếng)',
      mode_point: '• Điểm',
      mode_line: '╱ Tuyến',
      mode_poly: '⬠ Vùng',
      mode_track: '🚶 Bám vết',
      gps_wgs84: 'WGS-84 (GPS)',
      gps_vn2000: 'VN-2000 (X Bắc | Y Đông)',
      gps_acc_alt_compass: 'Sai số / Cao độ / La bàn',
      acc_pending: 'Chưa dò',
      acc_manual: 'Chọn tay',
      layer_sat: '🛰️ Vệ tinh (Esri)',
      layer_topo: '⛰️ Địa hình (Topo)',
      layer_osm: '🗺️ Bản đồ OSM',
      layer_offline: '📴 Lưới Offline',
      btn_track_start: '▶ Bắt đầu ghi vết GPS',
      btn_track_stop: '⏹ Khép vùng & Lưu',
      map_hint_default: 'Chạm bản đồ, dùng công cụ vẽ bên trái bản đồ hoặc bấm "Chấm GPS".',
      theme_sunlight: 'Nắng gắt',
      theme_sepia: 'Giấy Dó',
      theme_dark: 'Đêm rừng',
      toast_lang_switched: 'Đã chuyển ngôn ngữ'
    },
    en: {
      tab_map: 'Map',
      tab_otc: 'Forest OTC',
      tab_form: 'Form & AI',
      tab_data: 'Data',
      tab_team: 'Team & Meals',
      tab_settings: 'Settings',
      btn_gps: '📡 Start GPS',
      btn_pin: '📍 Pin GPS',
      btn_save_form: '💾 Save Form',
      btn_pocket: '🌙 OLED Pocket',
      btn_more_map: '🧰 More Tools (SHP / MBTiles / GeoTIFF / DEM / Compass / Demo)',
      btn_qgis_zip: '📦 QGIS Pack (.zip)',
      btn_eudr: '🌿 EUDR CCW',
      btn_dxf: '📐 CAD (.dxf)',
      btn_print_map: '🖨️ Print A4–A0',
      btn_backup: '💾 .lpn-backup',
      btn_restore: '♻️ Restore',
      btn_copilot: '🤖 [AI 3] Audit',
      btn_more_data: '📂 More Exports & Tools (GeoJSON / KML / GPX / CSV / QR / QGIS Plugin)',
      team_title: 'Field Team, Attendance & Meal Expense Logbook',
      cloud_title: 'Free Cloud Sync (Google Drive / Sheets Webhook)',
      lang_label: 'Interface Language (4 Languages)',
      mode_point: '• Point',
      mode_line: '╱ Line',
      mode_poly: '⬠ Polygon',
      mode_track: '🚶 Track',
      gps_wgs84: 'WGS-84 (GPS)',
      gps_vn2000: 'VN-2000 (N | E)',
      gps_acc_alt_compass: 'Accuracy / Elev / Compass',
      acc_pending: 'Waiting',
      acc_manual: 'Manual',
      layer_sat: '🛰️ Satellite (Esri)',
      layer_topo: '⛰️ Topographic',
      layer_osm: '🗺️ OpenStreetMap',
      layer_offline: '📴 Offline Grid',
      btn_track_start: '▶ Start GPS Track',
      btn_track_stop: '⏹ Close & Save',
      map_hint_default: 'Tap map, use drawing tools on the left, or press "Pin GPS".',
      theme_sunlight: 'Sunlight',
      theme_sepia: 'Sepia',
      theme_dark: 'Night',
      toast_lang_switched: 'Language switched'
    },
    lo: {
      tab_map: 'ແຜນທີ່',
      tab_otc: 'OTC ປ່າໄມ້',
      tab_form: 'ຟອມ & AI',
      tab_data: 'ຂໍ້ມູນ',
      tab_team: 'ທີມ & ອາຫານ',
      tab_settings: 'ຕັ້ງຄ່າ',
      btn_gps: '📡 ເປີດ GPS',
      btn_pin: '📍 ປັກໝຸດ GPS',
      btn_save_form: '💾 ບັນທຶກຟອມ',
      btn_pocket: '🌙 OLED ໃສ່ຖົງ',
      btn_more_map: '🧰 ເຄື່ອງມືເພີ່ມ (SHP / MBTiles / GeoTIFF / DEM / ເຂັມທິດ)',
      btn_qgis_zip: '📦 ຊຸດ QGIS (.zip)',
      btn_eudr: '🌿 EUDR CCW',
      btn_dxf: '📐 CAD (.dxf)',
      btn_print_map: '🖨️ ພິມ A4–A0',
      btn_backup: '💾 .lpn-backup',
      btn_restore: '♻️ ກູ້ຄືນ',
      btn_copilot: '🤖 [AI 3] ກວດສອບ',
      btn_more_data: '📂 ສົ່ງອອກ & ເຄື່ອງມືອື່ນ (GeoJSON / KML / GPX / CSV / QR)',
      team_title: 'ການຈັດການທີມງານ, ບັນທຶກແຮງງານ & ຄ່າອາຫານ',
      cloud_title: 'ຊິ້ງຂໍ້ມູນຟຣີ (Google Drive / Sheets Webhook)',
      lang_label: 'ພາສາໜ້າຈໍ (4 ພາສາ)',
      mode_point: '• ຈຸດ',
      mode_line: '╱ ເສັ້ນ',
      mode_poly: '⬠ ພື້ນທີ່',
      mode_track: '🚶 ບັນທຶກທາງ',
      gps_wgs84: 'WGS-84 (GPS)',
      gps_vn2000: 'VN-2000 (X ເໜືອ | Y ຕາເວັນອອກ)',
      gps_acc_alt_compass: 'ຄວາມແມ່ນຍຳ / ຄວາມສູງ / ເຂັມທິດ',
      acc_pending: 'ລໍຖ້າ',
      acc_manual: 'ເລືອກເອງ',
      layer_sat: '🛰️ ດາວທຽມ (Esri)',
      layer_topo: '⛰️ ພູມສັນຖານ',
      layer_osm: '🗺️ ແຜນທີ່ OSM',
      layer_offline: '📴 ຕາຂ່າຍ Offline',
      btn_track_start: '▶ ເລີ່ມບັນທຶກ GPS',
      btn_track_stop: '⏹ ປິດພື້ນທີ່ & ບັນທຶກ',
      map_hint_default: 'ແຕະແຜນທີ່, ໃຊ້ເຄື່ອງມືແຕ້ມດ້ານຊ້າຍ ຫຼື ກົດ "ປັກໝຸດ GPS".',
      theme_sunlight: 'ກາງແດດ',
      theme_sepia: 'ເຈ້ຍອ່ອນ',
      theme_dark: 'ກາງຄືນ',
      toast_lang_switched: 'ປ່ຽນພາສາແລ້ວ'
    },
    id: {
      tab_map: 'Peta',
      tab_otc: 'Plot OTC',
      tab_form: 'Formulir AI',
      tab_data: 'Data',
      tab_team: 'Tim & Makan',
      tab_settings: 'Pengaturan',
      btn_gps: '📡 Nyalakan GPS',
      btn_pin: '📍 Titik GPS',
      btn_save_form: '💾 Simpan Data',
      btn_pocket: '🌙 OLED Saku',
      btn_more_map: '🧰 Alat Lanjutan (SHP / MBTiles / GeoTIFF / DEM / Kompas)',
      btn_qgis_zip: '📦 Paket QGIS (.zip)',
      btn_eudr: '🌿 EUDR CCW',
      btn_dxf: '📐 CAD (.dxf)',
      btn_print_map: '🖨️ Cetak A4–A0',
      btn_backup: '💾 .lpn-backup',
      btn_restore: '♻️ Pulihkan',
      btn_copilot: '🤖 [AI 3] Audit',
      btn_more_data: '📂 Ekspor & Alat Lain (GeoJSON / KML / GPX / CSV / QR)',
      team_title: 'Tim Lapangan, Absensi & Buku Biaya Makan',
      cloud_title: 'Sinkronisasi Gratis (Google Drive / Sheets Webhook)',
      lang_label: 'Bahasa Antarmuka (4 Bahasa)',
      mode_point: '• Titik',
      mode_line: '╱ Garis',
      mode_poly: '⬠ Poligon',
      mode_track: '🚶 Rekam Rute',
      gps_wgs84: 'WGS-84 (GPS)',
      gps_vn2000: 'VN-2000 (U | T)',
      gps_acc_alt_compass: 'Akurasi / Elev / Kompas',
      acc_pending: 'Menunggu',
      acc_manual: 'Manual',
      layer_sat: '🛰️ Satelit (Esri)',
      layer_topo: '⛰️ Topografi',
      layer_osm: '🗺️ Peta OSM',
      layer_offline: '📴 Grid Offline',
      btn_track_start: '▶ Mulai Rekam GPS',
      btn_track_stop: '⏹ Tutup & Simpan',
      map_hint_default: 'Ketuk peta, gunakan alat gambar di kiri, atau tekan "Titik GPS".',
      theme_sunlight: 'Terang',
      theme_sepia: 'Sepia',
      theme_dark: 'Malam',
      toast_lang_switched: 'Bahasa diubah'
    }
  };

  function t(key, lang) {
    var dict = DICTS[lang] || DICTS.vi;
    return dict[key] || DICTS.vi[key] || key;
  }

  function applyLanguage(lang) {
    if (typeof document === 'undefined') return;
    var active = DICTS[lang] ? lang : 'vi';
    document.documentElement.setAttribute('lang', active);
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      var k = el.getAttribute('data-i18n');
      if (k) el.textContent = t(k, active);
    });
  }

  return {
    DICTS: DICTS,
    SUPPORTED: ['vi', 'en', 'lo', 'id'],
    t: t,
    applyLanguage: applyLanguage
  };
}));
