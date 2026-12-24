/* LPN Field AI V02 — 4-Pillar Dual-Mode AI Copilot + Vietnamese TTS
 * - Không gọi /api/health trên domain công khai (lephucnhat.vn) -> 0 lỗi 404 console.
 * - TUYỆT ĐỐI KHÔNG hardcode API key trong mã nguồn frontend.
 */
(function (root) {
  'use strict';

  var LS_KEY = 'lpn_field_gemini_key';
  var _proxyOnline = false;
  var _proxyProviders = { gemini: false, deepseek: false };

  function isLocalOrLanHost() {
    var h = (location && location.hostname) ? location.hostname : '';
    if (!h) return false;
    return (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      /^192\.168\./.test(h) ||
      /^10\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)
    );
  }

  function getUserKey() {
    try { return (localStorage.getItem(LS_KEY) || '').trim(); } catch (_e) { return ''; }
  }

  function setUserKey(val) {
    try {
      var clean = (val || '').trim();
      if (!clean) localStorage.removeItem(LS_KEY);
      else localStorage.setItem(LS_KEY, clean);
      return true;
    } catch (_e) { return false; }
  }

  function detectBackend() {
    if (typeof fetch !== 'function' || location.protocol === 'file:' || !isLocalOrLanHost()) {
      _proxyOnline = false;
      return Promise.resolve({ proxy: false, providers: _proxyProviders });
    }
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 1500) : null;
    return fetch('./api/health', { signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) {
        if (timer) clearTimeout(timer);
        if (!r.ok) throw new Error('no proxy');
        return r.json();
      })
      .then(function (data) {
        _proxyOnline = !!(data && data.proxy);
        _proxyProviders = (data && data.providers) || _proxyProviders;
        return { proxy: _proxyOnline, providers: _proxyProviders };
      })
      .catch(function () {
        if (timer) clearTimeout(timer);
        _proxyOnline = false;
        return { proxy: false, providers: _proxyProviders };
      });
  }

  function getModeLabel() {
    if (_proxyOnline && (_proxyProviders.gemini || _proxyProviders.deepseek)) {
      return 'Proxy Local PC (Gemini/DeepSeek)';
    }
    if (getUserKey()) {
      return 'BYOK Gemini (localStorage)';
    }
    return 'Offline Heuristic Thông minh (0 cần key)';
  }

  var GEMINI_LIVE_MODELS = [
    'gemini-3-flash-preview',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite'
  ];

  function callGeminiWithFallback(body, timeoutLabel) {
    var key = getUserKey();
    if (!key) return Promise.reject(new Error('Chưa nhập Gemini API Key'));
    var idx = 0;
    function tryNext(lastErr) {
      if (idx >= GEMINI_LIVE_MODELS.length) {
        return Promise.reject(lastErr || new Error(timeoutLabel + ': không model Gemini khả dụng'));
      }
      var model = GEMINI_LIVE_MODELS[idx++];
      var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + encodeURIComponent(key);
      return fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }).then(function (r) {
        if (!r.ok) {
          return tryNext(new Error(timeoutLabel + ' (' + model + ') HTTP ' + r.status));
        }
        return r.json().then(function (d) {
          var parts = (d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || [];
          var text = parts.map(function (p) { return p.text || ''; }).join('').trim();
          if (!text) return tryNext(new Error(timeoutLabel + ' (' + model + ') empty response'));
          return text;
        });
      }).catch(function (err) {
        return tryNext(err);
      });
    }
    return tryNext(null);
  }

  function callDirectGeminiText(prompt, systemPrompt, jsonMode) {
    var body = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2 }
    };
    if (systemPrompt) body.systemInstruction = { parts: [{ text: systemPrompt }] };
    if (jsonMode) body.generationConfig.responseMimeType = 'application/json';
    return callGeminiWithFallback(body, 'Gemini');
  }

  function callDirectGeminiVision(prompt, dataUrl) {
    var mime = 'image/jpeg';
    var b64 = dataUrl;
    if (dataUrl.indexOf(',') > 0 && dataUrl.indexOf('data:') === 0) {
      var parts = dataUrl.split(',');
      b64 = parts[1];
      if (parts[0].indexOf('image/png') >= 0) mime = 'image/png';
      else if (parts[0].indexOf('image/webp') >= 0) mime = 'image/webp';
    }
    var body = {
      contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType: mime, data: b64 } }] }],
      generationConfig: { temperature: 0.25 }
    };
    return callGeminiWithFallback(body, 'Gemini Vision');
  }

  function safeParseJson(text) {
    try { return JSON.parse(text); } catch (_e) {
      var m = String(text || '').match(/\{[\s\S]*\}/);
      if (m) { try { return JSON.parse(m[0]); } catch (_e2) { return null; } }
      return null;
    }
  }

  function offlineVoiceExtract(transcript) {
    var raw = (transcript || '').trim();
    var norm = (root.LPN_VN2000 && root.LPN_VN2000.normalizeVi)
      ? root.LPN_VN2000.normalizeVi(raw)
      : raw.toLowerCase();

    var category = 'Lâm nghiệp / Rừng';
    if (/(moc ranh|ranh gioi|thua dat|dia chinh|so do|cot moc)/.test(norm)) category = 'Địa chính / Mốc ranh';
    else if (/(sat lo|chay rung|ngap|lu lut|gay do|vo duong|su co)/.test(norm)) category = 'Sự cố / Cảnh báo';
    else if (/(lua|ngo|san|ca phe|tieu|cao su|an xoa|che vang|cay an qua|vuon)/.test(norm)) category = 'Nông nghiệp / HTX';
    else if (/(duong|kenh|suoi|cong trinh|cau|duong mon)/.test(norm)) category = 'Hạ tầng / Giao thông';

    var species = '';
    if (root.LPN_SPECIES && typeof root.LPN_SPECIES.search === 'function') {
      var spHits = root.LPN_SPECIES.search(raw, 1);
      if (spHits && spHits.length) species = spHits[0].n;
    }
    if (!species) {
      var known = ['keo lai', 'an xoa', 'che vang', 'bach dan', 'thong nhua', 'lim xanh', 'doi xanh', 'ca phe', 'ho tieu', 'sat lo'];
      for (var i = 0; i < known.length; i++) {
        if (norm.indexOf(known[i]) >= 0) { species = known[i]; break; }
      }
    }

    var severity = 'Trung bình';
    if (/(nghiem trong|khan cap|nguy hiem|chay|sat lo manh|chet nhieu|mat moc)/.test(norm)) severity = 'Cao';
    else if (/(tot|on dinh|binh thuong|xanh tot|it|nhe|chuan)/.test(norm)) severity = 'Thấp';

    var status = 'Đang khảo sát';
    if (/(tot|xanh tot|on dinh|phat trien tot|dat chuan)/.test(norm)) status = 'Tốt / Ổn định';
    else if (/(sau benh|vang la|chet|bi hai|kho)/.test(norm)) status = 'Có sâu bệnh / Hư hại';
    else if (/(sat lo|chay|ngap|gay)/.test(norm)) status = 'Cần xử lý gấp';
    else if (/(tranh chap|chong lan|lech|mat moc)/.test(norm)) status = 'Cần xác minh ranh';

    var name = raw.length > 42 ? raw.slice(0, 42).trim() + '…' : (raw || 'Điểm khảo sát hiện trường');
    return {
      name: name,
      category: category,
      species: species || 'Chưa xác định',
      status: status,
      severity: severity,
      notes: raw,
      source: 'Offline Heuristic'
    };
  }

  function parseVoiceToGis(transcript, gpsContext) {
    var text = (transcript || '').trim();
    if (!text) return Promise.reject(new Error('Vui lòng nói hoặc nhập mô tả trước khi bóc tách.'));
    var sysPrompt = 'Bạn là trợ lý GIS hiện trường Việt Nam. Bóc tách câu nói tiếng Việt thành JSON duy nhất với các khóa: name (<=8 từ), category ("Lâm nghiệp / Rừng"|"Nông nghiệp / HTX"|"Địa chính / Mốc ranh"|"Sự cố / Cảnh báo"|"Hạ tầng / Giao thông"), species, status, severity ("Thấp"|"Trung bình"|"Cao"), notes.';

    if (_proxyOnline) {
      return fetch('./api/ai/voice-extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: text, gps: gpsContext || {} })
      })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (d && d.ok && d.result) return Object.assign({}, d.result, { source: d.provider || 'Local Proxy AI' });
          return offlineVoiceExtract(text);
        })
        .catch(function () { return offlineVoiceExtract(text); });
    }
    if (getUserKey()) {
      return callDirectGeminiText('Câu hiện trường: "' + text + '"', sysPrompt, true)
        .then(function (resp) {
          var parsed = safeParseJson(resp);
          if (parsed && parsed.name) return Object.assign({}, parsed, { source: 'Gemini 3 Flash (BYOK)' });
          return offlineVoiceExtract(text);
        })
        .catch(function () { return offlineVoiceExtract(text); });
    }
    return Promise.resolve(offlineVoiceExtract(text));
  }

  function analyzeFieldPhoto(imageDataUrl, context) {
    var prompt = 'Bạn là chuyên gia lâm nghiệp, nông nghiệp và địa chính Việt Nam. Phân tích ảnh thực địa này và trả lời ngắn gọn tiếng Việt gồm 4 dòng:\n1) Mô tả hiện trạng: ...\n2) Phân loại/Thẻ gợi ý: ...\n3) Mức độ ưu tiên (Thấp/Trung bình/Cao): ...\n4) Đề xuất xử lý thực tế: ...\nThông tin kèm: ' + JSON.stringify(context || {});
    if (_proxyOnline) {
      return fetch('./api/ai/vision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: imageDataUrl, prompt: prompt })
      })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (d && d.ok && d.text) return { ok: true, text: d.text, source: d.provider || 'Local Proxy Vision' };
          return { ok: false, text: d.error || 'Proxy chưa kết nối được Gemini Vision', source: 'Offline' };
        })
        .catch(function (err) { return { ok: false, text: 'Lỗi Proxy: ' + err.message, source: 'Offline' }; });
    }
    if (getUserKey()) {
      return callDirectGeminiVision(prompt, imageDataUrl)
        .then(function (txt) { return { ok: true, text: txt, source: 'Gemini 3 Flash Vision (BYOK)' }; })
        .catch(function (err) { return { ok: false, text: 'Lỗi Gemini Vision: ' + err.message, source: 'BYOK' }; });
    }
    return Promise.resolve({
      ok: false,
      text: 'Ảnh đã đóng dấu tọa độ WGS-84 & VN-2000 và lưu offline. Để AI nhận diện sâu bệnh/hiện trạng tự động, hãy nhập Gemini API Key cá nhân tại tab Cài đặt hoặc chạy qua Proxy Local PC.',
      source: 'Offline'
    });
  }

  function buildOfflineCopilotSummary(audit) {
    var lines = [];
    lines.push('Tổng hợp hiện trường: ' + audit.totalCount + ' đối tượng (Điểm: ' + audit.pointCount + ', Tuyến: ' + audit.lineCount + ', Vùng: ' + audit.polygonCount + '), tổng diện tích ' + audit.totalAreaHa.toFixed(4) + ' ha, điểm chất lượng EUDR ' + audit.score + '/100.');
    if (audit.selfIntersections.length) {
      lines.push('• CẦN SỬA GẤP (EUDR): ' + audit.selfIntersections.length + ' lô tự cắt ranh (' + audit.selfIntersections.map(function (x) { return x.name; }).join(', ') + ').');
    }
    if (audit.overlaps.length) {
      lines.push('• CHỒNG LẤN RANH: ' + audit.overlaps.length + ' cặp lô (' + audit.overlaps.map(function (x) { return x.pairKey; }).join('; ') + ').');
    }
    if (audit.gpsOutliers.length) {
      lines.push('• LỆCH TỌA ĐỘ: ' + audit.gpsOutliers.length + ' điểm cách xa tâm > 25 km.');
    }
    if (audit.poorAccuracyItems.length) {
      lines.push('• GPS YẾU (> 15m): ' + audit.poorAccuracyItems.length + ' đối tượng nên đo lại nơi thoáng trời.');
    }
    if (!audit.selfIntersections.length && !audit.overlaps.length && !audit.gpsOutliers.length) {
      lines.push('• Hình học sạch — sẵn sàng xuất GeoJSON/EUDR/KML/GPX/CSV mở thẳng trong QGIS.');
    }
    return lines.join('\n');
  }

  function runGeoCopilotAudit(features, audit) {
    var fallback = buildOfflineCopilotSummary(audit);
    var payload = {
      totalCount: audit.totalCount,
      totalAreaHa: Number(audit.totalAreaHa.toFixed(4)),
      totalLengthM: Number(audit.totalLengthM.toFixed(1)),
      score: audit.score,
      selfIntersections: audit.selfIntersections,
      overlaps: audit.overlaps,
      gpsOutliers: audit.gpsOutliers,
      poorAccuracyCount: audit.poorAccuracyItems.length,
      samples: (features || []).slice(0, 12).map(function (f) {
        var p = f.properties || {};
        return { name: p.name, type: f.geometry.type, category: p.category, species: p.species, status: p.status };
      })
    };
    if (_proxyOnline) {
      return fetch('./api/ai/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audit: payload })
      })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (d && d.ok && d.text) return { text: d.text, source: d.provider || 'Local Proxy AI' };
          return { text: fallback, source: 'Offline Audit Rule Engine' };
        })
        .catch(function () { return { text: fallback, source: 'Offline Audit Rule Engine' }; });
    }
    if (getUserKey()) {
      return callDirectGeminiText('Tóm tắt báo cáo kiểm toán GIS hiện trường tiếng Việt (5-7 dòng súc tích):\n' + JSON.stringify(payload), 'Bạn là chuyên gia GIS & EUDR Việt Nam.', false)
        .then(function (txt) { return { text: txt, source: 'Gemini 3 Flash (BYOK)' }; })
        .catch(function () { return { text: fallback, source: 'Offline Audit Rule Engine' }; });
    }
    return Promise.resolve({ text: fallback, source: 'Offline Audit Rule Engine' });
  }

  // [AI 4] Kiểm định OTC & Nhận diện Loài cây / Sâu bệnh
  function auditOtcAndSpecies(summary, trees, photoDataUrl) {
    var otcAudit = (root.LPN_OTC && root.LPN_OTC.auditOtcTrees)
      ? root.LPN_OTC.auditOtcTrees(trees || [])
      : { valid: true, warnings: [], score: 100 };

    var offlineLines = [
      'Kiểm định Ô Tiêu Chuẩn (OTC): ' + summary.treeCount + ' cây • Mật độ ' + Math.round(summary.densityPerHa) + ' cây/ha • Trữ lượng ' + summary.stockM3PerHa.toFixed(2) + ' m³/ha • Carbon ' + summary.carbonTonPerHa.toFixed(2) + ' tấn C/ha.',
      'Đường kính TB: ' + summary.meanD13.toFixed(2) + ' cm | Chiều cao TB: ' + summary.meanHvn.toFixed(2) + ' m | Điểm chất lượng số liệu: ' + otcAudit.score + '/100.'
    ];
    if (otcAudit.warnings.length > 0) {
      offlineLines.push('Cảnh báo bất thường cần kiểm tra lại tại rừng:');
      otcAudit.warnings.slice(0, 6).forEach(function (w) { offlineLines.push('• ' + w); });
    } else {
      offlineLines.push('Tất cả số đo D1.3 và Hvn đều nằm trong biên sinh học hợp lý.');
    }
    var fallbackText = offlineLines.join('\n');

    if (photoDataUrl && (_proxyOnline || getUserKey())) {
      var imgPrompt = 'Bạn là chuyên gia lâm học Việt Nam. Nhận diện loài cây/triệu chứng sâu bệnh trong ảnh lá/thân cây này và đối chiếu với số liệu OTC: ' + JSON.stringify({ n: summary.treeCount, dTb: summary.meanD13.toFixed(1), hTb: summary.meanHvn.toFixed(1), mHa: summary.stockM3PerHa.toFixed(1) }) + '. Trả lời 5 dòng ngắn gọn tiếng Việt.';
      return analyzeFieldPhoto(photoDataUrl, { task: 'OTC Species & Health', summary: imgPrompt })
        .then(function (r) {
          return { text: fallbackText + '\n\n[Nhận diện ảnh lá/thân cây]:\n' + r.text, source: r.source, score: otcAudit.score };
        });
    }

    if (_proxyOnline) {
      return fetch('./api/ai/otc-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary: summary, warnings: otcAudit.warnings, treeCount: (trees || []).length })
      })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (d && d.ok && d.text) return { text: d.text, source: d.provider || 'Local Proxy AI 4', score: otcAudit.score };
          return { text: fallbackText, source: 'Offline OTC Rule Engine', score: otcAudit.score };
        })
        .catch(function () { return { text: fallbackText, source: 'Offline OTC Rule Engine', score: otcAudit.score }; });
    }

    if (getUserKey()) {
      return callDirectGeminiText(
        'Đánh giá nhanh chất lượng và khuyến nghị lâm sinh (tỉa thưa/chăm sóc/thu hoạch) cho phiếu OTC sau (tiếng Việt 4-6 dòng):\n' + fallbackText,
        'Bạn là kỹ sư lâm nghiệp thực chiến tại Việt Nam.',
        false
      )
        .then(function (txt) { return { text: fallbackText + '\n\n' + txt, source: 'Gemini 3 Flash (BYOK)', score: otcAudit.score }; })
        .catch(function () { return { text: fallbackText, source: 'Offline OTC Rule Engine', score: otcAudit.score }; });
    }

    return Promise.resolve({ text: fallbackText, source: 'Offline OTC Rule Engine', score: otcAudit.score });
  }

  function speakVietnamese(text) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(String(text || '').slice(0, 1200));
      u.lang = 'vi-VN';
      u.rate = 0.98;
      var voices = window.speechSynthesis.getVoices() || [];
      var viVoice = voices.find(function (v) { return /^vi/i.test(v.lang); });
      if (viVoice) u.voice = viVoice;
      window.speechSynthesis.speak(u);
      return true;
    } catch (_e) {
      return false;
    }
  }

  function stopSpeaking() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch (_e) { /* ignore */ }
    }
  }

  root.LPN_AI = {
    detectBackend: detectBackend,
    getUserKey: getUserKey,
    setUserKey: setUserKey,
    getModeLabel: getModeLabel,
    isProxyOnline: function () { return _proxyOnline; },
    parseVoiceToGis: parseVoiceToGis,
    analyzeFieldPhoto: analyzeFieldPhoto,
    runGeoCopilotAudit: runGeoCopilotAudit,
    auditOtcAndSpecies: auditOtcAndSpecies,
    speakVietnamese: speakVietnamese,
    stopSpeaking: stopSpeaking
  };
}(typeof self !== 'undefined' ? self : this));
