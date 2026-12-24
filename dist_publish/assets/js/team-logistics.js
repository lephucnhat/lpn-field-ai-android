/* LPN Field AI V11 — Team Collaboration, Attendance, Meal Tally & Field Expense Logbook (UMD) */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LPN_TEAM = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MEMBER_COLORS = ['#047857', '#2563eb', '#d97706', '#7c3aed', '#dc2626', '#0d9488', '#db2777'];

  function pickMemberColor(index) {
    return MEMBER_COLORS[Math.abs(index || 0) % MEMBER_COLORS.length];
  }

  function mergeTeamFeatures(existingFeatures, incomingFeatures, memberName, colorHex) {
    var existing = Array.isArray(existingFeatures) ? existingFeatures.slice() : [];
    var incoming = Array.isArray(incomingFeatures) ? incomingFeatures : [];
    var seenIds = {};
    existing.forEach(function (f) { if (f && f.id) seenIds[f.id] = true; });

    var added = 0;
    var skippedDup = 0;
    var color = colorHex || pickMemberColor(existing.length);

    incoming.forEach(function (f, idx) {
      if (!f || !f.geometry) return;
      var id = f.id || ((f.properties && f.properties.id) || ('tm_' + Date.now() + '_' + idx));
      if (seenIds[id]) {
        skippedDup++;
        return;
      }
      seenIds[id] = true;
      var copy = JSON.parse(JSON.stringify(f));
      copy.id = id;
      copy.properties = copy.properties || {};
      copy.properties.id = id;
      copy.properties.teamMember = copy.properties.teamMember || memberName || 'Thành viên';
      copy.properties.memberColor = copy.properties.memberColor || color;
      existing.unshift(copy);
      added++;
    });

    return { features: existing, added: added, skippedDup: skippedDup };
  }

  function summarizeLogistics(entries) {
    var list = Array.isArray(entries) ? entries : [];
    var totalWorkdays = 0;
    var totalMeals = 0;
    var totalMealCost = 0;
    var totalFuelCost = 0;
    var totalSupplyCost = 0;
    var byMember = {};

    list.forEach(function (e) {
      if (!e) return;
      var name = String(e.member || 'Không tên').trim();
      var wd = Number(e.workdays || 0);
      var meals = Number(e.breakfast || 0) + Number(e.lunch || 0) + Number(e.dinner || 0);
      var mealPrice = Number(e.mealPrice || 35000);
      var mCost = meals * mealPrice;
      var fuel = Number(e.fuelCost || 0);
      var supply = Number(e.supplyCost || 0);

      totalWorkdays += wd;
      totalMeals += meals;
      totalMealCost += mCost;
      totalFuelCost += fuel;
      totalSupplyCost += supply;

      if (!byMember[name]) byMember[name] = { workdays: 0, meals: 0, totalVnd: 0 };
      byMember[name].workdays += wd;
      byMember[name].meals += meals;
      byMember[name].totalVnd += (mCost + fuel + supply);
    });

    return {
      entryCount: list.length,
      totalWorkdays: Number(totalWorkdays.toFixed(2)),
      totalMeals: totalMeals,
      totalMealCost: Math.round(totalMealCost),
      totalFuelCost: Math.round(totalFuelCost),
      totalSupplyCost: Math.round(totalSupplyCost),
      grandTotalVnd: Math.round(totalMealCost + totalFuelCost + totalSupplyCost),
      byMember: byMember
    };
  }

  function csvCell(val) {
    var s = String(val === undefined || val === null ? '' : val);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function exportLogisticsCsv(teamMeta, entries) {
    var meta = teamMeta || { teamCode: 'DOAN-QT-01', teamName: 'Tổ thực địa HTX Keo Sơn' };
    var sum = summarizeLogistics(entries);
    var rows = [
      ['STT', 'Ma_Doan', 'Ngay', 'Thanh_Vien', 'Lo_Khu_Vuc', 'Ngay_Cong', 'Bua_Sang', 'Bua_Trua', 'Bua_Toi', 'Don_Gia_Bua_VND', 'Tien_Com_VND', 'Xang_Xe_VND', 'Vat_Tu_VND', 'Tong_Cong_VND', 'Ghi_Chu'].map(csvCell).join(',')
    ];
    (entries || []).forEach(function (e, i) {
      var meals = Number(e.breakfast || 0) + Number(e.lunch || 0) + Number(e.dinner || 0);
      var mp = Number(e.mealPrice || 35000);
      var mc = meals * mp;
      var fuel = Number(e.fuelCost || 0);
      var sup = Number(e.supplyCost || 0);
      rows.push([
        i + 1, meta.teamCode || 'DOAN-01', e.date || '', e.member || '', e.lotCode || '',
        Number(e.workdays || 0), Number(e.breakfast || 0), Number(e.lunch || 0), Number(e.dinner || 0),
        mp, mc, fuel, sup, mc + fuel + sup, e.note || ''
      ].map(csvCell).join(','));
    });
    rows.push('');
    rows.push([
      'TONG_QUYET_TOAN', meta.teamCode || 'DOAN-01', '', 'Toàn đoàn (' + sum.entryCount + ' dòng)', '',
      sum.totalWorkdays, '', sum.totalMeals, 'suất', '',
      sum.totalMealCost, sum.totalFuelCost, sum.totalSupplyCost, sum.grandTotalVnd, 'Chuẩn kế toán HTX'
    ].map(csvCell).join(','));
    return '\uFEFF' + rows.join('\r\n');
  }

  return {
    MEMBER_COLORS: MEMBER_COLORS,
    pickMemberColor: pickMemberColor,
    mergeTeamFeatures: mergeTeamFeatures,
    summarizeLogistics: summarizeLogistics,
    exportLogisticsCsv: exportLogisticsCsv
  };
}));
