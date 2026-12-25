/* LPN Field AI V12 — Main Application Controller (Offline-First PWA, Lazy-Loaded, IIFE Strict) */
(function () {
  'use strict';

  var DEFAULT_CENTER = [16.8055, 106.9825]; // Cam Lộ, Quảng Trị (HTX Keo Sơn)
  var DEFAULT_ZOOM = 14;

  var BASE_URLS = {
    satellite: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    topo: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    osm: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
  };

  var state = {
    map: null,
    baseLayers: {},
    activeBaseKey: 'satellite',
    featureLayerGroup: null,
    canvasBatchLayer: null,
    dataListVisibleLimit: 80,
    lastMbtilesHandle: null,
    draftLayerGroup: null,
    offlineOverlayGroup: null,
    gpsMarker: null,
    gpsCircle: null,
    gpsWatchId: null,
    currentGps: null,
    drawMode: 'point',
    draftVertices: [],
    trackPoints: [],
    trackActive: false,
    features: [],
    otcTrees: [],
    otcPhotoDataUrl: null,
    activeProvinceList: '63',
    selectedProvinceId: 'QT_63',
    lon0: 106.25,
    k0: 0.9999,
    provinceName: 'Quảng Trị',
    pendingPhotos: [],
    lastAudit: null,
    lastAiSummary: '',
    lastAi4Text: '',
    fontScale: 1.0,
    theme: 'sunlight',
    swReg: null,
    lastGpsTs: 0,
    gpsAlertTimer: null,
    unsavedBackupCount: 0,
    qrScannerStop: null,
    pendingCrashTrack: null,
    loadedDem: null,
    kalman: null,
    lastSpeedMps: 0,
    stationarySinceTs: Date.now(),
    logisticsEntries: [],
    lang: 'vi'
  };

  function $(id) { return document.getElementById(id); }

  function ensureMods(list) {
    if (!window.LPN_LOADER) return Promise.resolve();
    return window.LPN_LOADER.loadMany(Array.isArray(list) ? list : [list]);
  }

  function haversineMeters(lat1, lon1, lat2, lon2) {
    var R = 6371000;
    var toRad = Math.PI / 180;
    var dLat = (lat2 - lat1) * toRad;
    var dLon = (lon2 - lon1) * toRad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function renderApkDownloadQr() {
    if (!window.LPN_QR || !$('apkDownloadQrCanvas') || $('apkDownloadQrCanvas').getAttribute('data-qr-drawn') === '1') return;
    try {
      var apkUrl = ($('btnDownloadAndroidApk') && $('btnDownloadAndroidApk').href)
        || 'https://github.com/lephucnhat/lpn-field-ai-android/releases/latest/download/LPN-Field-AI-Android.apk';
      window.LPN_QR.renderQrToCanvas($('apkDownloadQrCanvas'), apkUrl, 3);
      $('apkDownloadQrCanvas').setAttribute('data-qr-drawn', '1');
    } catch (_eApkQr) { /* ignore QR render error */ }
  }

  function escapeHtml(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function toast(msg, type) {
    var el = $('toastBar');
    if (!el) return;
    el.textContent = msg;
    el.className = 'toast-bar show ' + (type || 'info');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.className = 'toast-bar'; }, 3600);
  }

  function getProvinceList() {
    return state.activeProvinceList === '34' ? window.LPN_VN2000.PROVINCES_34 : window.LPN_VN2000.PROVINCES_63;
  }

  function getSelectedProvince() {
    var list = getProvinceList();
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === state.selectedProvinceId) return list[i];
    }
    return list[0];
  }

  function updateOnlineBadge() {
    var badge = $('netStatusBadge');
    if (!badge) return;
    var online = navigator.onLine;
    badge.textContent = online ? 'Online' : 'Offline';
    badge.className = 'status-pill ' + (online ? 'pill-online' : 'pill-offline');
  }

  function refreshThemeToggleLabel() {
    var btn = $('btnThemeToggle');
    if (!btn) return;
    var key = state.theme === 'sunlight' ? 'theme_sunlight' : (state.theme === 'warm-sepia' ? 'theme_sepia' : 'theme_dark');
    var fallback = state.theme === 'sunlight' ? 'Nắng gắt' : (state.theme === 'warm-sepia' ? 'Giấy Dó' : 'Đêm rừng');
    btn.textContent = (window.LPN_I18N && window.LPN_I18N.t) ? window.LPN_I18N.t(key, state.lang) : fallback;
  }

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    refreshThemeToggleLabel();
    if ($('settingTheme')) $('settingTheme').value = theme;
    if (window.LPN_DB) window.LPN_DB.setSetting('theme', theme);
    if (window.LPN_OTC) renderOtcView();
  }

  function applyFontScale(scale) {
    var clamped = Math.max(0.9, Math.min(1.25, Number(scale.toFixed(2))));
    state.fontScale = clamped;
    document.documentElement.style.setProperty('--lpn-font-scale', String(clamped));
    if ($('fontScaleLabel')) $('fontScaleLabel').textContent = Math.round(clamped * 100) + '%';
    if (window.LPN_DB) window.LPN_DB.setSetting('fontScale', clamped);
    if (state.map) setTimeout(function () { state.map.invalidateSize(); }, 150);
  }

  function switchTab(tabId) {
    document.querySelectorAll('[role="tab"]').forEach(function (t) {
      var active = t.getAttribute('data-tab') === tabId;
      t.setAttribute('aria-selected', active ? 'true' : 'false');
      t.classList.toggle('active', active);
    });
    document.querySelectorAll('[role="tabpanel"]').forEach(function (p) {
      var active = p.id === 'panel-' + tabId;
      p.hidden = !active;
      p.classList.toggle('active', active);
    });
    if (tabId === 'map' && state.map) setTimeout(function () { state.map.invalidateSize(); }, 100);
    if (tabId === 'data') {
      ensureMods(['backup', 'exporters']).then(function () {
        refreshBackupShield();
        renderDataList();
      }).catch(function () { renderDataList(); });
    }
    if (tabId === 'otc') {
      ensureMods(['otc', 'species', 'ai']).then(function () {
        renderSpeciesQuickList();
        renderOtcView();
      }).catch(function () {});
    }
    if (tabId === 'form') {
      ensureMods(['species', 'ai']).then(function () {
        renderSpeciesQuickList();
      }).catch(function () {});
    }
    if (tabId === 'team') {
      ensureMods(['team', 'cloud']).then(function () {
        if ($('cloudWebhookInput') && window.LPN_CLOUD) $('cloudWebhookInput').value = window.LPN_CLOUD.getWebhookUrl();
        renderLogisticsView();
        updateCloudQueueLabel();
      }).catch(function () {});
    }
    if (tabId === 'settings') {
      refreshTileCacheStats();
      ensureMods(['qr', 'ai']).then(function () {
        renderApkDownloadQr();
        if (window.LPN_AI) {
          window.LPN_AI.detectBackend().then(function () {
            if ($('aiModeStatus')) $('aiModeStatus').textContent = window.LPN_AI.getModeLabel();
          });
        }
      }).catch(function () {});
    }
  }

  function createOfflineCanvasLayer() {
    var OfflineGrid = L.GridLayer.extend({
      createTile: function (coords) {
        var tile = document.createElement('canvas');
        var size = this.getTileSize();
        tile.width = size.x; tile.height = size.y;
        var ctx = tile.getContext('2d');
        ctx.fillStyle = state.theme === 'dark' ? '#111d19' : '#f4efe2';
        ctx.fillRect(0, 0, size.x, size.y);
        ctx.strokeStyle = state.theme === 'dark' ? '#26443a' : '#d5c9b1';
        ctx.lineWidth = 1;
        ctx.strokeRect(0, 0, size.x, size.y);
        ctx.fillStyle = state.theme === 'dark' ? '#6ee7b7' : '#57534e';
        ctx.font = 'bold 11px monospace';
        ctx.fillText('OFFLINE z' + coords.z + ' (' + coords.x + ',' + coords.y + ')', 8, 18);
        return tile;
      }
    });
    return new OfflineGrid({ maxZoom: 21 });
  }

  function attachGeomanControls() {
    if (!state.map || state.map._lpnGeomanAttached) return;
    // Lazy-loaded geoman.min.js registers L.Map.addInitHook after L.map() already ran,
    // so explicitly instantiate L.PM.Map on the existing map instance.
    if (!state.map.pm && window.L && window.L.PM && window.L.PM.Map) {
      state.map.pm = new window.L.PM.Map(state.map);
      state.map.pm.setGlobalOptions({});
    }
    if (!state.map.pm) return;
    state.map._lpnGeomanAttached = true;
    state.map.pm.addControls({
      position: 'topleft',
      drawMarker: true,
      drawCircleMarker: false,
      drawPolyline: true,
      drawRectangle: false,
      drawPolygon: true,
      drawCircle: false,
      drawText: false,
      editMode: true,
      dragMode: true,
      cutPolygon: true,
      removalMode: true,
      rotateMode: false
    });
    state.map.pm.setGlobalOptions({ snappable: true, snapDistance: 20 });

    state.map.on('pm:create', function (e) {
      var geo = e.layer.toGeoJSON();
      var id = 'pm_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
      geo.id = id;
      geo.properties = {
        id: id,
        name: 'Lô vẽ Geoman ' + new Date().toLocaleTimeString('vi-VN'),
        category: 'Lâm nghiệp / Rừng',
        species: ($('fSpecies') && $('fSpecies').value) || 'Chưa xác định',
        status: 'Đang khảo sát',
        severity: 'Thấp',
        notes: 'Vẽ/cắt trực tiếp bằng công cụ cảm ứng Leaflet-Geoman.',
        gpsAccuracy: state.currentGps ? state.currentGps.accuracy : null,
        photos: [],
        createdAt: new Date().toISOString()
      };
      state.map.removeLayer(e.layer);
      state.features.unshift(geo);
      recomputeAllTopology();
      window.LPN_DB.saveFeature(geo).then(function () {
        renderFeaturesOnMap();
        renderDataList();
        toast('Đã lưu đối tượng vẽ bằng Geoman vào IndexedDB!', 'ok');
      });
    });

    state.map.on('pm:edit', function () {
      recomputeAllTopology();
      renderFeaturesOnMap();
    });
  }

  function initMap() {
    var mapEl = $('map');
    if (!mapEl || typeof L === 'undefined') return;

    state.map = L.map('map', {
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      zoomControl: true,
      preferCanvas: true
    });

    if (window.LPN_TILES && window.LPN_TILES.createCachedTileLayer) {
      state.baseLayers.satellite = window.LPN_TILES.createCachedTileLayer('satellite', BASE_URLS.satellite, { maxZoom: 19, attribution: 'Esri Satellite' });
      state.baseLayers.topo = window.LPN_TILES.createCachedTileLayer('topo', BASE_URLS.topo, { maxZoom: 17, attribution: 'OpenTopoMap' });
      state.baseLayers.osm = window.LPN_TILES.createCachedTileLayer('osm', BASE_URLS.osm, { maxZoom: 19, attribution: 'OpenStreetMap' });
    } else {
      state.baseLayers.satellite = L.tileLayer(BASE_URLS.satellite, { maxZoom: 19 });
      state.baseLayers.topo = L.tileLayer(BASE_URLS.topo, { maxZoom: 17 });
      state.baseLayers.osm = L.tileLayer(BASE_URLS.osm, { maxZoom: 19 });
    }
    state.baseLayers.offline = createOfflineCanvasLayer();

    var startKey = navigator.onLine ? 'satellite' : 'offline';
    state.activeBaseKey = startKey;
    state.baseLayers[startKey].addTo(state.map);
    if ($('baseLayerSelect')) $('baseLayerSelect').value = startKey;

    state.offlineOverlayGroup = L.layerGroup().addTo(state.map);
    state.featureLayerGroup = L.layerGroup().addTo(state.map);
    state.draftLayerGroup = L.layerGroup().addTo(state.map);
    state.canvasBatchLayer = createCanvasBatchLayer();

    // Defer Leaflet-Geoman CSS/JS until after first paint so Cold Start stays crisp < 1.5s
    if (state.map.pm) {
      attachGeomanControls();
    } else {
      requestAnimationFrame(function () {
        setTimeout(function () {
          ensureMods('geoman').then(attachGeomanControls).catch(function () {});
        }, 120);
      });
    }

    state.map.on('click', onMapTap);
  }

  function setBaseLayer(key) {
    if (!state.map || !state.baseLayers[key]) return;
    Object.keys(state.baseLayers).forEach(function (k) {
      if (state.map.hasLayer(state.baseLayers[k])) state.map.removeLayer(state.baseLayers[k]);
    });
    state.baseLayers[key].addTo(state.map);
    state.activeBaseKey = key;
    if (key === 'offline') toast('Đã chuyển sang lưới tọa độ 100% Offline.', 'info');
  }

  function onMapTap(ev) {
    if (state.map && state.map.pm && (state.map.pm.globalDrawModeEnabled() || state.map.pm.globalEditModeEnabled() || state.map.pm.globalRemovalModeEnabled() || state.map.pm.globalCutModeEnabled())) {
      return; // Yield to Geoman toolbar
    }
    var lat = ev.latlng.lat;
    var lon = ev.latlng.lng;
    if (state.drawMode === 'track') return;
    if (state.drawMode === 'point') {
      state.draftVertices = [[lon, lat]];
      updateDraftDisplay();
      updateCoordReadout(lat, lon, state.currentGps ? state.currentGps.accuracy : null, state.currentGps ? state.currentGps.altitude : null);
      toast('Đã ghim điểm (' + lat.toFixed(5) + ', ' + lon.toFixed(5) + ').', 'ok');
    } else {
      state.draftVertices.push([lon, lat]);
      updateDraftDisplay();
    }
  }

  function getDraftFeature() {
    if (state.drawMode === 'point' && state.draftVertices.length >= 1) {
      return { type: 'Feature', id: 'draft_pt', geometry: { type: 'Point', coordinates: state.draftVertices[0] }, properties: {} };
    }
    if (state.drawMode === 'line' && state.draftVertices.length >= 2) {
      return { type: 'Feature', id: 'draft_line', geometry: { type: 'LineString', coordinates: state.draftVertices }, properties: {} };
    }
    if ((state.drawMode === 'polygon' || state.drawMode === 'track') && state.draftVertices.length >= 3) {
      return { type: 'Feature', id: 'draft_poly', geometry: { type: 'Polygon', coordinates: [window.LPN_GIS.ensureClosedRing(state.draftVertices)] }, properties: {} };
    }
    return null;
  }

  function updateDraftDisplay() {
    if (!state.draftLayerGroup) return;
    state.draftLayerGroup.clearLayers();
    state.draftVertices.forEach(function (c, i) {
      L.circleMarker([c[1], c[0]], { radius: i === 0 ? 8 : 6, color: '#fff', weight: 2, fillColor: i === 0 ? '#dc2626' : '#f59e0b', fillOpacity: 1 }).addTo(state.draftLayerGroup);
    });
    var draft = getDraftFeature();
    var metricsBox = $('liveMetricBar');
    var warnBox = $('eudrWarningBanner');
    if (warnBox) warnBox.hidden = true;
    if (state.draftVertices.length === 0) {
      if (metricsBox) metricsBox.textContent = 'Chạm bản đồ, dùng công cụ Leaflet-Geoman (trái bản đồ) hoặc bấm "Chấm GPS".';
      return;
    }
    if (!draft) {
      if (metricsBox) metricsBox.textContent = 'Đang vẽ ' + state.drawMode + ': ' + state.draftVertices.length + ' đỉnh.';
      return;
    }
    if (draft.geometry.type !== 'Point' && !window.turf) {
      if (metricsBox) metricsBox.textContent = 'Đang nạp lõi hình học Turf.js…';
      ensureMods('turf').then(updateDraftDisplay).catch(function () {});
      return;
    }
    var m = window.LPN_GIS.analyzeGeometry(draft, state.features);
    if (draft.geometry.type === 'LineString') {
      L.polyline(draft.geometry.coordinates.map(function (c) { return [c[1], c[0]]; }), { color: '#f59e0b', weight: 4, dashArray: '6 4' }).addTo(state.draftLayerGroup);
      if (metricsBox) metricsBox.textContent = 'Tuyến (' + m.vertexCount + ' đỉnh): ' + m.lengthM.toFixed(1) + ' m (' + m.lengthKm.toFixed(3) + ' km)';
    } else if (draft.geometry.type === 'Polygon') {
      var hasErr = m.selfIntersecting || m.overlaps.length > 0;
      L.polygon(draft.geometry.coordinates[0].map(function (c) { return [c[1], c[0]]; }), { color: hasErr ? '#dc2626' : '#059669', weight: 3, fillColor: hasErr ? '#ef4444' : '#10b981', fillOpacity: 0.28 }).addTo(state.draftLayerGroup);
      if (metricsBox) metricsBox.textContent = 'Vùng (' + m.vertexCount + ' đỉnh): ' + m.areaHa.toFixed(4) + ' ha (' + m.areaM2.toFixed(1) + ' m²) • Chu vi: ' + m.perimeterM.toFixed(1) + ' m';
      if (hasErr && warnBox) { warnBox.hidden = false; warnBox.textContent = '⚠️ ' + m.issues.join(' | '); }
    } else if (metricsBox) {
      metricsBox.textContent = 'Điểm đang chọn: ' + draft.geometry.coordinates[1].toFixed(6) + ', ' + draft.geometry.coordinates[0].toFixed(6);
    }
  }

  function setDrawMode(mode) {
    state.drawMode = mode;
    document.querySelectorAll('.mode-btn').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-mode') === mode); });
    if (mode !== 'track' && state.trackActive) stopTrackRecording(false);
    state.draftVertices = [];
    updateDraftDisplay();
    if ($('trackControls')) $('trackControls').hidden = (mode !== 'track');
  }

  function updateCoordReadout(lat, lon, accuracy, altitude) {
    if ($('gpsWgs84')) $('gpsWgs84').textContent = lat.toFixed(6) + ', ' + lon.toFixed(6);
    if (window.LPN_VN2000 && $('gpsVn2000')) {
      var vn = window.LPN_VN2000.wgs84ToVn2000(lat, lon, state.lon0, state.k0);
      $('gpsVn2000').textContent = 'X=' + vn.xNorth.toFixed(2) + ' | Y=' + vn.yEast.toFixed(2) + ' (' + state.provinceName + ' ' + state.lon0 + '°)';
    }
    if ($('gpsAccuracyBadge')) {
      if (typeof accuracy === 'number') {
        $('gpsAccuracyBadge').textContent = '±' + accuracy.toFixed(1) + ' m';
        $('gpsAccuracyBadge').className = 'acc-badge ' + (accuracy <= 5 ? 'acc-good' : (accuracy <= 15 ? 'acc-mid' : 'acc-bad'));
      } else {
        $('gpsAccuracyBadge').textContent = (window.LPN_I18N && window.LPN_I18N.t) ? window.LPN_I18N.t('acc_manual', state.lang) : 'Chọn tay';
        $('gpsAccuracyBadge').className = 'acc-badge acc-mid';
      }
    }
    if ($('gpsAltitude')) $('gpsAltitude').textContent = (typeof altitude === 'number' && !isNaN(altitude)) ? (altitude.toFixed(1) + ' m') : '—';
  }

  function startGpsWatch() {
    if (!navigator.geolocation) { toast('Trình duyệt không hỗ trợ GPS.', 'warn'); return; }
    if (state.gpsWatchId !== null) {
      if (state.currentGps && state.map) state.map.setView([state.currentGps.lat, state.currentGps.lon], Math.max(state.map.getZoom(), 17));
      return;
    }
    toast('Đang dò tín hiệu GPS…', 'info');
    state.gpsWatchId = navigator.geolocation.watchPosition(
      function (pos) {
        var c = pos.coords;
        state.currentGps = { lat: c.latitude, lon: c.longitude, accuracy: c.accuracy, altitude: c.altitude, heading: c.heading, ts: Date.now() };
        state.lastGpsTs = state.currentGps.ts;
        updateCoordReadout(c.latitude, c.longitude, c.accuracy, c.altitude);
        if (state.map) {
          if (!state.gpsMarker) {
            state.gpsMarker = L.circleMarker([c.latitude, c.longitude], { radius: 9, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1 }).addTo(state.map);
            state.gpsCircle = L.circle([c.latitude, c.longitude], { radius: Math.max(c.accuracy || 5, 3), color: '#2563eb', weight: 1, fillOpacity: 0.12 }).addTo(state.map);
            state.map.setView([c.latitude, c.longitude], 17);
          } else {
            state.gpsMarker.setLatLng([c.latitude, c.longitude]);
            state.gpsCircle.setLatLng([c.latitude, c.longitude]).setRadius(Math.max(c.accuracy || 5, 3));
          }
        }
        if (state.trackActive) {
          var pt = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, alt: c.altitude, ts: Date.now() };
          var last = state.trackPoints[state.trackPoints.length - 1];
          var dM = last
            ? (window.turf ? window.turf.distance([last.lon, last.lat], [pt.lon, pt.lat], { units: 'meters' }) : haversineMeters(last.lat, last.lon, pt.lat, pt.lon))
            : Infinity;
          if (!last || dM >= 2.0) {
            appendTrackPointPersistent(pt);
          }
          checkAndUpdatePocketStatus();
        }
      },
      function (err) { toast('Lỗi GPS: ' + err.message, 'warn'); },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
    );
  }

  function pinCurrentGps() {
    if (!state.currentGps) { startGpsWatch(); return; }
    var g = state.currentGps;
    if (state.drawMode === 'point') state.draftVertices = [[g.lon, g.lat]];
    else state.draftVertices.push([g.lon, g.lat]);
    updateDraftDisplay();
    if (state.map) state.map.panTo([g.lat, g.lon]);
    toast('Đã chấm GPS hiện tại (±' + (g.accuracy || 0).toFixed(1) + ' m).', 'ok');
  }

  function appendTrackPointPersistent(pt) {
    if (!window.LPN_POCKET) {
      state.trackPoints.push(pt);
      state.draftVertices = state.trackPoints.map(function (p) { return [p.lon, p.lat]; });
      updateDraftDisplay();
      if ($('trackPointCount')) $('trackPointCount').textContent = state.trackPoints.length + ' điểm GPS';
      return Promise.resolve();
    }
    return window.LPN_POCKET.recordPoint(state.trackPoints, pt, window.LPN_DB).then(function () {
      state.draftVertices = state.trackPoints.map(function (p) { return [p.lon, p.lat]; });
      updateDraftDisplay();
      if ($('trackPointCount')) $('trackPointCount').textContent = state.trackPoints.length + ' điểm GPS';
      checkAndUpdatePocketStatus();
    });
  }

  function checkAndUpdatePocketStatus() {
    if (!window.LPN_POCKET) return;
    var acc = state.currentGps ? state.currentGps.accuracy : null;
    var health = window.LPN_POCKET.evaluateGpsHealth(state.lastGpsTs, acc, Date.now());
    var distM = window.LPN_POCKET.calculateTrackDistanceM(state.trackPoints);
    var wkActive = window.LPN_POCKET.isWakeLockActive();
    if ($('wakeLockMiniStatus')) {
      var nativeFg = window.LPN_POCKET.isNativeForegroundActive && window.LPN_POCKET.isNativeForegroundActive();
      $('wakeLockMiniStatus').textContent = nativeFg
        ? 'Android GPS ngầm: Đang bật'
        : (wkActive ? 'Wake Lock: Đang giữ sáng' : 'Wake Lock: Chờ bật');
    }
    window.LPN_POCKET.updateOledStats({
      points: state.trackPoints.length,
      distanceM: distM,
      accuracy: acc,
      wakeLockActive: wkActive,
      alertMsg: health.ok ? '' : health.primaryMessage
    });
    if (state.trackActive && !health.ok && health.alerts.length) {
      window.LPN_POCKET.triggerAlert(health.alerts[0].kind, health.primaryMessage, false);
    }
    if (window.LPN_POCKET.computeAdaptiveSampling) {
      var stMs = Math.max(0, Date.now() - (state.stationarySinceTs || Date.now()));
      var adapt = window.LPN_POCKET.computeAdaptiveSampling(state.lastSpeedMps, stMs, window.LPN_POCKET.getBatteryPct());
      window.LPN_POCKET.updateOledStats({
        powerSaveLabel: 'GPS thích ứng: ' + adapt.mode + ' (' + (adapt.intervalMs / 1000) + 's • tiết kiệm ~' + adapt.estSavingPct + '% pin)'
      });
    }
  }

  function startGpsHealthLoop() {
    if (state.gpsAlertTimer) clearInterval(state.gpsAlertTimer);
    state.gpsAlertTimer = setInterval(function () {
      if (state.trackActive || (window.LPN_POCKET && window.LPN_POCKET.isOledActive())) {
        checkAndUpdatePocketStatus();
      }
    }, 5000);
  }

  function startTrackRecording(resumeExisting) {
    state.drawMode = 'track';
    if (!resumeExisting) {
      state.trackPoints = [];
      state.draftVertices = [];
      if (window.LPN_POCKET) window.LPN_POCKET.clearTrack(window.LPN_DB);
    } else {
      state.draftVertices = state.trackPoints.map(function (p) { return [p.lon, p.lat]; });
      updateDraftDisplay();
      if ($('trackPointCount')) $('trackPointCount').textContent = state.trackPoints.length + ' điểm GPS';
    }
    state.trackActive = true;
    if ($('crashTrackBanner')) $('crashTrackBanner').hidden = true;
    if ($('trackControls')) $('trackControls').hidden = false;
    $('btnTrackStart').disabled = true; $('btnTrackStop').disabled = false;
    if (window.LPN_POCKET) {
      window.LPN_POCKET.requestWakeLock().then(function () { checkAndUpdatePocketStatus(); });
      if (window.LPN_POCKET.startNativeForegroundGps) {
        window.LPN_POCKET.startNativeForegroundGps({
          title: 'LPN Field AI đang ghi vết GPS',
          text: 'Đang bảo vệ tuyến khảo sát rừng (tắt màn hình OK)'
        }).then(function () { checkAndUpdatePocketStatus(); });
      }
    }
    startGpsHealthLoop();
    startGpsWatch();
    toast(resumeExisting ? 'Đã tiếp tục ghi tuyến GPS!' : 'Đang ghi vết đi bộ GPS (đã bật Wake Lock & lưu tự động IndexedDB)…', 'ok');
  }

  function stopTrackRecording(convertToPoly) {
    state.trackActive = false;
    $('btnTrackStart').disabled = false; $('btnTrackStop').disabled = true;
    if (window.LPN_POCKET) {
      window.LPN_POCKET.releaseWakeLock();
      if (window.LPN_POCKET.stopNativeForegroundGps) {
        window.LPN_POCKET.stopNativeForegroundGps();
      }
      if (window.LPN_POCKET.isOledActive()) window.LPN_POCKET.exitOledMode();
    }
    if (convertToPoly && state.trackPoints.length >= 3) {
      state.draftVertices = state.trackPoints.map(function (p) { return [p.lon, p.lat]; });
      updateDraftDisplay(); switchTab('form');
      if (window.LPN_POCKET) window.LPN_POCKET.clearTrack(window.LPN_DB);
      toast('Đã khép vùng (' + state.trackPoints.length + ' điểm).', 'ok');
    } else if (convertToPoly) toast('Cần tối thiểu 3 điểm GPS để khép vùng.', 'warn');
  }

  function checkCrashTrackRecovery() {
    if (!window.LPN_POCKET) return;
    window.LPN_POCKET.restoreTrack(window.LPN_DB).then(function (rec) {
      if (!rec || !rec.points || !rec.points.length) return;
      state.pendingCrashTrack = rec;
      state.trackPoints = rec.points.slice();
      state.draftVertices = state.trackPoints.map(function (p) { return [p.lon, p.lat]; });
      var distM = Math.round(window.LPN_POCKET.calculateTrackDistanceM(state.trackPoints));
      if ($('trackPointCount')) $('trackPointCount').textContent = state.trackPoints.length + ' điểm GPS';
      if ($('crashTrackText')) {
        $('crashTrackText').textContent = '⚠️ Khôi phục tuyến GPS đang đo dở: ' + state.trackPoints.length + ' điểm (~' + distM + ' m)!';
      }
      if ($('crashTrackBanner')) $('crashTrackBanner').hidden = false;
      updateDraftDisplay();
      toast('Đã khôi phục ' + state.trackPoints.length + ' điểm GPS từ lần ghi trước!', 'ok');
    });
  }

  function mergeFirstTwoPolygons() {
    var polys = state.features.filter(function (f) { return f.geometry && f.geometry.type === 'Polygon'; });
    if (polys.length < 2) { toast('Cần ít nhất 2 lô Polygon trong dự án để ghép ranh.', 'warn'); return; }
    ensureMods('turf').then(function () {
      var merged = window.LPN_GIS.mergePolygons(polys[0], polys[1]);
      if (!merged || !merged.geometry) { toast('Không thể ghép 2 lô này (kiểm tra lỗi tự cắt).', 'warn'); return; }
      var id = 'merged_' + Date.now();
      merged.id = id;
      merged.properties = {
        id: id,
        name: 'Lô ghép: ' + ((polys[0].properties && polys[0].properties.name) || 'A') + ' + ' + ((polys[1].properties && polys[1].properties.name) || 'B'),
        category: 'Lâm nghiệp / Rừng',
        species: (polys[0].properties && polys[0].properties.species) || 'Chưa xác định',
        status: 'Đang khảo sát',
        severity: 'Thấp',
        notes: 'Tạo tự động từ chức năng Ghép 2 lô (Turf union).',
        photos: [],
        createdAt: new Date().toISOString()
      };
      state.features.unshift(merged);
      recomputeAllTopology();
      window.LPN_DB.saveFeature(merged).then(function () {
        renderFeaturesOnMap(); renderDataList();
        toast('Đã tạo lô ghép thành công!', 'ok');
      });
    });
  }

  function downloadCurrentAreaOffline() {
    if (!state.map || !window.LPN_TILES) return;
    if (state.activeBaseKey === 'offline') { toast('Hãy chọn lớp Vệ tinh, Địa hình hoặc OSM trước khi tải.', 'info'); return; }
    var url = BASE_URLS[state.activeBaseKey];
    if (!url) return;
    var box = $('tileDownloadStatus');
    box.hidden = false;
    var z = Math.min(16, Math.max(12, state.map.getZoom()));
    box.textContent = 'Đang tải tile vùng hiện trường (Zoom ' + Math.max(12, z - 1) + '–' + Math.min(16, z + 1) + ')…';
    window.LPN_TILES.downloadAreaTiles(
      state.map.getBounds(), state.activeBaseKey, url,
      Math.max(12, z - 1), Math.min(16, z + 1),
      function (done, total, saved) { box.textContent = 'Đang lưu đệm Offline (Dexie): ' + done + '/' + total + ' tile (đã lưu ' + saved + ')…'; },
      120
    ).then(function (res) {
      box.textContent = '✅ Hoàn tất lưu ' + res.saved + '/' + res.total + ' tile bản đồ ' + state.activeBaseKey + ' vào IndexedDB!';
      refreshTileCacheStats();
      toast('Đã tải vùng bản đồ offline (' + res.saved + ' tile)!', 'ok');
    }).catch(function (err) {
      box.textContent = '⚠️ Lỗi tải vùng: ' + err.message;
    });
  }

  function refreshTileCacheStats() {
    if (!window.LPN_TILES || !$('tileCacheStatsText')) return;
    window.LPN_TILES.getCacheStats().then(function (st) {
      $('tileCacheStatsText').textContent = 'Đang lưu ' + st.count + ' tile bản đồ (~' + st.totalMB + ' MB) trong IndexedDB (Dexie).';
    });
  }

  function pointInRing(lon, lat, ring) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var xi = ring[i][0], yi = ring[i][1];
      var xj = ring[j][0], yj = ring[j][1];
      var intersect = ((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / ((yj - yi) || 1e-12) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function buildFeaturePopupHtml(f) {
    var p = f.properties || {};
    var m = p.metrics || {};
    var vn = p.vn2000 || {};
    var hasErr = Array.isArray(p.topologyIssues) && p.topologyIssues.length > 0;
    return '<strong>' + escapeHtml(p.name || 'Không tên') + '</strong><br/>' +
      'Nhóm: ' + escapeHtml(p.category || '—') + '<br/>' +
      (p.species ? ('Loài: ' + escapeHtml(p.species) + '<br/>') : '') +
      (m.areaHa ? ('Diện tích: <b>' + Number(m.areaHa).toFixed(4) + ' ha</b><br/>') : '') +
      (m.lengthM ? ('Chiều dài: <b>' + Number(m.lengthM).toFixed(1) + ' m</b><br/>') : '') +
      (vn.xNorth !== undefined ? ('VN-2000: X=' + Number(vn.xNorth).toFixed(1) + ', Y=' + Number(vn.yEast).toFixed(1) + '<br/>') : '') +
      (hasErr ? ('<span style="color:#dc2626;font-weight:bold">⚠️ ' + escapeHtml(p.topologyIssues[0]) + '</span><br/>') : '') +
      escapeHtml(p.notes || '');
  }

  function createCanvasBatchLayer() {
    var BatchLayer = L.Layer.extend({
      onAdd: function (map) {
        this._map = map;
        var canvas = document.createElement('canvas');
        canvas.className = 'lpn-canvas-batch-layer';
        canvas.style.position = 'absolute';
        canvas.style.pointerEvents = 'none';
        canvas.style.zIndex = '420';
        this._canvas = canvas;
        this._pad = 0.25;
        this._rafPending = false;
        this._drawn = false;
        map.getPane('overlayPane').appendChild(canvas);
        // Redraw ONLY on moveend/zoomend/viewreset/resize so dragging rides GPU CSS translate3d at 60 FPS!
        map.on('moveend zoomend viewreset resize', this._reset, this);
        this._reset();
      },
      onRemove: function (map) {
        map.off('moveend zoomend viewreset resize', this._reset, this);
        if (this._canvas && this._canvas.parentNode) this._canvas.parentNode.removeChild(this._canvas);
        this._canvas = null;
        this._map = null;
      },
      _reset: function () {
        if (!this._map || !this._canvas) return;
        var selfLayer = this;
        if (this._rafPending) return;
        this._rafPending = true;
        requestAnimationFrame(function () {
          selfLayer._rafPending = false;
          selfLayer._doResetAndDraw();
        });
      },
      _doResetAndDraw: function () {
        if (!this._map || !this._canvas) return;
        var size = this._map.getSize();
        var padX = Math.round(size.x * this._pad);
        var padY = Math.round(size.y * this._pad);
        var drawW = size.x + padX * 2;
        var drawH = size.y + padY * 2;
        var topLeft = this._map.containerPointToLayerPoint([-padX, -padY]);
        L.DomUtil.setPosition(this._canvas, topLeft);
        var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        var tw = Math.max(1, Math.round(drawW * dpr));
        var th = Math.max(1, Math.round(drawH * dpr));
        if (this._canvas.width !== tw || this._canvas.height !== th) {
          this._canvas.width = tw;
          this._canvas.height = th;
          this._canvas.style.width = drawW + 'px';
          this._canvas.style.height = drawH + 'px';
        }
        this._dpr = dpr;
        this._padX = padX;
        this._padY = padY;
        this._drawW = drawW;
        this._drawH = drawH;
        this.redraw();
      },
      redraw: function () {
        if (!this._map || !this._canvas) return;
        if (!this._drawW) { this._doResetAndDraw(); return; }
        var ctx = this._canvas.getContext('2d');
        var dpr = this._dpr || 1;
        var drawW = this._drawW;
        var drawH = this._drawH;
        var padX = this._padX || 0;
        var padY = this._padY || 0;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, drawW, drawH);

        var list = state.features;
        if (!list.length) return;

        // Compute linear Mercator-like transform across the padded canvas ONCE (50x faster than latLngToContainerPoint per vertex)
        var size = this._map.getSize();
        var nw = this._map.containerPointToLatLng([-padX, -padY]);
        var se = this._map.containerPointToLatLng([size.x + padX, size.y + padY]);
        var west = nw.lng, east = se.lng, north = nw.lat, south = se.lat;
        var lonSpan = (east - west) || 1e-9;
        var latSpan = (north - south) || 1e-9;
        var sx = drawW / lonSpan;
        var sy = drawH / latSpan;
        var zoom = this._map.getZoom();
        var drawStroke = zoom >= 12 || list.length <= 1500;

        ctx.fillStyle = 'rgba(16, 185, 129, 0.28)';
        ctx.beginPath();
        var polyCount = 0;
        var tinyRects = [];
        for (var i = 0; i < list.length; i++) {
          var f = list[i];
          if (!f || !f.geometry) continue;
          var bb = f._bbox || (window.LPN_GIS && window.LPN_GIS.fastBbox ? (f._bbox = window.LPN_GIS.fastBbox(f)) : null);
          if (bb && (bb[2] < west || bb[0] > east || bb[3] < south || bb[1] > north)) continue;
          var g = f.geometry;
          if (g.type === 'Polygon') {
            if (bb) {
              var pw = (bb[2] - bb[0]) * sx;
              var ph = (bb[3] - bb[1]) * sy;
              if (pw < 3 && ph < 3) {
                tinyRects.push((bb[0] - west) * sx, (north - bb[3]) * sy, Math.max(1.5, pw), Math.max(1.5, ph));
                continue;
              }
            }
            var ring = g.coordinates && g.coordinates[0];
            if (!ring || ring.length < 3) continue;
            for (var k = 0; k < ring.length; k++) {
              var px = (ring[k][0] - west) * sx;
              var py = (north - ring[k][1]) * sy;
              if (k === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.closePath();
            polyCount++;
          } else if (g.type === 'Point') {
            var ppx = (g.coordinates[0] - west) * sx;
            var ppy = (north - g.coordinates[1]) * sy;
            ctx.moveTo(ppx + 4, ppy);
            ctx.arc(ppx, ppy, 4, 0, Math.PI * 2);
            polyCount++;
          }
        }
        if (polyCount > 0) {
          ctx.fill();
          if (drawStroke && polyCount <= 2500) {
            ctx.strokeStyle = '#047857';
            ctx.lineWidth = zoom >= 14 ? 1.5 : 0.8;
            ctx.stroke();
          }
        }
        if (tinyRects.length > 0) {
          ctx.fillStyle = 'rgba(4, 120, 87, 0.45)';
          for (var ti = 0; ti < tinyRects.length; ti += 4) {
            ctx.fillRect(tinyRects[ti], tinyRects[ti + 1], tinyRects[ti + 2], tinyRects[ti + 3]);
          }
        }
      }
    });
    return new BatchLayer();
  }

  function renderFeaturesOnMap() {
    if (!state.featureLayerGroup) return;
    if (state.features.length > 250 && state.canvasBatchLayer && state.map) {
      // High-performance viewport-culled single <canvas> renderer for large datasets (> 250 lots)
      state.featureLayerGroup.clearLayers();
      if (!state.map.hasLayer(state.canvasBatchLayer)) state.canvasBatchLayer.addTo(state.map);
      state.canvasBatchLayer.redraw();
      updateStatsCounters();
      return;
    }
    if (state.canvasBatchLayer && state.map && state.map.hasLayer(state.canvasBatchLayer)) {
      state.map.removeLayer(state.canvasBatchLayer);
    }
    state.featureLayerGroup.clearLayers();
    state.features.forEach(function (f) {
      var p = f.properties || {};
      var hasErr = Array.isArray(p.topologyIssues) && p.topologyIssues.length > 0;
      var popupHtml = buildFeaturePopupHtml(f);
      var g = f.geometry;
      if (g.type === 'Point') {
        L.circleMarker([g.coordinates[1], g.coordinates[0]], { radius: 8, color: '#fff', weight: 2, fillColor: p.severity === 'Cao' ? '#dc2626' : '#059669', fillOpacity: 0.95 }).bindPopup(popupHtml).addTo(state.featureLayerGroup);
      } else if (g.type === 'LineString') {
        L.polyline(g.coordinates.map(function (c) { return [c[1], c[0]]; }), { color: '#0284c7', weight: 4 }).bindPopup(popupHtml).addTo(state.featureLayerGroup);
      } else if (g.type === 'Polygon') {
        var ring = (g.coordinates[0] || []).map(function (c) { return [c[1], c[0]]; });
        L.polygon(ring, { color: hasErr ? '#dc2626' : '#047857', weight: 3, fillColor: hasErr ? '#ef4444' : '#10b981', fillOpacity: 0.25 }).bindPopup(popupHtml).addTo(state.featureLayerGroup);
      } else if (g.type === 'MultiPolygon') {
        L.geoJSON(f, { style: { color: hasErr ? '#dc2626' : '#047857', weight: 3, fillOpacity: 0.25 } }).bindPopup(popupHtml).addTo(state.featureLayerGroup);
      }
    });
    updateStatsCounters();
  }

  function recomputeAllTopology() {
    if (!state.features.length) return;
    if (state.features.length > 200 && window.LPN_GIS && window.LPN_GIS.recomputeTopologyBulk) {
      window.LPN_GIS.recomputeTopologyBulk(state.features, window.LPN_VN2000, state.lon0, state.k0);
      return;
    }
    if (!window.turf) {
      ensureMods('turf').then(function () {
        recomputeAllTopology();
        renderFeaturesOnMap();
      }).catch(function () {});
      return;
    }
    state.features.forEach(function (f) {
      if (!f || !f.geometry) return;
      var m = window.LPN_GIS.analyzeGeometry(f, state.features);
      f.properties = f.properties || {};
      f.properties.metrics = { areaM2: m.areaM2, areaHa: m.areaHa, perimeterM: m.perimeterM, lengthM: m.lengthM, lengthKm: m.lengthKm, vertexCount: m.vertexCount };
      f.properties.topologyIssues = m.issues;
      if (m.centroid) f.properties.vn2000 = window.LPN_VN2000.wgs84ToVn2000(m.centroid[1], m.centroid[0], state.lon0, state.k0);
    });
  }

  function updateStatsCounters() {
    if ($('statTotalCount')) $('statTotalCount').textContent = String(state.features.length);
    var totalHa = state.features.reduce(function (a, f) { return a + ((f.properties && f.properties.metrics && f.properties.metrics.areaHa) || 0); }, 0);
    if ($('statTotalHa')) $('statTotalHa').textContent = totalHa.toFixed(3) + ' ha';
  }

  // ===== OTC FORESTRY MODULE =====
  function renderSpeciesQuickList() {
    if (!window.LPN_SPECIES) return;
    if ($('speciesTotalCount')) $('speciesTotalCount').textContent = String(window.LPN_SPECIES.count());
    var dl = $('speciesQuickList');
    if (dl) {
      dl.innerHTML = '';
      window.LPN_SPECIES.all().slice(0, 120).forEach(function (sp) {
        var opt = document.createElement('option');
        opt.value = sp.n;
        dl.appendChild(opt);
      });
    }
  }

  function onOtcSpeciesSearch(q) {
    var box = $('otcSpeciesDropdown');
    if (!box || !window.LPN_SPECIES) return;
    if (!q || !q.trim()) { box.hidden = true; return; }
    var hits = window.LPN_SPECIES.search(q, 12);
    if (!hits.length) { box.hidden = true; return; }
    box.innerHTML = '';
    hits.forEach(function (sp) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sp-item';
      btn.innerHTML = '<strong>' + escapeHtml(sp.n) + '</strong> — <em>' + escapeHtml(sp.s) + '</em> <small>(' + escapeHtml(sp.g) + ')</small>';
      btn.addEventListener('click', function () {
        $('otcSpeciesInput').value = sp.n;
        box.hidden = true;
      });
      box.appendChild(btn);
    });
    box.hidden = false;
  }

  function renderOtcView() {
    if (!window.LPN_OTC) return;
    var area = parseFloat($('otcAreaM2') ? $('otcAreaM2').value : 500) || 500;
    var ff = parseFloat($('otcFormFactor') ? $('otcFormFactor').value : 0.45) || 0.45;
    var sum = window.LPN_OTC.summarizePlot(state.otcTrees, area, ff);
    var spCarbon = window.LPN_OTC.summarizePlotSpeciesCarbon
      ? window.LPN_OTC.summarizePlotSpeciesCarbon(state.otcTrees, area, ff)
      : { carbonTonPerHa: sum.carbonTonPerHa, co2eTonPerHa: sum.co2eTonPerHa };
    if ($('kpiTreeCount')) $('kpiTreeCount').textContent = String(sum.treeCount);
    if ($('kpiDensity')) $('kpiDensity').textContent = String(Math.round(sum.densityPerHa));
    if ($('kpiGHa')) $('kpiGHa').textContent = sum.gPerHa.toFixed(2);
    if ($('kpiMHa')) $('kpiMHa').textContent = sum.stockM3PerHa.toFixed(2);
    if ($('kpiMeanD')) $('kpiMeanD').textContent = sum.meanD13.toFixed(1);
    if ($('kpiCarbon')) $('kpiCarbon').textContent = spCarbon.carbonTonPerHa.toFixed(2);
    if ($('kpiCo2e')) $('kpiCo2e').textContent = spCarbon.co2eTonPerHa.toFixed(2);
    window.LPN_OTC.renderDiameterChart($('otcChartCanvas'), sum.diameterClasses, state.theme);

    var tb = $('otcTableBody');
    if (!tb) return;
    if (state.otcTrees.length === 0) {
      tb.innerHTML = '<tr><td colspan="8" style="text-align:center;">Chưa có cây nào trong phiếu OTC.</td></tr>';
      return;
    }
    tb.innerHTML = '';
    state.otcTrees.forEach(function (tr, i) {
      var m = window.LPN_OTC.calcTreeMetrics(tr.d13Cm, tr.hvnM, ff);
      var row = document.createElement('tr');
      row.innerHTML =
        '<td>' + (i + 1) + '</td>' +
        '<td>' + escapeHtml(tr.species) + '</td>' +
        '<td>' + Number(tr.d13Cm).toFixed(1) + '</td>' +
        '<td>' + Number(tr.hvnM).toFixed(1) + '</td>' +
        '<td>' + m.gM2.toFixed(4) + '</td>' +
        '<td>' + m.vM3.toFixed(4) + '</td>' +
        '<td>' + escapeHtml(tr.quality) + '</td>' +
        '<td><button type="button" class="btn-mini btn-danger-outline" data-otcdel="' + i + '">X</button></td>';
      row.querySelector('[data-otcdel]').addEventListener('click', function () {
        state.otcTrees.splice(i, 1);
        renderOtcView();
      });
      tb.appendChild(row);
    });
  }

  function addOtcTree() {
    ensureMods(['otc', 'species']).then(function () {
      var sp = ($('otcSpeciesInput').value || '').trim() || 'Keo lai BV16';
      var d = parseFloat($('otcD13').value);
      var h = parseFloat($('otcHvn').value);
      if (isNaN(d) || isNaN(h) || d <= 0 || h <= 0) { toast('Nhập đường kính D1.3 (cm) và chiều cao Hvn (m) hợp lệ.', 'warn'); return; }
      state.otcTrees.push({ species: sp, d13Cm: d, hvnM: h, quality: $('otcQuality').value });
      $('otcD13').value = ''; $('otcHvn').value = '';
      renderOtcView();
      toast('Đã thêm cây ' + sp + ' (D=' + d + 'cm, H=' + h + 'm).', 'ok');
    });
  }

  function loadOtcDemo() {
    ensureMods(['otc', 'species']).then(function () {
      state.otcTrees = [
        { species: 'Keo lai BV16', d13Cm: 14.2, hvnM: 12.5, quality: 'Tốt' },
        { species: 'Keo lai BV16', d13Cm: 16.0, hvnM: 13.8, quality: 'Tốt' },
        { species: 'Keo lai BV10', d13Cm: 12.8, hvnM: 11.2, quality: 'Trung bình' },
        { species: 'Keo lai BV32', d13Cm: 18.5, hvnM: 15.1, quality: 'Tốt' },
        { species: 'Lim xanh', d13Cm: 22.4, hvnM: 16.8, quality: 'Tốt' },
        { species: 'Dổi xanh', d13Cm: 19.6, hvnM: 14.9, quality: 'Tốt' }
      ];
      renderOtcView();
      toast('Đã nạp 6 cây mẫu (Keo lai BV16/BV10/BV32, Lim xanh, Dổi xanh)!', 'ok');
    });
  }

  function runAi4Otc() {
    ensureMods(['otc', 'species', 'ai']).then(function () {
      if (state.otcTrees.length === 0) {
        state.otcTrees = [
          { species: 'Keo lai BV16', d13Cm: 14.2, hvnM: 12.5, quality: 'Tốt' },
          { species: 'Keo lai BV16', d13Cm: 16.0, hvnM: 13.8, quality: 'Tốt' },
          { species: 'Keo lai BV10', d13Cm: 12.8, hvnM: 11.2, quality: 'Trung bình' },
          { species: 'Keo lai BV32', d13Cm: 18.5, hvnM: 15.1, quality: 'Tốt' },
          { species: 'Lim xanh', d13Cm: 22.4, hvnM: 16.8, quality: 'Tốt' },
          { species: 'Dổi xanh', d13Cm: 19.6, hvnM: 14.9, quality: 'Tốt' }
        ];
        renderOtcView();
      }
      var area = parseFloat($('otcAreaM2').value) || 500;
      var ff = parseFloat($('otcFormFactor').value) || 0.45;
      var sum = window.LPN_OTC.summarizePlot(state.otcTrees, area, ff);
      $('ai4OtcOutput').textContent = 'Đang kiểm định số liệu OTC & nhận diện…';
      window.LPN_AI.auditOtcAndSpecies(sum, state.otcTrees, state.otcPhotoDataUrl).then(function (res) {
        state.lastAi4Text = res.text;
        $('ai4OtcOutput').textContent = '[' + res.source + ' | Điểm số liệu: ' + res.score + '/100]\n' + res.text;
        toast('Đã hoàn tất kiểm định [AI 4] OTC!', 'ok');
      });
    });
  }

  // ===== SAVE FORM & PHOTOS =====
  function saveCurrentFeature(ev) {
    if (ev) ev.preventDefault();
    var draft = getDraftFeature();
    if (!draft) {
      if (state.currentGps) {
        draft = { type: 'Feature', id: 'auto_pt', geometry: { type: 'Point', coordinates: [state.currentGps.lon, state.currentGps.lat] }, properties: {} };
      } else {
        toast('Chưa có hình trên bản đồ! Chạm bản đồ hoặc bật GPS trước khi lưu.', 'warn');
        switchTab('map'); return;
      }
    }
    var name = ($('fName').value || '').trim() || ('Khảo sát ' + new Date().toLocaleTimeString('vi-VN'));
    var id = 'lpn_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    var nf = {
      type: 'Feature', id: id, geometry: draft.geometry,
      properties: {
        id: id, name: name, category: $('fCategory').value, species: ($('fSpecies').value || '').trim(),
        status: $('fStatus').value, severity: $('fSeverity').value, notes: ($('fNotes').value || '').trim(),
        maLo: ($('fMaLo') && $('fMaLo').value.trim()) || '',
        tieuKhu: ($('fTieuKhu') && $('fTieuKhu').value.trim()) || '',
        khoanh: ($('fKhoanh') && $('fKhoanh').value.trim()) || '',
        loaiRung: ($('fLoaiRung') && $('fLoaiRung').value) || '',
        namTrong: ($('fNamTrong') && $('fNamTrong').value) ? Number($('fNamTrong').value) : '',
        nguoiDo: ($('fNguoiDo') && $('fNguoiDo').value.trim()) || '',
        gpsAccuracy: state.currentGps ? state.currentGps.accuracy : null, altitude: state.currentGps ? state.currentGps.altitude : null,
        photos: state.pendingPhotos.slice(), aiAnalysis: ($('aiVisionOutput').textContent || '').trim(),
        createdAt: new Date().toISOString()
      }
    };
    state.features.unshift(nf);
    recomputeAllTopology();
    window.LPN_DB.saveFeature(nf).then(function () {
      state.draftVertices = []; state.trackPoints = []; state.pendingPhotos = [];
      if (window.LPN_POCKET) window.LPN_POCKET.clearTrack(window.LPN_DB);
      renderPendingPhotos(); $('fieldForm').reset(); $('aiVisionOutput').textContent = '';
      updateDraftDisplay(); renderFeaturesOnMap(); renderDataList();
      incrementUnsavedBackup();
      toast('Đã lưu "' + name + '" offline vào IndexedDB!', 'ok');
      switchTab('data');
    });
  }

  function renderPendingPhotos() {
    var box = $('photoPreviewGrid');
    if (!box) return;
    box.innerHTML = '';
    state.pendingPhotos.forEach(function (ph, i) {
      var wrap = document.createElement('div'); wrap.className = 'photo-thumb';
      var img = document.createElement('img'); img.src = ph.dataUrl; img.alt = 'Ảnh #' + (i + 1);
      var meta = document.createElement('span'); meta.textContent = ph.sizeKB + ' KB';
      var b = document.createElement('button'); b.type = 'button'; b.className = 'btn-mini'; b.textContent = 'AI Phân tích';
      b.addEventListener('click', function () {
        $('aiVisionOutput').textContent = 'Đang phân tích ảnh thực địa…';
        ensureMods('ai').then(function () {
          return window.LPN_AI.analyzeFieldPhoto(ph.dataUrl, { category: $('fCategory').value, species: $('fSpecies').value });
        }).then(function (r) {
          $('aiVisionOutput').textContent = '[' + r.source + '] ' + r.text;
        });
      });
      wrap.appendChild(img); wrap.appendChild(meta); wrap.appendChild(b); box.appendChild(wrap);
    });
  }

  function onPhotoCaptured(ev) {
    var file = ev.target.files && ev.target.files[0];
    if (!file) return;
    var refLat = state.draftVertices.length ? state.draftVertices[0][1] : (state.currentGps ? state.currentGps.lat : null);
    var refLon = state.draftVertices.length ? state.draftVertices[0][0] : (state.currentGps ? state.currentGps.lon : null);
    var vn = (refLat !== null && refLon !== null) ? window.LPN_VN2000.wgs84ToVn2000(refLat, refLon, state.lon0, state.k0) : null;
    ensureMods('camera').then(function () {
      return window.LPN_CAMERA.stampWatermark(file, {
        lat: refLat, lon: refLon, vn2000: vn, accuracy: state.currentGps ? state.currentGps.accuracy : null,
        provinceName: state.provinceName, note: ($('fName').value || $('fNotes').value || 'Khảo sát hiện trường')
      });
    }).then(function (res) {
      state.pendingPhotos.push(res); renderPendingPhotos();
      toast('Đã đóng dấu tọa độ lên ảnh (' + res.sizeKB + ' KB).', 'ok');
    });
    ev.target.value = '';
  }

  // ===== VOICE [AI 1] & COPILOT [AI 3] =====
  function startVoiceRecognition() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('Thiết bị chưa hỗ trợ thu âm trực tiếp — hãy gõ nội dung rồi bấm AI Bóc tách.', 'info'); return; }
    var rec = new SR(); rec.lang = 'vi-VN'; rec.interimResults = false;
    $('btnVoiceMic').textContent = 'Đang nghe…';
    rec.onresult = function (ev) { $('voiceTranscript').value = ev.results[0][0].transcript; runVoiceExtract(); };
    rec.onend = function () { $('btnVoiceMic').textContent = '🎤 Nói tiếng Việt'; };
    rec.start();
  }

  function runVoiceExtract() {
    var text = ($('voiceTranscript').value || '').trim();
    if (!text) { toast('Nhập hoặc nói mô tả trước.', 'warn'); return; }
    ensureMods(['ai', 'species']).then(function () {
      return window.LPN_AI.parseVoiceToGis(text, state.currentGps);
    }).then(function (res) {
      if (res.name) $('fName').value = res.name;
      if (res.species) $('fSpecies').value = res.species;
      if (res.notes) $('fNotes').value = res.notes;
      ['fCategory', 'fStatus', 'fSeverity'].forEach(function (id, i) {
        var val = [res.category, res.status, res.severity][i];
        var sel = $(id);
        if (!sel || !val) return;
        var target = window.LPN_VN2000.normalizeVi(val);
        for (var j = 0; j < sel.options.length; j++) {
          if (window.LPN_VN2000.normalizeVi(sel.options[j].value).indexOf(target) >= 0) { sel.selectedIndex = j; break; }
        }
      });
      toast('AI đã tự điền biểu mẫu (' + (res.source || 'AI') + ').', 'ok');
    });
  }

  function runCopilotAudit() {
    ensureMods(['turf', 'ai']).then(function () {
      recomputeAllTopology();
      var eudr = window.LPN_GIS.validateEudrDataset(state.features);
      state.lastAudit = eudr.audit;
      $('copilotOutput').textContent = 'Đang kiểm lỗi hình học, EUDR & GPS…';
      return window.LPN_AI.runGeoCopilotAudit(state.features, eudr.audit).then(function (res) {
        var eudrHead = eudr.compliant
          ? '✅ ĐẠT CHUẨN EUDR EU 2023/1115 (' + eudr.eligibleCount + ' lô hợp lệ)'
          : ('❌ CHƯA ĐẠT EUDR (' + eudr.eudrErrors.length + ' lỗi): ' + eudr.eudrErrors.join(' ; '));
        state.lastAiSummary = eudrHead + '\n' + res.text;
        $('copilotOutput').textContent = eudrHead + '\nĐiểm chất lượng: ' + eudr.audit.score + '/100 | Nguồn: ' + res.source + '\n\n' + res.text;
        renderDataList();
        toast('Đã hoàn tất kiểm lỗi EUDR & Geo-Copilot.', 'ok');
      });
    });
  }

  function renderDataList() {
    var box = $('featureListContainer');
    if (!box) return;
    var q = window.LPN_VN2000.normalizeVi(($('dataSearchInput') && $('dataSearchInput').value) || '');
    var filtered = state.features.filter(function (f) {
      if (!q) return true;
      var p = f.properties || {};
      return window.LPN_VN2000.normalizeVi([p.name, p.category, p.species, p.status, p.notes].join(' ')).indexOf(q) >= 0;
    });
    if (!filtered.length) {
      box.innerHTML = '<div class="empty-state">Chưa có dữ liệu. Hãy đo trên bản đồ, nạp Shapefile .zip, hoặc bấm <b>"Nạp dữ liệu mẫu"</b>.</div>';
      return;
    }
    var limit = state.dataListVisibleLimit || 80;
    var slice = filtered.slice(0, limit);
    var frag = document.createDocumentFragment();
    box.innerHTML = '';
    slice.forEach(function (f) {
      var p = f.properties || {}; var m = p.metrics || {}; var vn = p.vn2000 || {};
      var card = document.createElement('div');
      card.className = 'data-card' + ((p.topologyIssues && p.topologyIssues.length) ? ' has-error' : '');
      var sz = f.geometry.type === 'Polygon' ? (Number(m.areaHa || 0).toFixed(4) + ' ha') : (f.geometry.type === 'LineString' ? (Number(m.lengthM || 0).toFixed(1) + ' m') : 'Điểm GPS');
      card.innerHTML =
        '<div class="data-card-head"><strong>' + escapeHtml(p.name || 'Không tên') + '</strong><span class="tag-pill">' + escapeHtml(f.geometry.type) + '</span></div>' +
        '<div class="data-card-meta">' + escapeHtml(p.category || '—') + ' • ' + escapeHtml(p.species || '—') + ' • <b>' + sz + '</b>' + (p.detectedCrs ? (' • CRS gốc: ' + escapeHtml(p.detectedCrs)) : '') + '</div>' +
        '<div class="data-card-coord">' + (vn.xNorth !== undefined ? ('VN-2000: X=' + Number(vn.xNorth).toFixed(1) + ' | Y=' + Number(vn.yEast).toFixed(1)) : '') + '</div>' +
        ((p.topologyIssues && p.topologyIssues.length) ? ('<div class="data-card-err">⚠️ ' + escapeHtml(p.topologyIssues.join(' | ')) + '</div>') : '') +
        '<div class="data-card-actions"><button type="button" class="btn-mini" data-zoom="1">Xem bản đồ</button><button type="button" class="btn-mini" data-qr="1">📱 QR chia sẻ</button><button type="button" class="btn-mini btn-danger-outline" data-del="1">Xóa</button></div>';
      card.querySelector('[data-zoom]').addEventListener('click', function () {
        switchTab('map');
        try { var b = f._bbox || window.turf.bbox(f); state.map.fitBounds([[b[1], b[0]], [b[3], b[2]]], { maxZoom: 18, padding: [30, 30] }); } catch (_e) {}
      });
      card.querySelector('[data-qr]').addEventListener('click', function () { openQrShareModal(f); });
      card.querySelector('[data-del]').addEventListener('click', function () {
        state.features = state.features.filter(function (x) { return x.id !== f.id; });
        window.LPN_DB.deleteFeature(f.id).then(function () { recomputeAllTopology(); renderFeaturesOnMap(); renderDataList(); });
      });
      frag.appendChild(card);
    });
    if (filtered.length > limit) {
      var moreWrap = document.createElement('div');
      moreWrap.style.cssText = 'text-align:center;padding:12px 0;';
      var moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'btn';
      moreBtn.textContent = 'Hiển thị thêm (' + limit + '/' + filtered.length + ' lô)';
      moreBtn.addEventListener('click', function () {
        state.dataListVisibleLimit = limit + 80;
        renderDataList();
      });
      moreWrap.appendChild(moreBtn);
      frag.appendChild(moreWrap);
    }
    box.appendChild(frag);
  }

  function loadDemoData() {
    var baseLon = 106.9825, baseLat = 16.8055;
    var demos = [
      { type: 'Feature', id: 'demo_poly_keo_son', geometry: { type: 'Polygon', coordinates: [[[baseLon, baseLat], [baseLon + 0.0011, baseLat], [baseLon + 0.0011, baseLat + 0.0010], [baseLon, baseLat + 0.0010], [baseLon, baseLat]]] }, properties: { id: 'demo_poly_keo_son', name: 'Lô rừng Keo lai BV16 HTX Keo Sơn (Mẫu)', category: 'Lâm nghiệp / Rừng', species: 'Keo lai BV16', status: 'Tốt / Ổn định', severity: 'Thấp', notes: 'Đường biên sạch đạt chuẩn EUDR tại An Sơn, Cam Lộ, Quảng Trị.', gpsAccuracy: 3.2, photos: [], createdAt: new Date().toISOString() } },
      { type: 'Feature', id: 'demo_poly_bowtie_err', geometry: { type: 'Polygon', coordinates: [[[baseLon + 0.0020, baseLat], [baseLon + 0.0031, baseLat + 0.0010], [baseLon + 0.0031, baseLat], [baseLon + 0.0020, baseLat + 0.0010], [baseLon + 0.0020, baseLat]]] }, properties: { id: 'demo_poly_bowtie_err', name: 'Lô thử cảnh báo tự cắt EUDR (Mẫu)', category: 'Địa chính / Mốc ranh', species: 'Mốc tranh chấp', status: 'Cần xác minh ranh', severity: 'Cao', notes: 'Cố ý tạo hình nơ để kiểm chứng Turf.js bắt lỗi tức thì.', gpsAccuracy: 18.5, photos: [], createdAt: new Date().toISOString() } },
      { type: 'Feature', id: 'demo_line_road', geometry: { type: 'LineString', coordinates: [[baseLon - 0.0005, baseLat - 0.0004], [baseLon + 0.0008, baseLat - 0.0003], [baseLon + 0.0020, baseLat - 0.0002]] }, properties: { id: 'demo_line_road', name: 'Tuyến đường tuần tra rừng (Mẫu)', category: 'Hạ tầng / Giao thông', species: 'Đường lâm sinh', status: 'Tốt / Ổn định', severity: 'Thấp', notes: 'Đường vận xuất gỗ keo.', gpsAccuracy: 4.5, photos: [], createdAt: new Date().toISOString() } },
      { type: 'Feature', id: 'demo_pt_anxoa', geometry: { type: 'Point', coordinates: [baseLon + 0.0004, baseLat + 0.0005] }, properties: { id: 'demo_pt_anxoa', name: 'Điểm mẫu vùng nguyên liệu An Xoa', category: 'Nông nghiệp / HTX', species: 'An xoa', status: 'Tốt / Ổn định', severity: 'Thấp', notes: 'Vùng dược liệu Cao An Xoa Xứ Cùa.', gpsAccuracy: 2.8, photos: [], createdAt: new Date().toISOString() } }
    ];
    var exists = {}; state.features.forEach(function (f) { exists[f.id] = true; });
    var saves = [];
    demos.forEach(function (d) { if (!exists[d.id]) { state.features.unshift(d); saves.push(window.LPN_DB.saveFeature(d)); } });
    Promise.all(saves).then(function () {
      recomputeAllTopology(); renderFeaturesOnMap(); renderDataList();
      if (state.map) state.map.setView([baseLat + 0.0004, baseLon + 0.0012], 16);
      updateCoordReadout(baseLat, baseLon, 3.2, 42);
      toast('Đã nạp 4 đối tượng mẫu Quảng Trị!', 'ok');
    });
  }

  function showZaloExportModal(filename, content) {
    $('zaloExportTitle').textContent = 'Xuất tệp an toàn: ' + filename;
    $('zaloExportContent').value = content;
    $('zaloExportModal').hidden = false;
  }

  function handleExport(format) {
    if (!state.features.length) { toast('Chưa có dữ liệu để xuất!', 'warn'); return; }
    var need = ['exporters', 'turf'];
    if (format === 'dxf' || format === 'print-map') need.push('cad');
    if (format === 'qgis-zip') need.push('zip');
    ensureMods(need).then(function () {
      recomputeAllTopology();
      var audit = window.LPN_GIS.auditDataset(state.features);
      var stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      var prov = getSelectedProvince();
      var provLabel = prov ? (prov.name + ' (' + prov.label + ')') : ('VN-2000 ' + state.lon0 + '°');
      var exp = window.LPN_EXPORTERS;
      if (format === 'dxf') {
        if (!window.LPN_CAD_PRINT) return;
        var dxf = window.LPN_CAD_PRINT.toDxfVn2000(state.features, window.LPN_VN2000, { provinceName: state.provinceName, lon0: state.lon0, k0: state.k0 });
        exp.safeDownload('LPN_VN2000_' + stamp + '.dxf', dxf, 'application/dxf;charset=utf-8', showZaloExportModal);
        toast('Đã xuất AutoCAD DXF (VN-2000, 3 Layer: RanhLo/GocRanh/NhanDienTich)!', 'ok');
        return;
      }
      if (format === 'print-map') {
        if (!window.LPN_CAD_PRINT) return;
        var paper = ($('printPaperSelect') && $('printPaperSelect').value) || 'A4';
        var unitName = ($('printUnitInput') && $('printUnitInput').value) || 'HTX Lâm Nghiệp Bền Vững Keo Sơn';
        var svg = window.LPN_CAD_PRINT.toTechnicalMapSvg(state.features, window.LPN_VN2000, { provinceName: state.provinceName, lon0: state.lon0, k0: state.k0 }, { paper: paper, unitName: unitName });
        exp.safeDownload('LPN_BanDo_' + paper + '_' + stamp + '.svg', svg, 'image/svg+xml;charset=utf-8', showZaloExportModal);
        if ($('printReportSection')) $('printReportSection').innerHTML = svg;
        toast('Đã xuất Bản đồ Kỹ thuật khổ ' + paper + ' (SVG mở in PDF chuẩn tỷ lệ)!', 'ok');
        return;
      }
      if (format === 'qgis-zip') {
        exp.toQgisPackageZip(
          state.features,
          window.LPN_VN2000,
          window.LPN_ZIP,
          { provinceName: state.provinceName, lon0: state.lon0, k0: state.k0 },
          { defaultNguoiDo: 'HTX Keo Sơn' }
        ).then(function (zipBytes) {
          exp.safeDownloadBinary('LPN_QGIS_Package_' + stamp + '.zip', zipBytes, 'application/zip');
          toast('Đã xuất Gói QGIS Hoàn Chỉnh (.zip: GeoJSON + CSV BOM + .qml)!', 'ok');
        }).catch(function (err) {
          toast('Lỗi xuất Gói QGIS: ' + err.message, 'warn');
        });
        return;
      }
      if (format === 'eudr') exp.safeDownload('LPN_EUDR_' + stamp + '.geojson', exp.toEudrGeoJSON(state.features, { pointUnder4Ha: true }), 'application/geo+json;charset=utf-8', showZaloExportModal);
      else if (format === 'geojson') exp.safeDownload('LPN_FieldAI_' + stamp + '.geojson', exp.toGeoJSON(state.features, { provinceName: state.provinceName, lon0: state.lon0, k0: state.k0 }), 'application/geo+json;charset=utf-8', showZaloExportModal);
      else if (format === 'kml') exp.safeDownload('LPN_FieldAI_' + stamp + '.kml', exp.toKML(state.features), 'application/vnd.google-earth.kml+xml;charset=utf-8', showZaloExportModal);
      else if (format === 'gpx') exp.safeDownload('LPN_FieldAI_' + stamp + '.gpx', exp.toGPX(state.features), 'application/gpx+xml;charset=utf-8', showZaloExportModal);
      else if (format === 'csv') exp.safeDownload('LPN_FieldAI_' + stamp + '.csv', exp.toCSV(state.features), 'text/csv;charset=utf-8', showZaloExportModal);
      else if (format === 'md') exp.safeDownload('BaoCao_LPN_FieldAI_' + stamp + '.md', exp.toMarkdownReport(state.features, audit, state.lastAiSummary, provLabel), 'text/markdown;charset=utf-8', showZaloExportModal);
      else if (format === 'doc') exp.safeDownload('BaoCao_LPN_FieldAI_' + stamp + '.doc', exp.toWordDocHtml(state.features, audit, state.lastAiSummary, provLabel), 'application/msword;charset=utf-8', showZaloExportModal);
      else if (format === 'pdf') { $('printReportSection').innerHTML = exp.toWordDocHtml(state.features, audit, state.lastAiSummary, provLabel).replace(/[\s\S]*<body>|<\/body>[\s\S]*/g, ''); window.print(); return; }
      toast('Đã xuất định dạng ' + format.toUpperCase() + '!', 'ok');
    }).catch(function (err) { toast('Lỗi nạp module xuất: ' + err.message, 'warn'); });
  }

  function handleOfflineFileImport(ev) {
    var file = ev.target.files && ev.target.files[0];
    if (!file) return;
    var name = file.name.toLowerCase();

    if (name.endsWith('.mbtiles')) {
      ensureMods('mbtiles').then(function () {
        if (window.LPN_MBTILES && typeof window.LPN_MBTILES.openMbTilesFile === 'function') {
          window.LPN_MBTILES.openMbTilesFile(file).then(function (mb) {
            state.lastMbtilesHandle = mb;
            window.__lpnMbtilesStats = mb.getCacheStats ? mb.getCacheStats() : { mode: mb.mode };
            var layer = mb.createLeafletLayer(window.L);
            layer.addTo(state.offlineOverlayGroup);
            if (mb.bounds && state.map) {
              state.map.fitBounds([[mb.bounds[1], mb.bounds[0]], [mb.bounds[3], mb.bounds[2]]], { maxZoom: mb.maxZoom });
            }
            var modeLabel = mb.indexed ? 'phân trang B-tree File.slice()' : 'con trỏ File.slice()';
            toast('Đã nạp MBTiles offline (' + modeLabel + '): ' + mb.name + ' (z' + mb.minZoom + '–' + mb.maxZoom + ')!', 'ok');
          }).catch(function (err) { toast('Lỗi đọc MBTiles: ' + err.message, 'warn'); });
        }
      }).catch(function (err) { toast('Lỗi đọc MBTiles: ' + err.message, 'warn'); });
      ev.target.value = '';
      return;
    }

    if (name.endsWith('.tif') || name.endsWith('.tiff')) {
      var frDem = new FileReader();
      frDem.onload = function (e) {
        ensureMods('dem').then(function () {
          if (!window.LPN_DEM) { toast('Thiếu module dem-geotiff.js', 'warn'); return; }
          return window.LPN_DEM.parseGeoTiff(e.target.result);
        }).then(function (dem) {
          if (!dem) return;
          state.loadedDem = dem;
          if ($('demLoadedStatus')) {
            $('demLoadedStatus').textContent = '✅ DEM đã nạp: ' + file.name + ' (' + dem.width + '×' + dem.height + ' px, cao độ ' + dem.minElev + '–' + dem.maxElev + ' m, cell≈' + dem.cellSizeM + 'm)';
          }
          toast('Đã nạp GeoTIFF DEM thật: ' + file.name + '!', 'ok');
        }).catch(function (err) { toast('Lỗi đọc GeoTIFF DEM: ' + err.message, 'warn'); });
      };
      frDem.readAsArrayBuffer(file);
      ev.target.value = '';
      return;
    }

    if (name.endsWith('.zip')) {
      var fr = new FileReader();
      fr.onload = function (e) {
        ensureMods(['shp', 'turf']).then(function () {
          return window.LPN_SHP.loadZipBuffer(e.target.result, { lon0: state.lon0, k0: state.k0 });
        }).then(function (fc) {
          if (!fc.features.length) { toast('Tệp Shapefile .zip không có đối tượng hình học.', 'warn'); return; }
          var saves = [];
          fc.features.forEach(function (feat, i) {
            feat.id = feat.id || ('shp_' + Date.now() + '_' + i);
            feat.properties = feat.properties || {};
            feat.properties.id = feat.id;
            feat.properties.name = feat.properties.name || feat.properties.TEN || feat.properties.NAME || ('SHP #' + (i + 1));
            feat.properties.category = feat.properties.category || 'Shapefile Nhập';
            feat.properties.createdAt = new Date().toISOString();
            state.features.unshift(feat);
            saves.push(window.LPN_DB.saveFeature(feat));
          });
          Promise.all(saves).then(function () {
            recomputeAllTopology(); renderFeaturesOnMap(); renderDataList();
            try { var b = window.turf.bbox(fc); state.map.fitBounds([[b[1], b[0]], [b[3], b[2]]], { maxZoom: 17, padding: [24, 24] }); } catch (_e) {}
            toast('Đã nhập Shapefile .zip (' + fc.features.length + ' đối tượng, tự nhận CRS: ' + fc.detectedCrs + ')!', 'ok');
          });
        }).catch(function (err) { toast('Lỗi đọc Shapefile .zip: ' + err.message, 'warn'); });
      };
      fr.readAsArrayBuffer(file);
      ev.target.value = '';
      return;
    }

    if (name.endsWith('.pmtiles')) {
      ensureMods('pmtiles').then(function () {
        if (typeof window.pmtiles === 'undefined') return;
        var source = new window.pmtiles.FileSource(file);
        var pmt = new window.pmtiles.PMTiles(source);
        pmt.getHeader().then(function (header) {
          var PmtLayer = L.GridLayer.extend({
            createTile: function (coords, done) {
              var tile = document.createElement('img'); tile.alt = '';
              pmt.getZxy(coords.z, coords.x, coords.y).then(function (res) {
                if (res && res.data) {
                  var url = URL.createObjectURL(new Blob([res.data]));
                  tile.onload = function () { URL.revokeObjectURL(url); done(null, tile); };
                  tile.onerror = function () { done(null, tile); };
                  tile.src = url;
                } else done(null, tile);
              }).catch(function () { done(null, tile); });
              return tile;
            }
          });
          new PmtLayer({ maxZoom: header.maxZoom || 18, minZoom: header.minZoom || 0 }).addTo(state.offlineOverlayGroup);
          toast('Đã nạp bản đồ nền ngoại tuyến PMTiles: ' + file.name, 'ok');
        });
      }).catch(function (err) { toast('Lỗi PMTiles: ' + err.message, 'warn'); });
      ev.target.value = '';
      return;
    }

    var reader = new FileReader();
    reader.onload = function (e) {
      var text = e.target.result || '';
      var fc = null;
      try {
        if (name.endsWith('.geojson') || name.endsWith('.json')) fc = JSON.parse(text);
        else if (name.endsWith('.kml')) fc = window.LPN_GIS.parseKmlToGeoJson(text);
        else if (name.endsWith('.gpx')) fc = window.LPN_GIS.parseGpxToGeoJson(text);
      } catch (err) { toast('Tệp lỗi: ' + err.message, 'warn'); return; }
      if (fc && Array.isArray(fc.features) && fc.features.length) {
        var imported = [];
        var nowIso = new Date().toISOString();
        var stamp = Date.now();
        for (var i = 0; i < fc.features.length; i++) {
          var feat = fc.features[i];
          if (!feat || !feat.geometry) continue;
          feat.id = feat.id || ('imp_' + stamp + '_' + i);
          feat.properties = feat.properties || {};
          feat.properties.id = feat.id;
          feat.properties.createdAt = feat.properties.createdAt || nowIso;
          imported.push(feat);
        }
        state.features = imported.concat(state.features);
        var savePromise = (window.LPN_DB.saveFeaturesBulk && imported.length > 20)
          ? window.LPN_DB.saveFeaturesBulk(imported)
          : Promise.all(imported.map(function (it) { return window.LPN_DB.saveFeature(it); }));
        savePromise.then(function () {
          state.dataListVisibleLimit = 80;
          recomputeAllTopology();
          renderFeaturesOnMap();
          // Skip building 5,000 hidden cards when user is currently on Map tab
          var dataPanel = $('panel-data');
          if (dataPanel && !dataPanel.hidden) renderDataList();
          else updateStatsCounters();
          try {
            var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (var bi = 0; bi < imported.length; bi++) {
              var bb = imported[bi]._bbox;
              if (!bb) continue;
              if (bb[0] < minX) minX = bb[0];
              if (bb[1] < minY) minY = bb[1];
              if (bb[2] > maxX) maxX = bb[2];
              if (bb[3] > maxY) maxY = bb[3];
            }
            if (isFinite(minX) && state.map) state.map.fitBounds([[minY, minX], [maxY, maxX]], { maxZoom: 17 });
          } catch (_e) {}
          toast('Đã nhập ' + imported.length + ' đối tượng từ ' + file.name, 'ok');
        });
      }
    };
    reader.readAsText(file, 'utf-8');
    ev.target.value = '';
  }

  // ===== V03: BACKUP SHIELD (.lpn-backup SHA-256) & STORAGE PERSISTENCE =====
  function refreshBackupShield() {
    if (!window.LPN_BACKUP) return;
    window.LPN_BACKUP.checkAndRequestPersistence().then(function (info) {
      var badge = $('storagePersistBadge');
      if (badge) {
        badge.textContent = info.statusLabel;
        badge.className = 'acc-badge ' + (info.persisted ? 'acc-good' : 'acc-mid');
      }
      if ($('storageQuotaBar')) $('storageQuotaBar').style.width = Math.max(2, info.pct) + '%';
      if ($('storageQuotaText')) {
        $('storageQuotaText').textContent = info.supported
          ? ('Dung lượng thực tế: ' + info.usageMB + ' MB / ' + info.quotaMB + ' MB (' + info.pct + '%)')
          : 'Trình duyệt không hỗ trợ đo quota tự động.';
      }
    });
  }

  function incrementUnsavedBackup() {
    state.unsavedBackupCount = (state.unsavedBackupCount || 0) + 1;
    window.LPN_DB.setSetting('unsavedBackupCount', state.unsavedBackupCount);
    var threshold = (window.LPN_BACKUP && window.LPN_BACKUP.REMINDER_THRESHOLD) || 3;
    if (state.unsavedBackupCount >= threshold && $('backupReminderBanner')) {
      if ($('backupReminderText')) {
        $('backupReminderText').textContent = '🛡️ Đã lưu ' + state.unsavedBackupCount + ' lô/phiếu mới chưa sao lưu an toàn.';
      }
      $('backupReminderBanner').hidden = false;
    }
  }

  function collectFullBackupPayload() {
    var otcP = (window.LPN_TILES && window.LPN_TILES.getAllOtcPlots) ? window.LPN_TILES.getAllOtcPlots() : Promise.resolve([]);
    var trkP = (window.LPN_DB && window.LPN_DB.getActiveTrack) ? window.LPN_DB.getActiveTrack() : Promise.resolve(null);
    return Promise.all([otcP, trkP]).then(function (vals) {
      return {
        features: state.features.slice(),
        otcPlots: vals[0] || [],
        activeTrack: vals[1] || null,
        settings: {
          theme: state.theme,
          fontScale: state.fontScale,
          province: { list: state.activeProvinceList, id: state.selectedProvinceId, lon0: state.lon0, name: state.provinceName }
        },
        meta: { app: 'LPN Field AI', version: 'V12', exportedAt: new Date().toISOString() }
      };
    });
  }

  function createQuickBackup() {
    return ensureMods(['backup', 'exporters']).then(function () {
      if (!window.LPN_BACKUP) throw new Error('Thiếu module backup-shield.js');
      return collectFullBackupPayload();
    }).then(function (payload) {
      return window.LPN_BACKUP.createBackupArchive(payload, window.LPN_ZIP);
    }).then(function (res) {
      window.LPN_EXPORTERS.safeDownloadBinary(res.filename, res.bytes, 'application/octet-stream');
      state.unsavedBackupCount = 0;
      window.LPN_DB.setSetting('unsavedBackupCount', 0);
      if ($('backupReminderBanner')) $('backupReminderBanner').hidden = true;
      if ($('backupStatusText')) {
        $('backupStatusText').textContent = '✅ Đã tạo ' + res.filename + ' (' + res.bytes.length + ' B) • SHA-256: ' + res.sha256.slice(0, 16) + '…';
      }
      toast('Đã tạo tệp sao lưu .lpn-backup (SHA-256 hợp lệ)!', 'ok');
      return res;
    });
  }

  function restoreFromBackupBytes(uint8Bytes) {
    return ensureMods(['backup']).then(function () {
      if (!window.LPN_BACKUP) throw new Error('Thiếu module backup-shield.js');
      return window.LPN_BACKUP.parseAndVerifyBackup(uint8Bytes, window.LPN_ZIP);
    }).then(function (res) {
      var p = res.payload || {};
      var feats = Array.isArray(p.features) ? p.features : [];
      state.features = feats;
      return window.LPN_DB.replaceAllFeatures(feats).then(function () {
        if (p.activeTrack && window.LPN_DB.saveActiveTrack) return window.LPN_DB.saveActiveTrack(p.activeTrack);
        return null;
      }).then(function () {
        if (Array.isArray(p.otcPlots) && window.LPN_TILES && window.LPN_TILES.saveOtcPlot) {
          return Promise.all(p.otcPlots.map(function (pl) { return window.LPN_TILES.saveOtcPlot(pl); }));
        }
        return null;
      }).then(function () {
        if (p.settings) {
          if (p.settings.theme) applyTheme(p.settings.theme);
          if (p.settings.fontScale) applyFontScale(p.settings.fontScale);
        }
        recomputeAllTopology();
        renderFeaturesOnMap();
        renderDataList();
        state.unsavedBackupCount = 0;
        window.LPN_DB.setSetting('unsavedBackupCount', 0);
        if ($('backupReminderBanner')) $('backupReminderBanner').hidden = true;
        if ($('backupStatusText')) {
          $('backupStatusText').textContent = '♻️ Khôi phục thành công ' + feats.length + ' đối tượng • Khớp 100% SHA-256: ' + res.sha256.slice(0, 16) + '…';
        }
        toast('Khôi phục toàn vẹn 100% (' + feats.length + ' đối tượng)!', 'ok');
        return { verified: true, count: feats.length, sha256: res.sha256 };
      });
    });
  }

  // ===== V03: OFFLINE QR SHARE & IMPORT =====
  function openQrShareModal(feature) {
    if (!feature) return;
    ensureMods('qr').then(function () {
      if (!window.LPN_QR) return;
      try {
        var code = window.LPN_QR.encodeFeaturePayload(feature);
        $('qrShareTitle').textContent = 'QR lô: ' + ((feature.properties && feature.properties.name) || 'Lô rừng');
        $('qrShareCode').value = code;
        window.LPN_QR.renderQrToCanvas($('qrCanvas'), code);
        $('qrShareModal').hidden = false;
      } catch (err) {
        toast('Không tạo được QR: ' + err.message, 'warn');
      }
    });
  }

  function importQrString(raw) {
    ensureMods(['qr', 'turf']).then(function () {
      if (!window.LPN_QR) return;
      try {
        var feat = window.LPN_QR.decodeFeaturePayload(raw);
        state.features.unshift(feat);
        recomputeAllTopology();
        window.LPN_DB.saveFeature(feat).then(function () {
          renderFeaturesOnMap();
          renderDataList();
          incrementUnsavedBackup();
          try {
            var b = window.turf.bbox(feat);
            switchTab('map');
            state.map.fitBounds([[b[1], b[0]], [b[3], b[2]]], { maxZoom: 18, padding: [30, 30] });
          } catch (_e) {}
          toast('Đã nhận lô "' + feat.properties.name + '" từ Mã QR ngoại tuyến!', 'ok');
        });
      } catch (err) {
        toast('Mã QR không hợp lệ: ' + err.message, 'warn');
      }
    });
    return true;
  }

  function checkShareHashOnBoot() {
    if (location.hash && location.hash.indexOf('#share=LPN3:') >= 0) {
      var ok = importQrString(location.hash);
      if (ok && history.replaceState) history.replaceState(null, '', location.pathname + location.search);
    }
  }

  function renderLogisticsView() {
    var tb = $('logisticsTableBody');
    if (!tb || !window.LPN_TEAM) return;
    var sum = window.LPN_TEAM.summarizeLogistics(state.logisticsEntries);
    if ($('logisticsSummary')) {
      $('logisticsSummary').textContent = sum.entryCount
        ? ('Tổng: ' + sum.entryCount + ' dòng • ' + sum.totalWorkdays + ' công • ' + sum.totalMeals + ' suất ăn (' + sum.totalMealCost.toLocaleString('vi-VN') + 'đ) • Xăng ' + sum.totalFuelCost.toLocaleString('vi-VN') + 'đ • Quyết toán: ' + sum.grandTotalVnd.toLocaleString('vi-VN') + 'đ')
        : 'Chưa có dòng chấm công nào.';
    }
    if (!state.logisticsEntries.length) {
      tb.innerHTML = '<tr><td colspan="6" style="text-align:center;">Chưa có bản ghi.</td></tr>';
      return;
    }
    tb.innerHTML = '';
    state.logisticsEntries.forEach(function (e, i) {
      var meals = Number(e.breakfast || 0) + Number(e.lunch || 0) + Number(e.dinner || 0);
      var tot = meals * Number(e.mealPrice || 35000) + Number(e.fuelCost || 0) + Number(e.supplyCost || 0);
      var tr = document.createElement('tr');
      tr.innerHTML = '<td>' + escapeHtml(e.date) + '</td><td>' + escapeHtml(e.member) + '</td><td>' + e.workdays + '</td><td>' + meals + '</td><td>' + tot.toLocaleString('vi-VN') + '</td><td><button type="button" class="btn-mini btn-danger-outline" data-logdel="' + i + '">X</button></td>';
      tr.querySelector('[data-logdel]').addEventListener('click', function () {
        state.logisticsEntries.splice(i, 1);
        window.LPN_DB.setSetting('logisticsEntries', state.logisticsEntries);
        renderLogisticsView();
      });
      tb.appendChild(tr);
    });
  }

  function updateCloudQueueLabel() {
    if ($('cloudSyncStatus') && window.LPN_CLOUD) {
      var cnt = window.LPN_CLOUD.getQueue().length;
      $('cloudSyncStatus').textContent = 'Hàng đợi hiện có: ' + cnt + ' mục chờ đồng bộ khi có sóng.';
    }
  }

  function applyAppLanguage(lang) {
    state.lang = lang || 'vi';
    if (window.LPN_I18N) window.LPN_I18N.applyLanguage(state.lang);
    refreshThemeToggleLabel();
    document.querySelectorAll('.lang-btn').forEach(function (b) {
      b.classList.toggle('btn-primary', b.getAttribute('data-lang') === state.lang);
    });
    if (window.LPN_DB) window.LPN_DB.setSetting('lang', state.lang);
  }

  function loadEvolutionLog() {
    fetch('./evolution_log.json', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('no log'); return r.json(); })
      .then(function (data) {
        var ver = data.current_version || 'V12';
        if ($('settingsVersionLabel')) $('settingsVersionLabel').textContent = ver;
        if ($('settingsVersionUpdated')) {
          $('settingsVersionUpdated').textContent = data.updated_at ? (' • cập nhật ' + data.updated_at) : '';
        }
        var list = $('evolutionList');
        if (!list) return;
        list.innerHTML = '';
        (data.history || []).slice(0, 10).forEach(function (it) {
          var div = document.createElement('div');
          div.className = 'evo-item';
          var modelBadge = it.model ? (' <small>[' + escapeHtml(it.model) + ']</small>') : '';
          div.innerHTML = '<strong>' + escapeHtml(it.version) + '</strong> <small>(' + escapeHtml(it.ts) + ')</small>' + modelBadge + ' — <b>' + escapeHtml(it.title) + '</b><br/><span>' + escapeHtml(it.detail) + '</span>';
          list.appendChild(div);
        });
      }).catch(function () {});
  }

  function populateProvinceDropdown(searchQuery) {
    var sel = $('provinceSelect'); if (!sel) return;
    var q = window.LPN_VN2000.normalizeVi(searchQuery || '');
    var list = getProvinceList().filter(function (p) { return !q || window.LPN_VN2000.normalizeVi(p.name + ' ' + p.label).indexOf(q) >= 0; });
    sel.innerHTML = '';
    list.forEach(function (p) {
      var opt = document.createElement('option'); opt.value = p.id;
      opt.textContent = p.name + ' — ' + p.label + ' (' + p.lon0.toFixed(2) + '°)';
      if (p.id === state.selectedProvinceId) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  function initCompass() {
    var el = $('gpsCompass'); if (!el) return;
    var fn = function (ev) {
      var h = typeof ev.webkitCompassHeading === 'number' ? ev.webkitCompassHeading : (typeof ev.alpha === 'number' ? (360 - ev.alpha) % 360 : null);
      if (h !== null && !isNaN(h)) el.textContent = Math.round(h) + '°';
    };
    window.addEventListener('deviceorientationabsolute', fn, true);
    window.addEventListener('deviceorientation', fn, true);
  }

  function wireEvents() {
    document.querySelectorAll('[role="tab"]').forEach(function (t) { t.addEventListener('click', function () { switchTab(t.getAttribute('data-tab')); }); });
    $('btnFontDown').addEventListener('click', function () { applyFontScale(state.fontScale - 0.1); });
    $('btnFontUp').addEventListener('click', function () { applyFontScale(state.fontScale + 0.1); });
    $('btnThemeToggle').addEventListener('click', function () { applyTheme(state.theme === 'sunlight' ? 'warm-sepia' : (state.theme === 'warm-sepia' ? 'dark' : 'sunlight')); });
    $('settingTheme').addEventListener('change', function (e) { applyTheme(e.target.value); });

    // Evolution drawer & Settings update check
    if ($('btnEvolutionBadge')) {
      $('btnEvolutionBadge').addEventListener('click', function () { loadEvolutionLog(); $('evolutionModal').hidden = false; });
    }
    if ($('btnCheckAppUpdate')) {
      $('btnCheckAppUpdate').addEventListener('click', function () {
        if (state.swReg) {
          state.swReg.update().then(function () {
            if (state.swReg.waiting && $('swUpdateBanner')) {
              $('swUpdateBanner').hidden = false;
              toast('Đã có bản cập nhật mới — chạm thanh thông báo để làm mới!', 'ok');
            } else {
              toast('Bạn đang dùng phiên bản mới nhất!', 'ok');
            }
          }).catch(function () { toast('Không kiểm tra được cập nhật khi đang offline.', 'info'); });
        } else {
          toast('Chưa đăng ký Service Worker hoặc đang chạy cục bộ.', 'info');
        }
      });
    }
    $('btnCloseEvolution').addEventListener('click', function () { $('evolutionModal').hidden = true; });
    $('btnForceUpdateApp').addEventListener('click', function () {
      if (state.swReg) {
        state.swReg.update().then(function () {
          if (state.swReg.waiting) state.swReg.waiting.postMessage('SKIP_WAITING');
          setTimeout(function () { location.reload(); }, 400);
        });
      } else location.reload();
    });

    // Map
    $('baseLayerSelect').addEventListener('change', function (e) { setBaseLayer(e.target.value); });
    document.querySelectorAll('.mode-btn').forEach(function (b) { b.addEventListener('click', function () { setDrawMode(b.getAttribute('data-mode')); }); });
    $('btnLocateGps').addEventListener('click', startGpsWatch);
    $('btnPinGps').addEventListener('click', pinCurrentGps);
    $('btnUndoVertex').addEventListener('click', function () { state.draftVertices.pop(); updateDraftDisplay(); });
    $('btnMergeSelected').addEventListener('click', mergeFirstTwoPolygons);
    $('btnClearDraft').addEventListener('click', function () { state.draftVertices = []; state.trackPoints = []; updateDraftDisplay(); });
    $('btnOpenForm').addEventListener('click', function () { switchTab('form'); });
    $('btnTrackStart').addEventListener('click', function () { startTrackRecording(false); });
    $('btnTrackStop').addEventListener('click', function () { stopTrackRecording(true); });
    if ($('btnPocketMode')) {
      $('btnPocketMode').addEventListener('click', function () {
        if (!window.LPN_POCKET) return;
        window.LPN_POCKET.enterOledMode().then(function () { checkAndUpdatePocketStatus(); });
      });
    }
    if ($('pocketUnlockSlider')) {
      $('pocketUnlockSlider').addEventListener('input', function (e) {
        if (!window.LPN_POCKET) return;
        window.LPN_POCKET.handleUnlockSlider(e.target.value, false);
      });
      $('pocketUnlockSlider').addEventListener('change', function (e) {
        if (!window.LPN_POCKET) return;
        var res = window.LPN_POCKET.handleUnlockSlider(e.target.value, true);
        if (res.unlocked) toast('Đã mở khóa màn hình OLED.', 'ok');
      });
    }
    if ($('btnCrashResume')) $('btnCrashResume').addEventListener('click', function () { startTrackRecording(true); });
    if ($('btnCrashFinish')) $('btnCrashFinish').addEventListener('click', function () {
      $('crashTrackBanner').hidden = true;
      stopTrackRecording(true);
    });
    if ($('btnCrashDiscard')) $('btnCrashDiscard').addEventListener('click', function () {
      state.trackPoints = []; state.draftVertices = []; state.pendingCrashTrack = null;
      if (window.LPN_POCKET) window.LPN_POCKET.clearTrack(window.LPN_DB);
      $('crashTrackBanner').hidden = true;
      if ($('trackPointCount')) $('trackPointCount').textContent = '0 điểm GPS';
      updateDraftDisplay();
      toast('Đã hủy tuyến GPS dở.', 'info');
    });

    // V10: Offline Field Tools (U03 DEM Slope, U05 Elevation Profile, U06 Triangulation, U09 Go-To VN-2000)
    if ($('mapMoreTools')) {
      $('mapMoreTools').addEventListener('toggle', function () {
        if ($('mapMoreTools').open) ensureMods(['mbtiles', 'dem', 'tools']).catch(function () {});
      });
    }
    if ($('btnGoToVn2000')) {
      $('btnGoToVn2000').addEventListener('click', function () {
        ensureMods('tools').then(function () {
          if (!window.LPN_TOOLS || !window.LPN_VN2000) return;
          var x = parseFloat($('gotoVnX').value), y = parseFloat($('gotoVnY').value);
          if (isNaN(x) || isNaN(y)) { toast('Nhập đủ X Bắc và Y Đông VN-2000.', 'warn'); return; }
          var target = window.LPN_VN2000.vn2000ToWgs84(y, x, state.lon0, state.k0);
          var curLat = state.currentGps ? state.currentGps.lat : DEFAULT_CENTER[0];
          var curLon = state.currentGps ? state.currentGps.lon : DEFAULT_CENTER[1];
          var vec = window.LPN_TOOLS.computeGoToVector(curLat, curLon, target.lat, target.lon);
          $('gotoResult').textContent = '➡️ Cách ' + vec.distanceM + ' m • Phương vị ' + vec.bearingDeg + '° (' + vec.directionLabel + ') → (' + target.lat.toFixed(6) + ', ' + target.lon.toFixed(6) + ')';
          if (state.draftLayerGroup && state.map) {
            L.polyline([[curLat, curLon], [target.lat, target.lon]], { color: '#ea580c', weight: 3, dashArray: '6 5' }).addTo(state.draftLayerGroup);
            L.circleMarker([target.lat, target.lon], { radius: 8, color: '#fff', weight: 2, fillColor: '#ea580c', fillOpacity: 1 }).bindPopup('Mốc VN-2000: X=' + x + ', Y=' + y).addTo(state.draftLayerGroup);
            state.map.fitBounds([[curLat, curLon], [target.lat, target.lon]], { padding: [40, 40], maxZoom: 17 });
          }
          toast('Đã tính hướng dẫn tới mốc VN-2000 (' + vec.distanceM + ' m).', 'ok');
        });
      });
    }
    if ($('btnTriangulate')) {
      $('btnTriangulate').addEventListener('click', function () {
        ensureMods('tools').then(function () {
          if (!window.LPN_TOOLS) return;
          var res = window.LPN_TOOLS.triangulateBearingIntersection(
            parseFloat($('triLat1').value), parseFloat($('triLon1').value), parseFloat($('triAz1').value),
            parseFloat($('triLat2').value), parseFloat($('triLon2').value), parseFloat($('triAz2').value)
          );
          if (!res.ok) {
            $('triResult').textContent = '⚠️ ' + res.error;
            toast(res.error, 'warn');
            return;
          }
          var vn = window.LPN_VN2000.wgs84ToVn2000(res.lat, res.lon, state.lon0, state.k0);
          $('triResult').textContent = '🎯 Giao điểm: ' + res.lat.toFixed(6) + ', ' + res.lon.toFixed(6) + ' | VN-2000: X=' + vn.xNorth.toFixed(1) + ', Y=' + vn.yEast.toFixed(1) + ' | Cách Trạm 1: ' + res.dist1M + 'm, Trạm 2: ' + res.dist2M + 'm (góc cắt ' + res.intersectAngleDeg + '°)';
          if (state.draftLayerGroup && state.map) {
            L.circleMarker([res.lat, res.lon], { radius: 9, color: '#fff', weight: 2, fillColor: '#dc2626', fillOpacity: 1 }).bindPopup('Điểm hội giao la bàn').addTo(state.draftLayerGroup);
            state.map.setView([res.lat, res.lon], 16);
          }
          toast('Đã cắt hội giao thành công!', 'ok');
        });
      });
    }
    if ($('btnCalcTerrainProfile')) {
      $('btnCalcTerrainProfile').addEventListener('click', function () {
        ensureMods(state.loadedDem ? ['tools', 'dem'] : 'tools').then(function () {
          if (!window.LPN_TOOLS) return;
          var srcPts = state.trackPoints.filter(function (p) { return typeof p.alt === 'number' && !isNaN(p.alt); });
          var usedDemo = false;
          if (srcPts.length < 2) { srcPts = window.LPN_TOOLS.DEMO_TERRAIN_TRACK; usedDemo = true; }
          var demSample = [[45, 52, 60], [42, 55, 68], [40, 50, 65]];
          var cellM = 30;
          var demTag = usedDemo ? '[Tuyến mẫu Cam Lộ] ' : '[Tuyến GPS thực] ';
          if (state.loadedDem && window.LPN_DEM) {
            srcPts = window.LPN_DEM.sampleProfileAlongPoints(state.loadedDem, srcPts);
            var mid = srcPts[Math.floor(srcPts.length / 2)];
            demSample = window.LPN_DEM.sample3x3Grid(state.loadedDem, mid.lon, mid.lat);
            cellM = state.loadedDem.cellSizeM;
            demTag = '[GeoTIFF DEM thực] ';
          }
          var prof = window.LPN_TOOLS.buildElevationProfile(srcPts);
          var horn = window.LPN_TOOLS.calcHornSlopeAspect(demSample, cellM);
          if ($('elevProfileCanvas')) $('elevProfileCanvas').hidden = false;
          window.LPN_TOOLS.renderElevationChart($('elevProfileCanvas'), prof, state.theme);
          $('terrainSummary').textContent =
            demTag +
            'Dài ' + prof.totalDistM + 'm • Cao ' + prof.minAltM + '–' + prof.maxAltM + 'm • Lên +' + prof.ascentM + 'm / Xuống -' + prof.descentM + 'm • Dốc max ' + prof.maxGradePct + '% | Horn 3×3: ' + horn.slopePct + '% (' + horn.slopeDeg + '°), hướng phơi ' + horn.aspectLabel + ' — Rủi ro sạt lở: ' + horn.landslideRisk;
          toast('Đã vẽ mặt cắt địa hình & phân tích độ dốc Horn 3×3!', 'ok');
        });
      });
    }

    // V03: SW update banner & backup reminder banner
    if ($('btnSwBannerUpdate')) {
      $('btnSwBannerUpdate').addEventListener('click', function () {
        if (state.swReg && state.swReg.waiting) state.swReg.waiting.postMessage('SKIP_WAITING');
        setTimeout(function () { location.reload(); }, 300);
      });
    }
    if ($('btnReminderBackupNow')) $('btnReminderBackupNow').addEventListener('click', function () { createQuickBackup(); });
    if ($('btnReminderDismiss')) $('btnReminderDismiss').addEventListener('click', function () { $('backupReminderBanner').hidden = true; });

    // V03: Backup shield buttons
    if ($('btnQuickBackup')) $('btnQuickBackup').addEventListener('click', function () {
      createQuickBackup().catch(function (err) { toast('Lỗi sao lưu: ' + err.message, 'warn'); });
    });
    if ($('restoreBackupInput')) {
      $('restoreBackupInput').addEventListener('change', function (ev) {
        var f = ev.target.files && ev.target.files[0]; if (!f) return;
        var fr = new FileReader();
        fr.onload = function (e) {
          restoreFromBackupBytes(new Uint8Array(e.target.result)).catch(function (err) {
            if ($('backupStatusText')) $('backupStatusText').textContent = '❌ ' + err.message;
            toast(err.message, 'warn');
          });
        };
        fr.readAsArrayBuffer(f);
        ev.target.value = '';
      });
    }

    // V03: QR share & import modals
    if ($('btnQrCopyCode')) $('btnQrCopyCode').addEventListener('click', function () {
      var ta = $('qrShareCode'); ta.select();
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(function () { toast('Đã sao chép mã QR!', 'ok'); });
      else { document.execCommand('copy'); toast('Đã sao chép mã QR!', 'ok'); }
    });
    if ($('btnQrShareClose')) $('btnQrShareClose').addEventListener('click', function () { $('qrShareModal').hidden = true; });
    if ($('btnOpenQrImport')) $('btnOpenQrImport').addEventListener('click', function () { $('qrImportModal').hidden = false; });
    if ($('btnQrImportClose')) $('btnQrImportClose').addEventListener('click', function () {
      if (state.qrScannerStop) { state.qrScannerStop(); state.qrScannerStop = null; }
      $('qrScanVideo').hidden = true;
      $('qrImportModal').hidden = true;
    });
    if ($('btnQrStartScan')) $('btnQrStartScan').addEventListener('click', function () {
      ensureMods('qr').then(function () {
        if (!window.LPN_QR) return;
        var v = $('qrScanVideo'); v.hidden = false;
        $('qrScanStatus').textContent = 'Đang bật camera quét mã QR…';
        state.qrScannerStop = window.LPN_QR.startCameraQrScan(
          v,
          function (decoded) {
            v.hidden = true;
            $('qrImportInput').value = decoded;
            $('qrScanStatus').textContent = '✅ Đã quét thành công!';
            if (importQrString(decoded)) $('qrImportModal').hidden = true;
          },
          function (errMsg) { v.hidden = true; $('qrScanStatus').textContent = errMsg; }
        );
      });
    });
    if ($('btnQrStopScan')) $('btnQrStopScan').addEventListener('click', function () {
      if (state.qrScannerStop) { state.qrScannerStop(); state.qrScannerStop = null; }
      $('qrScanVideo').hidden = true;
      $('qrScanStatus').textContent = 'Đã tắt camera.';
    });
    if ($('btnQrImportApply')) $('btnQrImportApply').addEventListener('click', function () {
      if (importQrString($('qrImportInput').value)) {
        $('qrImportInput').value = '';
        $('qrImportModal').hidden = true;
      }
    });
    $('offlineFileInput').addEventListener('change', handleOfflineFileImport);
    $('btnDownloadTiles').addEventListener('click', downloadCurrentAreaOffline);
    $('btnLoadDemo').addEventListener('click', loadDemoData);

    // OTC
    $('otcSpeciesInput').addEventListener('focus', function (e) {
      ensureMods('species').then(function () { onOtcSpeciesSearch(e.target.value); }).catch(function () {});
    });
    $('otcSpeciesInput').addEventListener('input', function (e) {
      var val = e.target.value;
      ensureMods('species').then(function () { onOtcSpeciesSearch(val); }).catch(function () {});
    });
    $('otcAreaM2').addEventListener('change', function () { ensureMods('otc').then(renderOtcView); });
    $('otcFormFactor').addEventListener('change', function () { ensureMods('otc').then(renderOtcView); });
    $('btnOtcAddTree').addEventListener('click', addOtcTree);
    $('btnOtcDemo').addEventListener('click', loadOtcDemo);
    $('btnOtcExportCsv').addEventListener('click', function () {
      if (!state.otcTrees.length) { toast('Chưa có cây nào để xuất CSV OTC.', 'warn'); return; }
      ensureMods(['otc', 'exporters']).then(function () {
        var pm = { code: $('otcCode').value || 'OTC-01', plotAreaM2: parseFloat($('otcAreaM2').value) || 500, formFactor: parseFloat($('otcFormFactor').value) || 0.45 };
        var csv = window.LPN_OTC.exportOtcCsv(pm, state.otcTrees);
        window.LPN_EXPORTERS.safeDownload('LPN_OTC_' + pm.code + '.csv', csv, 'text/csv;charset=utf-8', showZaloExportModal);
        toast('Đã xuất bảng OTC CSV (UTF-8 BOM)!', 'ok');
      });
    });
    $('btnOtcSavePlot').addEventListener('click', function () {
      if (!state.otcTrees.length) { toast('Hãy thêm cây vào OTC trước khi lưu.', 'warn'); return; }
      var id = 'otc_' + Date.now();
      window.LPN_TILES.saveOtcPlot({ id: id, code: $('otcCode').value, areaM2: parseFloat($('otcAreaM2').value), trees: state.otcTrees.slice(), updatedAt: new Date().toISOString() }).then(function () {
        incrementUnsavedBackup();
        toast('Đã lưu phiếu OTC offline vào Dexie IndexedDB!', 'ok');
      });
    });
    $('otcPhotoInput').addEventListener('change', function (ev) {
      var f = ev.target.files && ev.target.files[0]; if (!f) return;
      var fr = new FileReader();
      fr.onload = function (e) { state.otcPhotoDataUrl = e.target.result; toast('Đã nạp ảnh lá/thân cây — bấm "[AI 4] Kiểm định OTC" để phân tích.', 'ok'); };
      fr.readAsDataURL(f); ev.target.value = '';
    });
    $('btnAi4OtcAudit').addEventListener('click', runAi4Otc);
    $('btnAi4Speak').addEventListener('click', function () {
      ensureMods('ai').then(function () {
        if (!window.LPN_AI.speakVietnamese(state.lastAi4Text || $('ai4OtcOutput').textContent)) toast('Trình duyệt không hỗ trợ đọc giọng nói TTS.', 'info');
      });
    });
    $('btnAi4StopSpeak').addEventListener('click', function () { if (window.LPN_AI) window.LPN_AI.stopSpeaking(); });

    // Form & Data
    $('fieldForm').addEventListener('submit', saveCurrentFeature);
    $('btnVoiceMic').addEventListener('click', startVoiceRecognition);
    $('btnVoiceExtract').addEventListener('click', runVoiceExtract);
    $('photoCaptureInput').addEventListener('change', onPhotoCaptured);
    $('dataSearchInput').addEventListener('input', renderDataList);
    $('btnRunCopilot').addEventListener('click', runCopilotAudit);
    $('btnCopilotSpeak').addEventListener('click', function () {
      ensureMods('ai').then(function () {
        if (!window.LPN_AI.speakVietnamese(state.lastAiSummary || $('copilotOutput').textContent)) toast('Trình duyệt không hỗ trợ đọc TTS.', 'info');
      });
    });
    document.querySelectorAll('[data-export]').forEach(function (b) { b.addEventListener('click', function () { handleExport(b.getAttribute('data-export')); }); });
    $('btnClearAllData').addEventListener('click', function () {
      state.features = [];
      window.LPN_DB.clearAll().then(function () { renderFeaturesOnMap(); renderDataList(); toast('Đã xóa toàn bộ dữ liệu.', 'info'); });
    });

    // Settings
    $('provinceGroupSelect').addEventListener('change', function (e) {
      state.activeProvinceList = e.target.value;
      var l = getProvinceList(); state.selectedProvinceId = l[0].id; state.lon0 = l[0].lon0; state.provinceName = l[0].name;
      populateProvinceDropdown($('provinceSearchInput').value); recomputeAllTopology(); renderFeaturesOnMap();
    });
    $('provinceSearchInput').addEventListener('input', function (e) { populateProvinceDropdown(e.target.value); });
    $('provinceSelect').addEventListener('change', function (e) {
      state.selectedProvinceId = e.target.value;
      var p = getSelectedProvince();
      if (p) {
        state.lon0 = p.lon0; state.provinceName = p.name;
        window.LPN_DB.setSetting('province', { list: state.activeProvinceList, id: p.id, lon0: p.lon0, name: p.name });
        recomputeAllTopology(); renderFeaturesOnMap();
        toast('Đã đổi kinh tuyến trục VN-2000: ' + p.name + ' (' + p.label + ').', 'ok');
      }
    });
    $('btnConvertW2V').addEventListener('click', function () {
      var lat = parseFloat($('convLat').value), lon = parseFloat($('convLon').value);
      if (isNaN(lat) || isNaN(lon)) return;
      var r = window.LPN_VN2000.wgs84ToVn2000(lat, lon, state.lon0, state.k0);
      $('convX').value = r.xNorth.toFixed(3); $('convY').value = r.yEast.toFixed(3);
      $('convResult').textContent = 'VN-2000: X=' + r.xNorth.toFixed(3) + ' m | Y=' + r.yEast.toFixed(3) + ' m';
    });
    $('btnConvertV2W').addEventListener('click', function () {
      var x = parseFloat($('convX').value), y = parseFloat($('convY').value);
      if (isNaN(x) || isNaN(y)) return;
      var r = window.LPN_VN2000.vn2000ToWgs84(y, x, state.lon0, state.k0);
      $('convLat').value = r.lat.toFixed(6); $('convLon').value = r.lon.toFixed(6);
      $('convResult').textContent = 'WGS-84: ' + r.lat.toFixed(6) + ', ' + r.lon.toFixed(6);
      if (state.map) { switchTab('map'); state.map.setView([r.lat, r.lon], 17); }
    });
    // V11: Team, Attendance/Meal Logistics, Cloud Sync & 4-Language Switcher
    if ($('teamMergeInput')) {
      $('teamMergeInput').addEventListener('change', function (ev) {
        var files = Array.from(ev.target.files || []);
        if (!files.length) return;
        ensureMods(['team', 'backup', 'turf']).then(function () {
          if (!window.LPN_TEAM) return;
          var member = ($('teamMemberName') && $('teamMemberName').value.trim()) || 'Thành viên';
          var color = window.LPN_TEAM.pickMemberColor(Math.floor(Math.random() * 7));
          Promise.all(files.map(function (file) {
            return new Promise(function (resolve) {
              var fr = new FileReader();
              if (file.name.toLowerCase().endsWith('.lpn-backup') || file.name.toLowerCase().endsWith('.zip')) {
                fr.onload = function (e) {
                  window.LPN_BACKUP.parseAndVerifyBackup(new Uint8Array(e.target.result), window.LPN_ZIP)
                    .then(function (res) { resolve((res.payload && res.payload.features) || []); })
                    .catch(function () { resolve([]); });
                };
                fr.readAsArrayBuffer(file);
              } else {
                fr.onload = function (e) {
                  try { var obj = JSON.parse(e.target.result || '{}'); resolve(obj.features || []); }
                  catch (_e) { resolve([]); }
                };
                fr.readAsText(file, 'utf-8');
              }
            });
          })).then(function (allLists) {
            var flat = [].concat.apply([], allLists);
            var merged = window.LPN_TEAM.mergeTeamFeatures(state.features, flat, member, color);
            state.features = merged.features;
            Promise.all(state.features.slice(0, merged.added).map(function (f) { return window.LPN_DB.saveFeature(f); })).then(function () {
              recomputeAllTopology(); renderFeaturesOnMap(); renderDataList();
              if ($('teamMergeStatus')) $('teamMergeStatus').textContent = '✅ Đã gộp ' + merged.added + ' đối tượng mới của ' + member + ' (bỏ qua ' + merged.skippedDup + ' bản trùng ID).';
              toast('Đã gộp dữ liệu tổ đội (+ ' + merged.added + ' lô)!', 'ok');
            });
          });
        });
        ev.target.value = '';
      });
    }
    if ($('btnAddLogistics')) {
      $('btnAddLogistics').addEventListener('click', function () {
        ensureMods(['team', 'cloud']).then(function () {
          var entry = {
            date: ($('logDate').value || new Date().toISOString().slice(0, 10)).trim(),
            member: ($('logMember').value || 'Thành viên').trim(),
            lotCode: ($('logLot').value || '').trim(),
            workdays: parseFloat($('logWorkdays').value) || 0,
            breakfast: parseInt($('logBreakfast').value, 10) || 0,
            lunch: parseInt($('logLunch').value, 10) || 0,
            dinner: parseInt($('logDinner').value, 10) || 0,
            mealPrice: parseInt($('logMealPrice').value, 10) || 35000,
            fuelCost: parseInt($('logFuel').value, 10) || 0,
            supplyCost: parseInt($('logSupply').value, 10) || 0
          };
          state.logisticsEntries.unshift(entry);
          window.LPN_DB.setSetting('logisticsEntries', state.logisticsEntries);
          if (window.LPN_CLOUD) window.LPN_CLOUD.enqueueItem('logistics', entry.member + ' (' + entry.date + ')', 0, entry);
          renderLogisticsView(); updateCloudQueueLabel();
          toast('Đã ghi chấm công / suất ăn cho ' + entry.member + '!', 'ok');
        });
      });
    }
    if ($('btnExportLogisticsCsv')) {
      $('btnExportLogisticsCsv').addEventListener('click', function () {
        ensureMods(['team', 'exporters']).then(function () {
          if (!state.logisticsEntries.length || !window.LPN_TEAM) { toast('Chưa có bản ghi chấm công để xuất.', 'warn'); return; }
          var csv = window.LPN_TEAM.exportLogisticsCsv({ teamCode: $('teamCodeInput').value || 'DOAN-QT-01' }, state.logisticsEntries);
          window.LPN_EXPORTERS.safeDownload('LPN_ChamCong_ChamCom_' + new Date().toISOString().slice(0, 10) + '.csv', csv, 'text/csv;charset=utf-8', showZaloExportModal);
          toast('Đã xuất Sổ Chấm Công & Chấm Cơm (CSV UTF-8 BOM)!', 'ok');
        });
      });
    }
    if ($('btnSaveWebhook')) {
      $('btnSaveWebhook').addEventListener('click', function () {
        ensureMods('cloud').then(function () {
          if (!window.LPN_CLOUD) return;
          window.LPN_CLOUD.setWebhookUrl($('cloudWebhookInput').value);
          toast('Đã lưu URL Google Apps Script Webhook!', 'ok');
        });
      });
    }
    if ($('btnCopyAppsScript')) {
      $('btnCopyAppsScript').addEventListener('click', function () {
        ensureMods('cloud').then(function () {
          if (!window.LPN_CLOUD) return;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(window.LPN_CLOUD.APPS_SCRIPT_TEMPLATE).then(function () { toast('Đã copy mã Google Apps Script mẫu!', 'ok'); });
          } else showZaloExportModal('Google_Apps_Script_LPN_FieldAI.gs', window.LPN_CLOUD.APPS_SCRIPT_TEMPLATE);
        });
      });
    }
    if ($('btnFlushCloudQueue')) {
      $('btnFlushCloudQueue').addEventListener('click', function () {
        ensureMods('cloud').then(function () {
          if (!window.LPN_CLOUD) return;
          window.LPN_CLOUD.flushQueue($('teamCodeInput').value || 'DOAN-QT-01').then(function (r) {
            updateCloudQueueLabel();
            toast('Đã đồng bộ ' + r.sent + ' mục lên Google Sheets!', 'ok');
          }).catch(function (err) { toast('Đồng bộ tạm hoãn: ' + err.message, 'warn'); });
        });
      });
    }
    document.querySelectorAll('.lang-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        applyAppLanguage(btn.getAttribute('data-lang'));
        var prefix = (window.LPN_I18N && window.LPN_I18N.t) ? window.LPN_I18N.t('toast_lang_switched', state.lang) : 'Đã chuyển ngôn ngữ';
        toast(prefix + ': ' + btn.textContent.trim(), 'ok');
      });
    });
    if ($('btnCacheStatsQuick')) $('btnCacheStatsQuick').addEventListener('click', function () { switchTab('settings'); refreshTileCacheStats(); });

    $('btnRefreshCacheStats').addEventListener('click', refreshTileCacheStats);
    if ($('btnCacheStatsQuick')) $('btnCacheStatsQuick').addEventListener('click', function () { switchTab('settings'); refreshTileCacheStats(); });
    $('btnClearTileCache').addEventListener('click', function () {
      window.LPN_TILES.clearTileCache().then(function () { refreshTileCacheStats(); toast('Đã xóa bộ nhớ đệm tile bản đồ.', 'info'); });
    });
    $('byokKeyForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var val = ($('byokKeyInput').value || '').trim();
      ensureMods('ai').then(function () {
        window.LPN_AI.setUserKey(val); $('byokKeyInput').value = '';
        if ($('aiModeStatus')) $('aiModeStatus').textContent = window.LPN_AI.getModeLabel();
        toast(val ? 'Đã lưu khóa Gemini cục bộ trên trình duyệt.' : 'Đã xóa khóa API.', 'ok');
      });
    });

    if ($('btnCopyApkSha256')) {
      $('btnCopyApkSha256').addEventListener('click', function () {
        var sha = $('btnCopyApkSha256').getAttribute('data-sha') || '';
        if (!sha) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(sha).then(function () { toast('Đã sao chép mã SHA-256 đầy đủ!', 'ok'); });
        } else {
          showZaloExportModal('SHA-256_LPN-Field-AI-V12.apk', sha);
        }
      });
    }

    $('btnZaloClose').addEventListener('click', function () { $('zaloExportModal').hidden = true; });
    $('btnZaloCopy').addEventListener('click', function () {
      var ta = $('zaloExportContent'); ta.select();
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(function () { toast('Đã sao chép!', 'ok'); });
      else { document.execCommand('copy'); toast('Đã sao chép!', 'ok'); }
    });

    window.addEventListener('online', updateOnlineBadge);
    window.addEventListener('offline', updateOnlineBadge);
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('./sw.js').then(function (reg) {
        state.swReg = reg;
        if (reg.waiting && $('swUpdateBanner')) $('swUpdateBanner').hidden = false;
        reg.addEventListener('updatefound', function () {
          var nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', function () {
            if (nw.state === 'installed' && navigator.serviceWorker.controller && $('swUpdateBanner')) {
              $('swUpdateBanner').hidden = false;
            }
          });
        });
      }).catch(function () {});
    }
  }

  function boot() {
    updateOnlineBadge();
    if (/Zalo/i.test(navigator.userAgent || '') && $('zaloBanner')) $('zaloBanner').hidden = false;
    populateProvinceDropdown('');
    initMap();
    initCompass();
    wireEvents();
    registerServiceWorker();
    loadEvolutionLog();

    if (window.LPN_POCKET) {
      window.LPN_POCKET.ensureVisibilityListener(function () { return state.trackActive; }, checkAndUpdatePocketStatus);
      window.LPN_POCKET.initBatteryMonitor(function (pct) {
        window.LPN_POCKET.updateOledStats({ batteryPct: pct });
      });
    }

    // Expose safe minimal hooks for automated Playwright verification (async lazy-load safe)
    window.LPN_APP_V03 = {
      recordTrackPoint: function (pt) { return appendTrackPointPersistent(pt); },
      getTrackCount: function () { return state.trackPoints.length; },
      getFeatureCount: function () { return state.features.length; },
      createBackupBytes: function () {
        return ensureMods('backup').then(collectFullBackupPayload).then(function (pl) {
          return window.LPN_BACKUP.createBackupArchive(pl, window.LPN_ZIP);
        });
      },
      restoreBackupBytes: function (u8) { return restoreFromBackupBytes(u8); },
      openQrForFirstFeature: function () {
        if (!state.features.length) return false;
        openQrShareModal(state.features[0]);
        return true;
      },
      runFieldToolsSmoke: function () {
        if (!window.LPN_TOOLS) return { ok: false };
        var horn = window.LPN_TOOLS.calcHornSlopeAspect([[100, 105, 110], [100, 105, 110], [100, 105, 110]], 10);
        var tri = window.LPN_TOOLS.triangulateBearingIntersection(16.805, 106.98, 45, 16.805, 106.988, 315);
        var gt = window.LPN_TOOLS.computeGoToVector(16.805, 106.98, 16.806, 106.98);
        return { ok: true, slopePct: horn.slopePct, triOk: tri.ok, gotoDir: gt.directionLabel };
      }
    };

    window.LPN_DB.init().then(function () {
      return Promise.all([
        window.LPN_DB.getSetting('theme', 'sunlight'),
        window.LPN_DB.getSetting('fontScale', 1.0),
        window.LPN_DB.getSetting('province', null),
        window.LPN_DB.getAllFeatures(),
        window.LPN_DB.getSetting('unsavedBackupCount', 0),
        window.LPN_DB.getSetting('logisticsEntries', []),
        window.LPN_DB.getSetting('lang', 'vi')
      ]);
    }).then(function (vals) {
      applyTheme(vals[0] || 'sunlight');
      applyFontScale(vals[1] || 1.0);
      if (vals[2]) {
        state.activeProvinceList = vals[2].list || '63';
        state.selectedProvinceId = vals[2].id || 'QT_63';
        state.lon0 = vals[2].lon0 || 106.25;
        state.provinceName = vals[2].name || 'Quảng Trị';
        $('provinceGroupSelect').value = state.activeProvinceList;
        populateProvinceDropdown('');
      }
      state.features = vals[3] || [];
      state.unsavedBackupCount = Number(vals[4] || 0);
      state.logisticsEntries = Array.isArray(vals[5]) ? vals[5] : [];
      if ($('logDate')) $('logDate').value = new Date().toISOString().slice(0, 10);
      applyAppLanguage(vals[6] || 'vi');
      if (state.features.length > 0) {
        recomputeAllTopology();
        renderFeaturesOnMap();
      } else {
        updateStatsCounters();
      }
      updateCoordReadout(DEFAULT_CENTER[0], DEFAULT_CENTER[1], null, null);
      checkCrashTrackRecovery();
      checkShareHashOnBoot();
    });

    // Silently warm Turf & Species DB during idle time after page load (never blocks Cold Start)
    if (window.LPN_LOADER) {
      window.LPN_LOADER.scheduleIdle(['turf', 'species'], 2200);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
}());
