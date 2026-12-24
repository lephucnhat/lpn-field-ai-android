/* LPN Field AI V03 — OLED Pocket Tracker & Crash-Resilient GPS Module (UMD: Browser + Node)
 * Features:
 * - Screen Wake Lock API (auto re-acquire on visibilitychange while tracking)
 * - OLED 98% black screen overlay + slide-to-unlock anti-pocket-touch slider
 * - Immediate IndexedDB persistence of every GPS breadcrumb (crash/battery-loss recovery)
 * - GPS dropout (> 30s) & poor drift (> 15m) vibration + soft Web Audio beep alert
 * - Battery status readout via navigator.getBattery() when available
 */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LPN_POCKET = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var GPS_DROPOUT_MS = 30000;
  var GPS_MAX_ACCURACY_M = 15.0;
  var ALERT_COOLDOWN_MS = 15000;
  var UNLOCK_THRESHOLD = 92;

  var _wakeLock = null;
  var _nativeFgActive = false;
  var _oledActive = false;
  var _isTrackingFn = function () { return false; };
  var _lastAlertTs = 0;
  var _batteryPct = null;
  var _visibilityWired = false;
  var _audioCtx = null;

  function haversineMeters(lat1, lon1, lat2, lon2) {
    var R = 6371008.8;
    var toRad = Math.PI / 180;
    var dLat = (lat2 - lat1) * toRad;
    var dLon = (lon2 - lon1) * toRad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function calculateTrackDistanceM(points) {
    if (!Array.isArray(points) || points.length < 2) return 0;
    var total = 0;
    for (var i = 1; i < points.length; i++) {
      var p0 = points[i - 1];
      var p1 = points[i];
      if (!p0 || !p1) continue;
      if (typeof p0.lat === 'number' && typeof p1.lat === 'number') {
        total += haversineMeters(p0.lat, p0.lon, p1.lat, p1.lon);
      }
    }
    return total;
  }

  function evaluateGpsHealth(lastGpsTs, accuracyM, nowTs) {
    var now = typeof nowTs === 'number' ? nowTs : Date.now();
    var alerts = [];
    if (typeof lastGpsTs === 'number' && lastGpsTs > 0 && (now - lastGpsTs) > GPS_DROPOUT_MS) {
      var gapSec = Math.round((now - lastGpsTs) / 1000);
      alerts.push({ kind: 'dropout', message: 'Mất tín hiệu GPS ' + gapSec + 's (> 30s)!' });
    }
    if (typeof accuracyM === 'number' && !isNaN(accuracyM) && accuracyM > GPS_MAX_ACCURACY_M) {
      alerts.push({ kind: 'drift', message: 'Độ lệch GPS cao: ±' + accuracyM.toFixed(1) + ' m (> 15 m)!' });
    }
    return {
      ok: alerts.length === 0,
      alerts: alerts,
      primaryMessage: alerts.length ? alerts[0].message : ''
    };
  }

  function requestWakeLock() {
    if (typeof navigator === 'undefined' || !navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') {
      return Promise.resolve(false);
    }
    return navigator.wakeLock.request('screen').then(function (sentinel) {
      _wakeLock = sentinel;
      _wakeLock.addEventListener('release', function () {
        if (_wakeLock === sentinel) _wakeLock = null;
      });
      return true;
    }).catch(function () {
      _wakeLock = null;
      return false;
    });
  }

  function releaseWakeLock() {
    if (!_wakeLock) return Promise.resolve(true);
    var ref = _wakeLock;
    _wakeLock = null;
    try {
      return ref.release().then(function () { return true; }).catch(function () { return true; });
    } catch (_e) {
      return Promise.resolve(true);
    }
  }

  function ensureVisibilityListener(isTrackingGetter, onStateChange) {
    if (typeof isTrackingGetter === 'function') _isTrackingFn = isTrackingGetter;
    if (_visibilityWired || typeof document === 'undefined') return;
    _visibilityWired = true;
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && (_isTrackingFn() || _oledActive)) {
        requestWakeLock().then(function (ok) {
          if (typeof onStateChange === 'function') onStateChange(ok);
        });
      }
    });
  }

  function triggerAlert(kind, msg, force) {
    var now = Date.now();
    if (!force && (now - _lastAlertTs) < ALERT_COOLDOWN_MS) return false;
    _lastAlertTs = now;

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try { navigator.vibrate(kind === 'dropout' ? [260, 120, 260] : [180, 90, 180]); } catch (_eV) { /* ignore */ }
    }
    if (typeof window !== 'undefined') {
      try {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          if (!_audioCtx) _audioCtx = new AC();
          if (_audioCtx.state === 'suspended') _audioCtx.resume().catch(function () {});
          var osc = _audioCtx.createOscillator();
          var gain = _audioCtx.createGain();
          osc.type = 'sine';
          osc.frequency.value = kind === 'dropout' ? 330 : 480;
          gain.gain.value = 0.06;
          osc.connect(gain);
          gain.connect(_audioCtx.destination);
          osc.start();
          osc.stop(_audioCtx.currentTime + 0.18);
        }
      } catch (_eA) { /* ignore audio blocked */ }
    }
    return !!msg;
  }

  function initBatteryMonitor(onChange) {
    if (typeof navigator === 'undefined' || typeof navigator.getBattery !== 'function') {
      _batteryPct = null;
      if (typeof onChange === 'function') onChange(null);
      return Promise.resolve(null);
    }
    return navigator.getBattery().then(function (bat) {
      var emit = function () {
        _batteryPct = Math.round((bat.level || 0) * 100);
        if (typeof onChange === 'function') onChange(_batteryPct, !!bat.charging);
      };
      emit();
      bat.addEventListener('levelchange', emit);
      bat.addEventListener('chargingchange', emit);
      return _batteryPct;
    }).catch(function () {
      _batteryPct = null;
      return null;
    });
  }

  function enterOledMode() {
    _oledActive = true;
    if (typeof document !== 'undefined') {
      var ov = document.getElementById('oledPocketOverlay');
      if (ov) {
        ov.hidden = false;
        ov.setAttribute('aria-hidden', 'false');
      }
      var slider = document.getElementById('pocketUnlockSlider');
      if (slider) slider.value = '0';
      document.body.classList.add('oled-locked');
    }
    return requestWakeLock();
  }

  function exitOledMode() {
    _oledActive = false;
    if (typeof document !== 'undefined') {
      var ov = document.getElementById('oledPocketOverlay');
      if (ov) {
        ov.hidden = true;
        ov.setAttribute('aria-hidden', 'true');
      }
      var slider = document.getElementById('pocketUnlockSlider');
      if (slider) slider.value = '0';
      document.body.classList.remove('oled-locked');
    }
    if (!_isTrackingFn()) releaseWakeLock();
  }

  function handleUnlockSlider(rawValue, isFinal) {
    var val = Number(rawValue || 0);
    if (val >= UNLOCK_THRESHOLD) {
      exitOledMode();
      return { unlocked: true, value: 100 };
    }
    if (isFinal && typeof document !== 'undefined') {
      var slider = document.getElementById('pocketUnlockSlider');
      if (slider) slider.value = '0';
    }
    return { unlocked: false, value: isFinal ? 0 : val };
  }

  function updateOledStats(stats) {
    if (typeof document === 'undefined') return;
    var s = stats || {};
    var elPts = document.getElementById('oledPoints');
    var elDist = document.getElementById('oledDistance');
    var elAcc = document.getElementById('oledAccuracy');
    var elBat = document.getElementById('oledBattery');
    var elWk = document.getElementById('oledWakeStatus');
    var elAlert = document.getElementById('oledAlertLine');
    var elSave = document.getElementById('oledPowerSave');

    if (elSave && s.powerSaveLabel) elSave.textContent = s.powerSaveLabel;

    if (elPts) elPts.textContent = String(s.points || 0);
    if (elDist) {
      var dm = Number(s.distanceM || 0);
      elDist.textContent = dm >= 1000 ? ((dm / 1000).toFixed(2) + ' km') : (Math.round(dm) + ' m');
    }
    if (elAcc) elAcc.textContent = (typeof s.accuracy === 'number') ? ('±' + s.accuracy.toFixed(1) + ' m') : 'Chờ GPS…';
    if (elBat) {
      var bp = s.batteryPct !== undefined ? s.batteryPct : _batteryPct;
      elBat.textContent = (typeof bp === 'number') ? (bp + '%') : '—%';
    }
    if (elWk) {
      var active = s.wakeLockActive !== undefined ? s.wakeLockActive : !!_wakeLock;
      if (_nativeFgActive) {
        elWk.textContent = 'Android Native GPS: ĐANG CHẠY NGẦM (Tắt màn hình OK)';
      } else {
        elWk.textContent = active ? 'Wake Lock: ĐANG GIỮ SÁNG' : 'Wake Lock: Tự động dự phòng';
      }
    }
    if (elAlert) {
      if (s.alertMsg) {
        elAlert.textContent = '⚠️ ' + s.alertMsg;
        elAlert.hidden = false;
      } else {
        elAlert.textContent = '';
        elAlert.hidden = true;
      }
    }
  }

  function recordPoint(trackState, pt, storageDb) {
    var list = Array.isArray(trackState) ? trackState : [];
    list.push({
      lat: pt.lat,
      lon: pt.lon,
      acc: typeof pt.acc === 'number' ? pt.acc : null,
      alt: typeof pt.alt === 'number' ? pt.alt : null,
      ts: pt.ts || Date.now()
    });
    var payload = {
      id: 'current',
      points: list,
      distanceM: calculateTrackDistanceM(list),
      startedAt: list[0] ? list[0].ts : Date.now(),
      updatedAt: Date.now(),
      active: true
    };
    if (storageDb && typeof storageDb.saveActiveTrack === 'function') {
      return storageDb.saveActiveTrack(payload).then(function () { return payload; });
    }
    return Promise.resolve(payload);
  }

  function restoreTrack(storageDb) {
    if (!storageDb || typeof storageDb.getActiveTrack !== 'function') {
      return Promise.resolve(null);
    }
    return storageDb.getActiveTrack().then(function (rec) {
      if (!rec || !Array.isArray(rec.points) || rec.points.length === 0) return null;
      return rec;
    }).catch(function () { return null; });
  }

  function clearTrack(storageDb) {
    if (!storageDb || typeof storageDb.clearActiveTrack !== 'function') {
      return Promise.resolve(true);
    }
    return storageDb.clearActiveTrack();
  }

  // ===== U10: Adaptive GPS Battery Throttle + 1D Kalman Smoothing =====
  function computeAdaptiveSampling(speedMps, stationaryMs, batteryPct) {
    var sp = Math.max(0, Number(speedMps || 0));
    var stMs = Math.max(0, Number(stationaryMs || 0));
    var bat = (typeof batteryPct === 'number' && !isNaN(batteryPct)) ? batteryPct : 100;
    if (bat <= 20) return { intervalMs: 15000, mode: 'Pin yếu', estSavingPct: 55 };
    if (stMs >= 15000 || sp < 0.25) return { intervalMs: 12000, mode: 'Đứng yên', estSavingPct: 42 };
    if (sp < 1.8) return { intervalMs: 4000, mode: 'Đi bộ', estSavingPct: 22 };
    return { intervalMs: 1500, mode: 'Di chuyển nhanh', estSavingPct: 0 };
  }

  function createKalmanFilter(qMeters, rMeters) {
    var q = Number(qMeters || 1.5);
    var r = Number(rMeters || 6.0);
    var estLat = null, estLon = null, pLat = 10, pLon = 10;
    return {
      update: function (lat, lon, accuracyM) {
        var measR = Math.max(1.5, Number(accuracyM || r));
        if (estLat === null) {
          estLat = lat; estLon = lon; pLat = measR; pLon = measR;
          return { lat: lat, lon: lon };
        }
        pLat += q; pLon += q;
        var kLat = pLat / (pLat + measR);
        var kLon = pLon / (pLon + measR);
        estLat = estLat + kLat * (lat - estLat);
        estLon = estLon + kLon * (lon - estLon);
        pLat = (1 - kLat) * pLat;
        pLon = (1 - kLon) * pLon;
        return { lat: Number(estLat.toFixed(7)), lon: Number(estLon.toFixed(7)) };
      },
      reset: function () { estLat = null; estLon = null; pLat = 10; pLon = 10; }
    };
  }

  // ===== Native Capacitor Android Foreground GPS Bridge (0-error Web-PWA fallback) =====
  function isNativeAndroid() {
    try {
      return typeof window !== 'undefined' &&
        window.Capacitor &&
        typeof window.Capacitor.isNativePlatform === 'function' &&
        window.Capacitor.isNativePlatform() &&
        typeof window.Capacitor.getPlatform === 'function' &&
        window.Capacitor.getPlatform() === 'android';
    } catch (_e) {
      return false;
    }
  }

  function startNativeForegroundGps(opts) {
    if (!isNativeAndroid()) {
      _nativeFgActive = false;
      return Promise.resolve({ native: false, active: false });
    }
    try {
      var plugin = window.Capacitor.Plugins && window.Capacitor.Plugins.ForegroundGps;
      if (!plugin || typeof plugin.start !== 'function') {
        _nativeFgActive = false;
        return Promise.resolve({ native: true, active: false, error: 'PLUGIN_MISSING' });
      }
      var payload = {
        title: (opts && opts.title) || 'LPN Field AI đang ghi vết GPS',
        text: (opts && opts.text) || 'Đang bảo vệ tuyến khảo sát rừng (tắt màn hình vẫn ghi)'
      };
      return Promise.resolve(plugin.start(payload)).then(function (res) {
        _nativeFgActive = !!(res && res.active);
        return { native: true, active: _nativeFgActive, raw: res };
      }).catch(function () {
        _nativeFgActive = false;
        return { native: true, active: false };
      });
    } catch (_e) {
      _nativeFgActive = false;
      return Promise.resolve({ native: true, active: false });
    }
  }

  function stopNativeForegroundGps() {
    var wasActive = _nativeFgActive;
    _nativeFgActive = false;
    if (!isNativeAndroid()) {
      return Promise.resolve({ native: false, active: false });
    }
    try {
      var plugin = window.Capacitor.Plugins && window.Capacitor.Plugins.ForegroundGps;
      if (!plugin || typeof plugin.stop !== 'function') {
        return Promise.resolve({ native: true, active: false });
      }
      return Promise.resolve(plugin.stop()).then(function () {
        return { native: true, active: false, wasActive: wasActive };
      }).catch(function () {
        return { native: true, active: false };
      });
    } catch (_e) {
      return Promise.resolve({ native: true, active: false });
    }
  }

  return {
    isNativeAndroid: isNativeAndroid,
    startNativeForegroundGps: startNativeForegroundGps,
    stopNativeForegroundGps: stopNativeForegroundGps,
    isNativeForegroundActive: function () { return _nativeFgActive; },
    computeAdaptiveSampling: computeAdaptiveSampling,
    createKalmanFilter: createKalmanFilter,
    GPS_DROPOUT_MS: GPS_DROPOUT_MS,
    GPS_MAX_ACCURACY_M: GPS_MAX_ACCURACY_M,
    UNLOCK_THRESHOLD: UNLOCK_THRESHOLD,
    haversineMeters: haversineMeters,
    calculateTrackDistanceM: calculateTrackDistanceM,
    evaluateGpsHealth: evaluateGpsHealth,
    requestWakeLock: requestWakeLock,
    releaseWakeLock: releaseWakeLock,
    isWakeLockActive: function () { return !!_wakeLock; },
    isOledActive: function () { return _oledActive; },
    ensureVisibilityListener: ensureVisibilityListener,
    triggerAlert: triggerAlert,
    initBatteryMonitor: initBatteryMonitor,
    getBatteryPct: function () { return _batteryPct; },
    enterOledMode: enterOledMode,
    exitOledMode: exitOledMode,
    handleUnlockSlider: handleUnlockSlider,
    updateOledStats: updateOledStats,
    recordPoint: recordPoint,
    restoreTrack: restoreTrack,
    clearTrack: clearTrack
  };
}));
