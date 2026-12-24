/* LPN Field AI V11 — Free Cloud Sync via User-Owned Google Apps Script Webhook (0 VPS cost) */
(function (root) {
  'use strict';

  var LS_WEBHOOK = 'lpn_field_cloud_webhook';
  var LS_QUEUE = 'lpn_field_cloud_queue';

  var APPS_SCRIPT_TEMPLATE =
    'function doPost(e) {\n' +
    '  var data = JSON.parse(e.postData.contents);\n' +
    '  var ss = SpreadsheetApp.getActiveSpreadsheet();\n' +
    '  var sh = ss.getSheetByName("LPN_FieldAI") || ss.insertSheet("LPN_FieldAI");\n' +
    '  if (sh.getLastRow() === 0) sh.appendRow(["ThoiGian","MaDoan","Loai","Ten/ThanhVien","DienTich_Ha","ChiTiet_JSON"]);\n' +
    '  (data.items || []).forEach(function(it) {\n' +
    '    sh.appendRow([new Date(), data.teamCode || "", it.kind || "feature", it.label || "", it.areaHa || 0, JSON.stringify(it.payload || {})]);\n' +
    '  });\n' +
    '  return ContentService.createTextOutput(JSON.stringify({ ok: true, count: (data.items || []).length })).setMimeType(ContentService.MimeType.JSON);\n' +
    '}';

  function getWebhookUrl() {
    try { return (localStorage.getItem(LS_WEBHOOK) || '').trim(); } catch (_e) { return ''; }
  }

  function setWebhookUrl(url) {
    try {
      var clean = String(url || '').trim();
      if (!clean) localStorage.removeItem(LS_WEBHOOK);
      else localStorage.setItem(LS_WEBHOOK, clean);
      return true;
    } catch (_e) { return false; }
  }

  function getQueue() {
    try {
      var raw = localStorage.getItem(LS_QUEUE);
      return raw ? JSON.parse(raw) : [];
    } catch (_e) { return []; }
  }

  function saveQueue(arr) {
    try { localStorage.setItem(LS_QUEUE, JSON.stringify(arr || [])); } catch (_e) {}
  }

  function enqueueItem(kind, label, areaHa, payload) {
    var q = getQueue();
    q.push({ id: 'q_' + Date.now() + '_' + q.length, kind: kind, label: label, areaHa: areaHa || 0, payload: payload || {}, ts: new Date().toISOString() });
    saveQueue(q);
    return q.length;
  }

  function flushQueue(teamCode) {
    var url = getWebhookUrl();
    var q = getQueue();
    if (!url) return Promise.reject(new Error('Chưa nhập URL Google Apps Script Webhook.'));
    if (!q.length) return Promise.resolve({ ok: true, sent: 0, remaining: 0 });
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ teamCode: teamCode || 'DOAN-QT-01', items: q })
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      saveQueue([]);
      return { ok: true, sent: q.length, remaining: 0 };
    });
  }

  root.LPN_CLOUD = {
    APPS_SCRIPT_TEMPLATE: APPS_SCRIPT_TEMPLATE,
    getWebhookUrl: getWebhookUrl,
    setWebhookUrl: setWebhookUrl,
    getQueue: getQueue,
    enqueueItem: enqueueItem,
    clearQueue: function () { saveQueue([]); },
    flushQueue: flushQueue
  };
}(typeof self !== 'undefined' ? self : this));
