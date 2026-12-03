/* הלחם של השכן: אפליקציית הניהול.
 * הכול נשמר בגיליון דרך Apps Script (Admin.gs). כל פעולה נרשמת קודם בטלפון,
 * ונשלחת ברקע, כך שגם בלי קליטה אפשר להמשיך לעבוד. */
(function () {
  'use strict';
  var API = (window.BREAD_CONFIG && window.BREAD_CONFIG.api) || '';
  // demo: /admin/#demo shows made-up data and saves nothing (for trying the app before it is connected)
  var DEMO = /[#?&]demo\b/.test(location.hash + location.search) && !!window.BREAD_DEMO;
  var LS = DEMO ? {key: 'demo-k', data: 'demo-data', queue: 'demo-queue', tab: 'demo-tab'} : {key: 'bk-admin', data: 'bk-data', queue: 'bk-queue', tab: 'bk-tab'};
  var KEY = '', D = null, Q = [], TAB = 'week', S = null; // S = the open sheet
  var sending = false, offline = false, lastLoad = 0, reloadT = 0, sub = {bake: 'bake', people: 'all', stats: 'weeks'};
  var app = document.getElementById('app');

  // ---------- small helpers ----------
  function ls(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k);
      if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v);
    } catch (e) { return null; }
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]; }); }
  function nis(n, dec) {
    n = Number(n) || 0;
    var s = Math.abs(n).toLocaleString('he-IL', {minimumFractionDigits: dec ? 2 : 0, maximumFractionDigits: dec ? 2 : 0});
    return (n < 0 ? '−' : '') + '₪' + s;
  }
  function r2(n) { return Math.round(n * 100) / 100; }
  function norm(s) { return String(s || '').toLowerCase().replace(/[\u200e\u200f\u2066-\u2069.!?:"״()]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function digits(s) { return String(s || '').replace(/\D/g, ''); }
  function phone9(s) { var d = digits(s); if (d.indexOf('972') === 0) d = d.slice(3); d = d.replace(/^0+/, ''); return /^5\d{8}$/.test(d) ? d : ''; }
  function nid(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function pad(x) { return ('0' + x).slice(-2); }
  var DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
  var MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
  // '2026-12-03 20:00' (Israel time, the phone's own clock) -> Date
  function pdate(s) {
    var m = String(s || '').match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
    return m ? new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null;
  }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function ymdhm(d) { return ymd(d) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function dayLabel(s, short) { var d = pdate(s); return d ? (short ? '' : 'יום ') + DAYS[d.getDay()] + ' ' + d.getDate() + '.' + (d.getMonth() + 1) : (s || ''); }
  function dm(s) { var d = pdate(s); return d ? d.getDate() + '.' + (d.getMonth() + 1) : ''; }
  function when(d) { return 'ביום ' + DAYS[d.getDay()] + ' ' + d.getDate() + '.' + (d.getMonth() + 1) + ' ב־' + d.getHours() + ':' + pad(d.getMinutes()); }
  function addDays(s, n) { var d = pdate(s); if (!d) return s; var hasT = /\d:\d\d/.test(s); d.setDate(d.getDate() + n); return hasT ? ymdhm(d) : ymd(d); }
  function itemsText(items, sep) { return Object.keys(items || {}).filter(function (k) { return items[k] > 0; }).map(function (k) { return items[k] + ' ' + k; }).join(sep || ' · '); }
  function parseItems(t) {
    var out = {};
    String(t || '').split(/[,·\n]/).forEach(function (p) {
      var m = p.trim().match(/^(\d+)\s+(.+)$/) || p.trim().match(/^(.+?)\s+(\d+)$/);
      if (!m) return;
      var q = /^\d+$/.test(m[1]) ? +m[1] : +m[2], n = (/^\d+$/.test(m[1]) ? m[2] : m[1]).trim();
      if (q > 0) out[n] = (out[n] || 0) + q;
    });
    return out;
  }
  function ago(n) { if (n === undefined || n === '') return ''; n = +n; return n <= 0 ? 'הזמין היום' : n === 1 ? 'אתמול' : n < 14 ? 'לפני ' + n + ' ימים' : 'לפני ' + Math.round(n / 7) + ' שבועות'; }
  function waLink(p) { var d = phone9(p); return d ? 'https://wa.me/972' + d : ''; }
  function telLink(p) { var d = digits(p); return d.length >= 9 ? 'tel:' + (d.indexOf('972') === 0 ? '+' + d : d) : ''; }

  var I = {
    week: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
    pay: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="6" width="19" height="13" rx="2"/><path d="M2.5 10.5h19M6.5 15h4"/></svg>',
    bake: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14c0-4.4 3.6-8 8-8s8 3.6 8 8v2a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z"/><path d="M9 10l-1.5 3M13 9.5l-1.5 3M17 11l-1.2 2.5"/></svg>',
    people: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.3-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><circle cx="17" cy="9" r="2.5"/><path d="M16.5 14.6c2.6.2 4.4 1.9 5 4.9"/></svg>',
    stats: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>',
    wa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 20.5l1.3-4A8.5 8.5 0 1 1 8 19.6z"/><path d="M9 9.5c.3 2.2 2.3 4.2 4.5 4.5l1-1.2 2 1-.4 1.6c-3.6.3-7.6-3.7-7.3-7.3l1.6-.4 1 2z"/></svg>',
    map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>'
  };
  var TABS = [['week', 'השבוע'], ['pay', 'תשלומים'], ['bake', 'יום אפייה'], ['people', 'לקוחות'], ['stats', 'נתונים']];

  // ---------- start ----------
  (function start() {
    var m = location.hash.match(/k=([A-Za-z0-9]{20,})/);
    if (m) { ls(LS.key, m[1]); history.replaceState(null, '', location.pathname + location.search); }
    KEY = DEMO ? 'demo' : ls(LS.key) || '';
    try { Q = DEMO ? [] : JSON.parse(ls(LS.queue) || '[]'); } catch (e) { Q = []; }
    try { D = DEMO ? null : JSON.parse(ls(LS.data) || 'null'); } catch (e) { D = null; }
    TAB = ls(LS.tab) || 'week';
    if (!TABS.some(function (t) { return t[0] === TAB; })) TAB = 'week';
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
    if (!KEY) return lockScreen();
    shell();
    if (D) render();
    load();
    flush();
    setInterval(function () { if (document.visibilityState === 'visible' && !S) load(true); }, 90000);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && Date.now() - lastLoad > 30000) { flush(); load(true); } });
    window.addEventListener('online', function () { flush(); });
  })();

  function lockScreen(msg) {
    app.innerHTML = '<div class="lock"><div class="card"><img src="../img/logo-head.png" alt="">' +
      '<h2>האפליקציה נעולה</h2><p class="mut" style="margin:0">' + esc(msg || 'פותחים פעם אחת את הקישור האישי שלך (מ־adminKey ב־Apps Script), או מדביקים אותו כאן.') + '</p>' +
      '<input class="in" id="keyin" placeholder="הקישור או המפתח" autocomplete="off" dir="ltr">' +
      '<button class="b p" data-a="unlock">כניסה</button></div></div>';
  }

  function shell() {
    app.innerHTML =
      '<header class="top"><img src="../img/logo-head.png" alt=""><div class="t"><b>ניהול</b><span id="bk"></span></div><div class="sp"></div>' +
      (DEMO ? '<span class="tag w" title="נתונים בדויים, שום דבר לא נשמר">הדגמה</span>' : '') +
      '<button class="sync" id="sync" data-a="refresh" title="רענון"><i></i><span></span></button>' +
      '<button class="ib" data-a="settings" aria-label="הגדרות">' + I.gear + '</button></header>' +
      '<main class="view" id="view"></main>' +
      '<nav class="nav" id="nav">' + TABS.map(function (t) { return '<button data-a="tab" data-t="' + t[0] + '">' + I[t[0]] + '<span>' + t[1] + '</span></button>'; }).join('') +
      '<button class="gear" data-a="settings">' + I.gear + '<span>הגדרות</span></button></nav>' +
      '<button class="fab" id="fab" data-a="newOrder">' + I.plus + 'הזמנה</button>' +
      '<div id="sheet"></div><div id="toast"></div><div id="tip" class="tip hide"></div>';
  }

  // ---------- server ----------
  function call(body) {
    if (DEMO) { // nothing leaves the phone: the changes were already made on the screen
      var res = body.act === 'load' ? (D ? JSON.parse(JSON.stringify(D)) : JSON.parse(JSON.stringify(window.BREAD_DEMO))) : {ok: true, pid: body.pid, id: body.order && body.order.id};
      res.now = Date.now();
      return new Promise(function (ok) { setTimeout(function () { ok(res); }, 250); });
    }
    body.admin = KEY;
    return fetch(API, {method: 'POST', body: JSON.stringify(body)}).then(function (r) { return r.json(); });
  }
  function load(quiet) {
    if (!API) return toast('חסרה כתובת השרת ב־config.js');
    if (Q.length) { if (!sending) flush(); return; }
    lastLoad = Date.now();
    if (!quiet) syncState('busy');
    call({act: 'load'}).then(function (res) {
      if (res && res.error === 'key') { ls(LS.key, null); ls(LS.data, null); KEY = ''; return lockScreen('המפתח לא תקין או שהוחלף. פתח שוב את הקישור החדש.'); }
      if (!res || !res.ok) throw new Error((res && res.message) || 'שגיאה');
      if (Q.length) return; // something changed meanwhile; the next load will bring it
      offline = false;
      D = res;
      try { ls(LS.data, JSON.stringify(D)); } catch (e) {}
      render();
      syncState();
    }).catch(function () { offline = true; syncState(); if (!D) document.getElementById('view').innerHTML = '<p class="loading">אין חיבור לגיליון. מנסה שוב…</p>'; setTimeout(function () { load(true); }, 15000); });
  }
  // every change goes to the queue first, then to the sheet one by one
  function send(job) {
    job.t = Date.now();
    Q.push(job);
    ls(LS.queue, JSON.stringify(Q));
    try { ls(LS.data, JSON.stringify(D)); } catch (e) {}
    syncState();
    flush();
  }
  function flush() {
    if (sending || !Q.length || !KEY) return;
    sending = true; syncState();
    var job = Q[0];
    call(JSON.parse(JSON.stringify(job))).then(function (res) {
      sending = false; offline = false;
      if (res && res.error === 'busy') { setTimeout(flush, 3000); return; }
      Q.shift(); ls(LS.queue, JSON.stringify(Q));
      if (!res || !res.ok) toast('לא נשמר: ' + ((res && res.message) || 'שגיאה בגיליון'));
      if (Q.length) flush(); else { syncState(); clearTimeout(reloadT); reloadT = setTimeout(function () { load(true); }, 1200); }
    }).catch(function () {
      sending = false; offline = true; syncState();
      setTimeout(flush, 10000);
    });
  }
  function syncState(force) {
    var el = document.getElementById('sync');
    if (!el) return;
    var cls = force === 'busy' || sending ? 'busy' : offline ? 'off' : '';
    el.className = 'sync ' + cls;
    el.querySelector('span').textContent = offline ? (Q.length ? 'אין קליטה · ' + Q.length + ' ממתינים' : 'אין קליטה') :
      Q.length || sending ? 'שומר…' : force === 'busy' ? 'מרענן…' : DEMO ? 'לא נשמר' : 'מעודכן';
  }

  // ---------- derived numbers ----------
  function set(k) { return (D.settings && D.settings[k]) || ''; }
  function pct(k, def) { var v = parseFloat(String(set(k)).replace(/[^\d.]/g, '')); return isNaN(v) ? def : v; }
  function priceOf(name) { var m = menuBy(name); return m ? m.price : 0; }
  function menuBy(name) { for (var i = 0; i < D.menu.length; i++) if (D.menu[i].name === name) return D.menu[i]; return null; }
  function weekBreads() {
    var sp = set('ספיישל השבוע');
    return D.menu.filter(function (m) { return m.type === 'ספיישל' ? m.name === sp : m.inMenu; });
  }
  function ordered() {
    var o = {};
    D.orders.forEach(function (x) { Object.keys(x.items).forEach(function (b) { o[b] = (o[b] || 0) + x.items[b]; }); });
    return o;
  }
  function orderTotal(items) { var t = 0; Object.keys(items).forEach(function (b) { t += items[b] * priceOf(b); }); return t; }
  function units(items) { var u = 0; Object.keys(items || {}).forEach(function (b) { u += items[b]; }); return u; }
  function keyOf(o) { return o.key || (phone9(o.phone) || ('שם:' + norm(o.name))); }
  function custBy(key) { for (var i = 0; i < D.customers.length; i++) if (D.customers[i].key === key) return D.customers[i]; return null; }
  function custName(key, fallback) { var c = custBy(key); return (c && c['שם']) || fallback || String(key).replace(/^שם:/, ''); }
  function paidBy(key, bakeOnly) {
    var s = 0;
    D.payments.forEach(function (p) { if (p.key === key && (!bakeOnly || p.bake === D.bake)) s += p.amount; });
    return s;
  }
  function weekTotal(key) { var s = 0; D.orders.forEach(function (o) { if (keyOf(o) === key) s += o.total; }); return s; }
  // positive = owes, negative = credit
  function balance(key) { return r2((D.charged[key] || 0) + weekTotal(key) - paidBy(key)); }
  function pageStatus() {
    var mode = set('מצב') || 'אוטומטי', op = pdate(set('פתיחה')), cl = pdate(set('סגירה')), now = new Date();
    var open = mode === 'פתוח' ? true : mode === 'סגור' ? false : !!op && now >= op && (!cl || now < cl);
    var o = ordered(), wb = weekBreads();
    var soldOut = wb.length > 0 && wb.every(function (b) { return b.stock - (o[b.name] || 0) <= 0; });
    var cls = open && !soldOut ? 'open' : (!open && op && now < op && mode === 'אוטומטי') ? 'wait' : '';
    var title = open && soldOut ? 'הכול נמכר' : open ? 'הדף פתוח להזמנות' : (op && now < op && mode !== 'סגור') ? 'הדף ייפתח ' + when(op) : 'הדף סגור';
    var sub2 = mode === 'אוטומטי' ? (open && cl ? 'נסגר לבד ' + when(cl) : 'לפי שעות הפתיחה והסגירה') : 'מצב ידני: ' + mode + ' (לא לפי השעות)';
    return {open: open, soldOut: soldOut, cls: cls, title: title, sub: sub2, mode: mode};
  }
  function money(orders) {
    var vat = pct('מע״מ %', 18), fb = pct('עמלת ביט %', 0.8), fp = pct('עמלת פייבוקס %', 0);
    var rev = 0, ingr = 0, fees = 0;
    orders.forEach(function (o) {
      rev += o.total;
      Object.keys(o.items).forEach(function (b) { var m = menuBy(b); ingr += o.items[b] * (m ? m.cost : 0); });
    });
    // fees: by how they actually paid this week, and by what they chose for the rest
    var paidByMethod = {};
    D.payments.forEach(function (p) { if (p.bake === D.bake) paidByMethod[p.method] = (paidByMethod[p.method] || 0) + p.amount; });
    var paidSum = 0; Object.keys(paidByMethod).forEach(function (k) { paidSum += paidByMethod[k]; });
    fees += (paidByMethod['ביט'] || 0) * fb / 100 + (paidByMethod['פייבוקס'] || 0) * fp / 100;
    var unpaid = Math.max(0, rev - paidSum), plannedBit = 0, plannedPb = 0, plannedAll = 0;
    orders.forEach(function (o) { plannedAll += o.total; if (o.pay === 'ביט') plannedBit += o.total; if (o.pay === 'פייבוקס') plannedPb += o.total; });
    if (plannedAll) fees += unpaid * ((plannedBit / plannedAll) * fb + (plannedPb / plannedAll) * fp) / 100;
    var v = rev * vat / (100 + vat);
    return {rev: rev, vat: v, fees: fees, ingr: ingr, net: rev - v - fees - ingr, vatPct: vat};
  }

  // ---------- render ----------
  function render() {
    if (!D || !document.getElementById('view')) return;
    document.getElementById('bk').textContent = 'אפייה ' + dayLabel(D.bake);
    Array.prototype.forEach.call(document.querySelectorAll('#nav [data-t]'), function (b) { b.setAttribute('aria-current', b.getAttribute('data-t') === TAB ? 'page' : 'false'); });
    document.getElementById('fab').classList.toggle('hide', TAB === 'stats');
    var v = document.getElementById('view');
    var keep = document.activeElement && document.activeElement.id === 'q' ? {v: document.activeElement.value, s: document.activeElement.selectionStart} : null;
    v.innerHTML = ({week: vWeek, pay: vPay, bake: vBake, people: vPeople, stats: vStats})[TAB]();
    if (keep) { var q = document.getElementById('q'); if (q) { q.focus(); try { q.setSelectionRange(keep.s, keep.s); } catch (e) {} } }
    if (S) renderSheet();
    syncState();
  }

  // ===== השבוע =====
  function vWeek() {
    var st = pageStatus(), o = ordered(), wb = weekBreads();
    var tStock = 0, tOrd = 0;
    var breads = wb.map(function (b) {
      var n = o[b.name] || 0, left = b.stock - n; tStock += b.stock; tOrd += n;
      return '<div class="br"><div class="n">' + esc(b.name) + (b.type === 'ספיישל' ? ' <span class="tag a">ספיישל</span>' : '') + '<small>' + nis(b.price) + '</small></div>' +
        '<div class="c">' + n + '</div><div class="c ' + (left <= 0 ? 'z' : '') + '">' + left + '</div>' +
        '<div class="stp"><button data-a="stock" data-n="' + esc(b.name) + '" data-d="1" aria-label="עוד אחד">+</button><output>' + b.stock + '</output>' +
        '<button data-a="stock" data-n="' + esc(b.name) + '" data-d="-1" aria-label="אחד פחות"' + (b.stock <= 0 ? ' disabled' : '') + '>−</button></div></div>';
    }).join('');
    // orders of breads that are not on this week's menu (e.g. an old column)
    var extra = Object.keys(o).filter(function (k) { return !wb.some(function (b) { return b.name === k; }); });
    var extraRow = extra.length ? '<p class="note">הוזמנו גם: ' + esc(extra.map(function (k) { return o[k] + ' ' + k; }).join(', ')) + '</p>' : '';
    var status = '<div class="card"><div class="status ' + st.cls + '"><span class="dot"></span><div class="what"><b>' + esc(st.title) + '</b><span>' + esc(st.sub) + '</span></div>' +
      '<div class="btns">' + (st.mode !== 'פתוח' ? '<button class="b s" data-a="mode" data-v="פתוח">פתח עכשיו</button>' : '') +
      (st.mode !== 'סגור' ? '<button class="b s" data-a="mode" data-v="סגור">סגור עכשיו</button>' : '') +
      (st.mode !== 'אוטומטי' ? '<button class="b s" data-a="mode" data-v="אוטומטי">חזרה לשעות</button>' : '') +
      '<button class="b s" data-a="nextWeek">קדם שבוע</button></div></div></div>';
    var stockCard = '<div class="card"><div class="ch"><h2>לחמים</h2><span class="mut sm">' + tOrd + ' מתוך ' + tStock + ' הוזמנו</span></div>' +
      '<div class="br h"><div>לחם</div><div class="c" style="font-size:12.5px">הוזמנו</div><div class="c" style="font-size:12.5px">נשארו</div><div style="text-align:center">כמה אופה</div></div>' +
      breads + '<div class="br tot"><div>סה״כ</div><div class="c">' + tOrd + '</div><div class="c">' + (tStock - tOrd) + '</div><div style="text-align:center" class="num">' + tStock + '</div></div>' + extraRow + '</div>';
    return '<div class="grid two"><div class="col">' + status + stockCard + reserveCard() + moneyCard() + '</div><div class="col">' + ordersCard() + '</div></div>';
  }

  function reserveCard() {
    var regs = D.customers.filter(function (c) { return c['שמירה קבועה'] === 'שומר תמיד' || c['שמירה קבועה'] === 'שואל קודם'; });
    var has = {}; D.orders.forEach(function (o) { has[keyOf(o)] = 1; });
    var pendingAuto = regs.filter(function (c) { return c['שמירה קבועה'] === 'שומר תמיד' && !has[c.key] && Object.keys(standing(c)).length; });
    var rows = regs.sort(function (a, b) { return (has[a.key] ? 1 : 0) - (has[b.key] ? 1 : 0) || String(a['שם']).localeCompare(b['שם'], 'he'); }).map(function (c) {
      var it = standing(c), ask = c['שמירה קבועה'] === 'שואל קודם', done = has[c.key];
      return '<div class="row"><div class="grow"><b>' + esc(c['שם']) + ' ' + (ask ? '<span class="tag w">שואל קודם</span>' : '<span class="tag">שומר תמיד</span>') + '</b><small>' + esc(itemsText(it) || 'לא נבחר לחם קבוע') + '</small></div>' +
        (done ? '<span class="tag g">✓ שמור</span>' :
          (ask && waLink(c['טלפון']) ? '<a class="b s" href="' + waLink(c['טלפון']) + '" target="_blank" rel="noopener" aria-label="וואטסאפ">' + I.wa + '</a>' : '') +
          '<button class="b s p" data-a="reserve" data-k="' + esc(c.key) + '"' + (Object.keys(it).length ? '' : ' disabled') + '>שמור</button>') + '</div>';
    }).join('');
    return '<div class="card"><div class="ch"><h2>שמירות לקבועים</h2>' + (pendingAuto.length > 1 ? '<button class="b s" data-a="reserveAll">שמור לכולם (' + pendingAuto.length + ')</button>' : '') + '</div>' +
      (rows || '<p class="empty">עוד אין קבועים לשמירה. בכרטיס לקוח מסמנים "שומר תמיד" או "שואל קודם" ובוחרים לחם קבוע.</p>') + '</div>';
  }
  function standing(c) {
    var it = parseItems(c['לחם קבוע']);
    if (!Object.keys(it).length && c.last) it = c.last.items || {};
    var wb = weekBreads(), out = {};
    Object.keys(it).forEach(function (k) { var m = matchBread(k, wb); if (m) out[m] = (out[m] || 0) + it[k]; });
    return out;
  }
  function matchBread(name, list) {
    list = list || D.menu;
    var n = norm(name);
    for (var i = 0; i < list.length; i++) if (norm(list[i].name) === n) return list[i].name;
    for (i = 0; i < list.length; i++) if (n && (norm(list[i].name).indexOf(n) >= 0 || n.indexOf(norm(list[i].name)) >= 0)) return list[i].name;
    if (n === 'חצי חצי') return matchBread('צימוקים', list);
    return '';
  }

  function moneyCard() {
    var m = money(D.orders);
    return '<div class="card"><div class="ch"><h2>כסף ליום האפייה</h2><span class="mut sm">' + D.orders.length + ' הזמנות</span></div>' +
      '<div class="ledger"><div><span>נכנס (כולל מע״מ)</span><b class="num">' + nis(m.rev) + '</b></div>' +
      '<div class="mut"><span>מע״מ ' + m.vatPct + '%</span><span class="num">−' + nis(m.vat) + '</span></div>' +
      '<div class="mut"><span>עמלות ביט ופייבוקס</span><span class="num">−' + nis(m.fees) + '</span></div>' +
      '<div class="mut"><span>חומרי גלם ושקיות</span><span class="num">−' + nis(m.ingr) + '</span></div>' +
      '<div class="t"><span>נשאר לך</span><span class="num">' + nis(m.net) + '</span></div></div>' +
      '<p class="note">לפני מס הכנסה וביטוח לאומי, שנקבעים בסוף השנה לפי כל הרווח. מזומן נספר כמו כל הכנסה.</p></div>';
  }

  function ordersCard() {
    var list = D.orders.slice().sort(function (a, b) { return a.time < b.time ? 1 : -1; });
    var rows = list.map(function (o) {
      return '<button class="row tap" data-a="editOrder" data-id="' + esc(o.id) + '"><div class="grow"><b>' + esc(custName(keyOf(o), o.name)) +
        (o.src === 'אתר' ? '' : ' <span class="tag">' + esc(o.src || 'ידני') + '</span>') + '</b><small>' + esc(itemsText(o.items)) + (o.delivery ? ' · ' + esc(o.delivery) : '') + '</small></div>' +
        '<div style="text-align:left"><div class="amt">' + nis(o.total) + '</div><div class="sm mut">' + esc(String(o.time).slice(11, 16) || '') + '</div></div></button>';
    }).join('');
    return '<div class="card"><div class="ch"><h2>מי הזמין</h2><button class="b s p" data-a="newOrder">' + I.plus + ' הזמנה</button></div>' +
      (rows || '<p class="empty">עוד אין הזמנות לאפייה הזאת.</p>') + '</div>';
  }

  // ===== תשלומים =====
  function payRows() {
    var by = {};
    D.orders.forEach(function (o) {
      var k = keyOf(o);
      var r = by[k] || (by[k] = {key: k, name: custName(k, o.name), orders: [], total: 0, pay: o.pay, phone: o.phone});
      r.orders.push(o); r.total += o.total;
    });
    // earlier weeks: whoever still owes, even with no order now
    Object.keys(D.charged).forEach(function (k) {
      if (by[k] || balance(k) <= 0.004) return;
      var c = custBy(k);
      by[k] = {key: k, name: custName(k), orders: [], total: 0, pay: c && c['תשלום מועדף'], phone: c && c['טלפון'], old: true};
    });
    return Object.keys(by).map(function (k) { var r = by[k]; r.bal = balance(k); r.prev = r2(r.bal - r.total + paidBy(k, true)); return r; });
  }
  function vPay() {
    var rows = payRows(), f = sub.pay || 'open';
    var wkPaid = 0; D.payments.forEach(function (p) { if (p.bake === D.bake) wkPaid += p.amount; });
    var due = 0, openN = 0; rows.forEach(function (r) { if (r.bal > 0.004) { due += r.bal; openN++; } });
    var byM = {}; D.payments.forEach(function (p) { if (p.bake === D.bake) byM[p.method] = (byM[p.method] || 0) + p.amount; });
    var mtxt = Object.keys(byM).map(function (k) { return k + ' ' + nis(byM[k]); }).join(' · ');
    var shown = rows.filter(function (r) { return f === 'all' || (f === 'open' ? r.bal > 0.004 : r.bal <= 0.004); })
      .sort(function (a, b) { return (a.old ? 1 : 0) - (b.old ? 1 : 0) || a.name.localeCompare(b.name, 'he'); });
    var html = '<div class="bar"><h1>תשלומים</h1><div class="seg" style="flex:0 1 auto">' +
      [['open', 'לא שילמו (' + openN + ')'], ['paid', 'שילמו'], ['all', 'כולם']].map(function (x) { return '<button data-a="sub" data-s="pay" data-v="' + x[0] + '" aria-pressed="' + (f === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div></div>' +
      '<div class="card" style="margin-bottom:16px"><div class="kpis k4"><div><span>נכנס השבוע</span><b>' + nis(wkPaid) + '</b><small>' + esc(mtxt || 'עוד לא נרשם תשלום') + '</small></div>' +
      '<div><span>עוד חייבים</span><b>' + nis(due) + '</b><small>' + openN + ' לקוחות</small></div>' +
      '<div><span>הזמנות השבוע</span><b>' + nis(money(D.orders).rev) + '</b><small>' + D.orders.length + ' הזמנות</small></div>' +
      '<div><span>זכות אצל לקוחות</span><b>' + nis(-rows.reduce(function (s, r) { return s + Math.min(0, r.bal); }, 0)) + '</b><small>שילמו מראש או ביותר</small></div></div></div>' +
      '<div class="card">' + (shown.map(payRow).join('') || '<p class="empty">' + (f === 'open' ? 'כולם שילמו 🎉' : 'אין כאן אף אחד') + '</p>') + '</div>' +
      '<p class="hint" style="margin-top:12px">החובות נספרים מאפיית ' + esc(dm(set('מעקב תשלומים מתאריך') || D.bake)) + '. לחיצה על אמצעי תשלום רושמת שהלקוח שילם את כל מה שהוא חייב. "סכום אחר" לתשלום חלקי או עודף.</p>';
    return html;
  }
  function payRow(r) {
    var pays = D.payments.filter(function (p) { return p.key === r.key && p.bake === D.bake; });
    var done = r.bal <= 0.004;
    var pref = ['מזומן', 'ביט', 'פייבוקס'];
    if (r.pay && pref.indexOf(r.pay) > 0) pref = [r.pay].concat(pref.filter(function (x) { return x !== r.pay; }));
    var info = r.old ? 'חוב משבועות קודמים' : itemsText(r.orders.reduce(function (a, o) { Object.keys(o.items).forEach(function (b) { a[b] = (a[b] || 0) + o.items[b]; }); return a; }, {}));
    var extra = [];
    if (r.prev > 0.004 && !r.old) extra.push('<span class="tag r">חוב קודם ' + nis(r.prev) + '</span>');
    if (r.prev < -0.004) extra.push('<span class="tag g">זכות ' + nis(-r.prev) + '</span>');
    return '<div class="pr ' + (done ? 'done' : '') + '"><div class="top2"><div class="grow"><b>' + esc(r.name) + '</b><span class="oi">' + esc(info) + '</span></div>' +
      '<div style="text-align:left"><div class="amt">' + (done ? (r.bal < -0.004 ? '<span class="tag g">זכות ' + nis(-r.bal) + '</span>' : '<span class="tag g">✓ שולם</span>') : nis(r.bal)) + '</div>' +
      (!r.old && r.bal !== r.total && !done ? '<div class="sm mut">השבוע ' + nis(r.total) + '</div>' : '') + '</div></div>' +
      (extra.length ? '<div class="paid">' + extra.join('') + '</div>' : '') +
      (pays.length ? '<div class="paid">' + pays.map(function (p) { return '<span class="tag g">' + esc(p.method) + ' ' + nis(p.amount) + '</span><button class="x" data-a="unpay" data-p="' + esc(p.pid) + '">ביטול</button>'; }).join(' ') + '</div>' : '') +
      (done ? '' : '<div class="paybtns">' + pref.map(function (m) { return '<button class="b' + (m === r.pay ? ' on' : '') + '" data-a="payNow" data-k="' + esc(r.key) + '" data-m="' + m + '">' + m + '</button>'; }).join('') +
        '<button class="b" data-a="payOther" data-k="' + esc(r.key) + '">סכום אחר</button></div>') + '</div>';
  }

  // ===== יום אפייה =====
  function vBake() {
    var f = sub.bake;
    var head = '<div class="bar"><h1>' + esc(dayLabel(D.bake)) + '</h1><div class="seg" style="flex:0 1 auto">' +
      [['bake', 'אפייה'], ['pack', 'אריזה']].map(function (x) { return '<button data-a="sub" data-s="bake" data-v="' + x[0] + '" aria-pressed="' + (f === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div></div>';
    return head + (f === 'pack' ? vPack() : vOven());
  }
  function vOven() {
    var o = ordered(), wb = weekBreads(), sliced = {};
    D.orders.forEach(function (x) { if (x.slice === 'לפרוס') Object.keys(x.items).forEach(function (b) { sliced[b] = (sliced[b] || 0) + x.items[b]; }); });
    var names = wb.map(function (b) { return b.name; });
    Object.keys(o).forEach(function (k) { if (names.indexOf(k) < 0) names.push(k); });
    var tOrd = 0, tStock = 0;
    var rows = names.map(function (n) {
      var m = menuBy(n), q = o[n] || 0, stock = m ? m.stock : 0; tOrd += q; tStock += Math.max(stock, q);
      var left = stock - q;
      return '<div class="bake"><b>' + esc(n) + '</b><div class="big" rowspan="2">' + q + '</div><small>' +
        (left > 0 ? 'עוד ' + left + ' לא נמכרו (מלאי ' + stock + ')' : left < 0 ? 'הוזמנו ' + (-left) + ' מעל המלאי' : 'כל המלאי נמכר') +
        (sliced[n] ? ' · ' + sliced[n] + ' לפרוס' : '') + '</small></div>';
    }).join('');
    return '<div class="grid two"><div class="col"><div class="card"><div class="ch"><h2>כמה לאפות</h2><span class="mut sm">לפי ההזמנות</span></div>' + rows +
      '<div class="bake" style="background:#fbf3e6"><b>סה״כ הוזמנו</b><div class="big">' + tOrd + '</div><small>' + Math.ceil(tOrd / 6) + ' סטים של 6 · עם כל המלאי ' + tStock + ' (' + Math.ceil(tStock / 6) + ' סטים)</small></div></div></div>' +
      '<div class="col"><div class="card"><div class="ch"><h2>לפי איסוף וחלוקה</h2></div>' + groupsSummary() + '</div></div></div>';
  }
  function groupsSummary() {
    var g = {};
    D.orders.forEach(function (o) { var k = o.delivery || 'לא צוין'; var x = g[k] || (g[k] = {n: 0, u: 0}); x.n++; x.u += units(o.items); });
    var ks = Object.keys(g);
    return ks.length ? ks.map(function (k) { return '<div class="row"><div class="grow"><b>' + esc(k) + '</b></div><span class="num">' + g[k].n + ' הזמנות · ' + g[k].u + ' לחמים</span></div>'; }).join('') : '<p class="empty">אין הזמנות.</p>';
  }
  function vPack() {
    var groups = {};
    D.orders.forEach(function (o) { (groups[o.delivery || 'לא צוין'] = groups[o.delivery || 'לא צוין'] || []).push(o); });
    var order = (D.delivery || []).concat(Object.keys(groups).filter(function (k) { return (D.delivery || []).indexOf(k) < 0; }));
    var html = order.filter(function (k) { return groups[k]; }).map(function (k) {
      var list = groups[k].sort(function (a, b) { return custName(keyOf(a), a.name).localeCompare(custName(keyOf(b), b.name), 'he'); });
      var u = list.reduce(function (s, o) { return s + units(o.items); }, 0);
      return '<div class="grp"><span>' + esc(k) + '</span><span>' + list.length + ' שקיות · ' + u + ' לחמים</span></div>' + list.map(function (o) {
        var c = custBy(keyOf(o));
        var note = [o.notes, c && c['הערת מסירה']].filter(Boolean).join(' · ');
        return '<div class="pk"><div class="nm"><b>' + esc(custName(keyOf(o), o.name)) + '</b>' + (o.slice === 'לפרוס' ? '<span class="tag a">לפרוס</span>' : o.slice ? '<span class="tag">לא לפרוס</span>' : '') +
          (c && c['יישוב / כתובת'] ? '<span class="sm mut">' + esc(c['יישוב / כתובת']) + '</span>' : '') + '</div>' +
          '<div class="it">' + esc(itemsText(o.items)) + '</div>' + (note ? '<div class="nt">' + esc(note) + '</div>' : '') + '</div>';
      }).join('');
    }).join('');
    return '<div class="card"><div class="pklist">' + (html || '<p class="empty">אין הזמנות לאריזה.</p>') + '</div></div>';
  }

  // ===== לקוחות =====
  function vPeople() {
    var f = sub.people, q = norm(sub.q || '');
    var all = D.customers.filter(function (c) { return c['סטטוס'] !== 'אוחד או נמחק'; });
    var debt = function (c) { return balance(c.key); };
    var cnt = {all: all.length, 'קבוע': 0, 'חדש': 0, 'מזדמן': 0, 'רדום': 0, debt: 0};
    all.forEach(function (c) { cnt[c['סטטוס']] = (cnt[c['סטטוס']] || 0) + 1; if (debt(c) > 0.004) cnt.debt++; });
    var list = all.filter(function (c) {
      if (f === 'debt' ? debt(c) <= 0.004 : f !== 'all' && c['סטטוס'] !== f) return false;
      if (!q) return true;
      return norm(c['שם']).indexOf(q) >= 0 || norm(c['שמות נוספים']).indexOf(q) >= 0 || (digits(q).length >= 3 && digits(c['טלפון']).indexOf(digits(q)) >= 0);
    });
    if (f === 'debt') list.sort(function (a, b) { return debt(b) - debt(a); });
    else list.sort(function (a, b) { return String(a['שם']).localeCompare(String(b['שם']), 'he'); });
    var chips = [['all', 'כולם'], ['קבוע', 'קבועים'], ['חדש', 'חדשים'], ['מזדמן', 'מזדמנים'], ['רדום', 'רדומים'], ['debt', 'חייבים']].map(function (x) {
      return '<button class="chip" data-a="sub" data-s="people" data-v="' + x[0] + '" aria-pressed="' + (f === x[0]) + '">' + x[1] + ' ' + (cnt[x[0]] || 0) + '</button>';
    }).join('');
    var tagCls = {'קבוע': 'g', 'חדש': 'a', 'רדום': 'r'};
    var rows = list.slice(0, 300).map(function (c) {
      var b = debt(c);
      return '<button class="row tap" data-a="cust" data-k="' + esc(c.key) + '"><div class="grow"><b>' + esc(c['שם'] || c['טלפון']) + ' <span class="tag ' + (tagCls[c['סטטוס']] || '') + '">' + esc(c['סטטוס'] || '') + '</span></b>' +
        '<small>' + esc([c['מועדף 1'] && c['מועדף 1'].replace(/\s*\(.*\)/, ''), ago(c['ימים מאז']), c['יישוב / כתובת']].filter(Boolean).join(' · ')) + '</small></div>' +
        (b > 0.004 ? '<span class="tag r">חייב ' + nis(b) + '</span>' : b < -0.004 ? '<span class="tag g">זכות ' + nis(-b) + '</span>' : '') + '</button>';
    }).join('');
    return '<div class="bar"><h1>לקוחות</h1><input class="search" id="q" type="search" placeholder="חיפוש שם או טלפון" value="' + esc(sub.q || '') + '" autocomplete="off"></div>' +
      '<div class="chips" style="margin-bottom:12px">' + chips + '</div><div class="card" id="plist">' + (rows || '<p class="empty">לא נמצא.</p>') + '</div>';
  }

  // ===== נתונים =====
  function vStats() {
    var f = sub.stats;
    var head = '<div class="bar"><h1>נתונים</h1><div class="seg" style="flex:0 1 auto">' +
      [['weeks', 'שבועות'], ['months', 'חודשים'], ['people', 'לקוחות'], ['books', 'לרואה החשבון']].map(function (x) { return '<button data-a="sub" data-s="stats" data-v="' + x[0] + '" aria-pressed="' + (f === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div></div>';
    return head + ({weeks: sWeeks, months: sMonths, people: sPeople, books: sBooks})[f]();
  }
  // bake days: the saved history, with the current one from the live orders
  function bakeDays() {
    var days = (D.stats && D.stats.days || []).filter(function (d) { return d.day < D.bake; });
    var cur = {day: D.bake, total: 0, units: 0, orders: D.orders.length, items: {}, cur: true};
    D.orders.forEach(function (o) { cur.total += o.total; Object.keys(o.items).forEach(function (b) { cur.units += o.items[b]; cur.items[b] = (cur.items[b] || 0) + o.items[b]; }); });
    return days.concat([cur]);
  }
  function delta(a, b) {
    if (!b) return '';
    var p = Math.round((a - b) / b * 100);
    return '<small class="' + (p >= 0 ? 'up' : 'dn') + '">' + (p >= 0 ? '▲ ' : '▼ ') + Math.abs(p) + '% מ' + '</small>';
  }
  function sWeeks() {
    var days = bakeDays(), cur = days[days.length - 1], prev = days[days.length - 2], last4 = days.slice(-5, -1);
    var avg = function (k) { return last4.length ? last4.reduce(function (s, d) { return s + d[k]; }, 0) / last4.length : 0; };
    var cmp = function (k, fmt) {
      return '<b>' + fmt(cur[k]) + '</b><small>' + (prev ? 'בשבוע הקודם ' + fmt(prev[k]) : '') + (last4.length ? ' · ממוצע 4 אחרונות ' + fmt(Math.round(avg(k))) : '') + '</small>';
    };
    var n = function (x) { return String(Math.round(x)); };
    var kp = '<div class="card"><div class="ch"><h2>האפייה הזאת מול הקודמות</h2></div><div class="kpis k4">' +
      '<div><span>הכנסה</span>' + cmp('total', nis) + '</div><div><span>לחמים</span>' + cmp('units', n) + '</div>' +
      '<div><span>הזמנות</span>' + cmp('orders', n) + '</div><div><span>ממוצע להזמנה</span><b>' + nis(cur.orders ? cur.total / cur.orders : 0) + '</b><small>' + (prev && prev.orders ? 'בשבוע הקודם ' + nis(prev.total / prev.orders) : '') + '</small></div></div></div>';
    var recent = days.slice(-16);
    var chart = '<div class="card"><div class="ch"><h2>הכנסה לפי יום אפייה</h2><span class="mut sm">16 האחרונים</span></div>' +
      bars(recent.map(function (d) { return {label: dm(d.day), value: d.total, cur: d.cur, tip: dayLabel(d.day) + ': ' + nis(d.total) + ' · ' + Math.round(d.units) + ' לחמים · ' + d.orders + ' הזמנות'}; })) + '</div>';
    // bread mix: the last 4 bake days against the 4 before them
    var a = days.slice(-4), b = days.slice(-8, -4), ma = {}, mb = {}, ta = 0, tb = 0;
    a.forEach(function (d) { Object.keys(d.items).forEach(function (k) { var n2 = matchBread(k) || k; ma[n2] = (ma[n2] || 0) + d.items[k]; ta += d.items[k]; }); });
    b.forEach(function (d) { Object.keys(d.items).forEach(function (k) { var n2 = matchBread(k) || k; mb[n2] = (mb[n2] || 0) + d.items[k]; tb += d.items[k]; }); });
    var names = Object.keys(ma).sort(function (x, y) { return ma[y] - ma[x]; });
    var max = Math.max.apply(null, names.map(function (k) { return ma[k]; }).concat([1]));
    var mix = '<div class="card"><div class="ch"><h2>מה הכי נמכר</h2><span class="mut sm">4 האפיות האחרונות, מול 4 שלפניהן</span></div>' +
      names.map(function (k) {
        var d2 = Math.round(ma[k]) - Math.round(mb[k] || 0);
        return '<div class="hb"><span>' + esc(k) + '</span><span class="tr"><i style="width:' + (ma[k] / max * 100) + '%"></i></span><b class="num">' + Math.round(ma[k]) + '</b><span class="d" dir="ltr" style="color:' + (d2 > 0 ? 'var(--leaf)' : d2 < 0 ? 'var(--bad)' : 'var(--mut)') + '">' + (d2 > 0 ? '+' : '') + d2 + '</span></div>';
      }).join('') + '<p class="note">' + Math.round(ta) + ' לחמים, לעומת ' + Math.round(tb) + ' ב־4 שלפני. המספר הצבעוני הוא השינוי.</p></div>';
    return '<div class="grid">' + kp + '<div class="grid two"><div class="col">' + chart + sellout() + '</div><div class="col">' + mix + draftsCard() + '</div></div></div>';
  }
  function sellout() {
    var op = pdate(set('פתיחה')), wb = weekBreads(), left = {}, out = [];
    wb.forEach(function (b) { left[b.name] = b.stock; });
    D.orders.filter(function (o) { return o.src === 'אתר'; }).length;
    var manual = D.orders.filter(function (o) { return o.src !== 'אתר'; }), site = D.orders.filter(function (o) { return o.src === 'אתר'; }).sort(function (a, b) { return a.time < b.time ? -1 : 1; });
    manual.forEach(function (o) { Object.keys(o.items).forEach(function (b) { if (left[b] !== undefined) left[b] -= o.items[b]; }); });
    var mu = manual.reduce(function (s, o) { return s + units(o.items); }, 0);
    site.forEach(function (o) {
      Object.keys(o.items).forEach(function (b) {
        if (left[b] === undefined) return;
        var was = left[b]; left[b] -= o.items[b];
        if (was > 0 && left[b] <= 0) out.push({b: b, t: pdate(o.time)});
      });
    });
    var mins = function (t) { if (!op || !t) return ''; var m = Math.round((t - op) / 60000); return m < 0 ? '' : m < 60 ? m + ' דקות' : Math.floor(m / 60) + ' ש׳ ' + (m % 60) + ' ד׳'; };
    var rows = out.map(function (x) { return '<div class="row"><div class="grow"><b>' + esc(x.b) + '</b></div><span class="num">' + (mins(x.t) ? 'אזל אחרי ' + mins(x.t) : esc(ymdhm(x.t).slice(11))) + '</span></div>'; }).join('');
    return '<div class="card"><div class="ch"><h2>מהירות המכירה השבוע</h2></div>' +
      '<p class="note" style="border-top:0;padding-top:0">' + mu + ' לחמים נשמרו ידנית לפני הפתיחה, ' + site.length + ' הזמנות הגיעו מהדף.</p>' +
      (rows || '<p class="empty">עוד שום לחם לא אזל.</p>') + '</div>';
  }
  function draftsCard() {
    var has = {}; D.orders.forEach(function (o) { has[phone9(o.phone)] = 1; });
    var list = (D.drafts || []).filter(function (d) { return !phone9(d.phone) || !has[phone9(d.phone)]; });
    var rows = list.map(function (d) {
      return '<div class="row"><div class="grow"><b>' + esc(d.name || 'בלי שם') + '</b><small>' + esc(d.cart) + ' · ' + esc(d.why) + '</small></div>' +
        (telLink(d.phone) ? '<a class="b s" href="' + telLink(d.phone) + '" aria-label="חיוג">' + I.phone + '</a>' : '') + '</div>';
    }).join('');
    return '<div class="card"><div class="ch"><h2>התחילו להזמין ולא סיימו</h2><span class="mut sm">השבוע</span></div>' + (rows || '<p class="empty">אין כאלה השבוע.</p>') + '</div>';
  }
  function bars(data) {
    if (!data.length) return '<p class="empty">אין עדיין נתונים.</p>';
    var W = 640, H = 200, padB = 22, padT = 8, max = Math.max.apply(null, data.map(function (d) { return d.value; }).concat([1]));
    var step = Math.pow(10, Math.floor(Math.log10(max))), nice = Math.ceil(max / step) * step;
    if (nice / step <= 2) step /= 2;
    var gw = (W - 44) / data.length, bw = Math.min(36, gw * 0.62);
    var y = function (v) { return padT + (H - padB - padT) * (1 - v / nice); };
    var grid = '';
    for (var g = 0; g <= nice + 0.001; g += step) grid += '<line x1="0" x2="' + (W - 44) + '" y1="' + y(g) + '" y2="' + y(g) + '"/><text x="' + (W - 4) + '" y="' + (y(g) + 4) + '" text-anchor="end">' + (g >= 1000 ? (g / 1000) + 'K' : g) + '</text>';
    var n = data.length;
    var marks = data.map(function (d, i) {
      i = n - 1 - i; // right to left: the oldest on the right, the newest on the left
      var x = i * gw + (gw - bw) / 2, top = y(d.value), h = Math.max(0, H - padB - top);
      var r = Math.min(4, h);
      var path = 'M' + x + ',' + (H - padB) + 'V' + (top + r) + 'q0,-' + r + ' ' + r + ',-' + r + 'H' + (x + bw - r) + 'q' + r + ',0 ' + r + ',' + r + 'V' + (H - padB) + 'z';
      var lab = n <= 16 || i % 2 === 0 ? '<text x="' + (x + bw / 2) + '" y="' + (H - 6) + '" text-anchor="middle">' + esc(d.label) + '</text>' : '';
      return '<g><rect class="hit" x="' + (i * gw) + '" y="0" width="' + gw + '" height="' + (H - padB) + '" data-tip="' + esc(d.tip) + '"/><path class="m' + (d.cur ? ' cur' : '') + '" d="' + path + '" style="fill:' + (d.cur ? '#d9a47b' : 'var(--acc)') + '"/>' + lab + '</g>';
    }).join('');
    return '<div class="chart"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="גרף עמודות"><g class="grid">' + grid + '</g>' + marks + '</svg></div>';
  }
  function sMonths() {
    var days = bakeDays(), M = {};
    days.forEach(function (d) { var k = d.day.slice(0, 7); var m = M[k] || (M[k] = {k: k, total: 0, units: 0, days: 0, orders: 0}); m.total += d.total; m.units += d.units; m.days++; m.orders += d.orders; });
    var keys = Object.keys(M).sort().slice(-12);
    var lab = function (k) { return MONTHS[+k.slice(5) - 1] + ' ' + k.slice(2, 4); };
    var curK = ymd(new Date()).slice(0, 7);
    var chart = '<div class="card"><div class="ch"><h2>הכנסה לפי חודש</h2><span class="mut sm">12 חודשים</span></div>' +
      bars(keys.map(function (k) { return {label: MONTHS[+k.slice(5) - 1].slice(0, 3), value: Math.round(M[k].total), cur: k === curK, tip: lab(k) + ': ' + nis(M[k].total) + ' · ' + M[k].days + ' ימי אפייה'}; })) +
      (M[curK] ? '<p class="note">החודש הנוכחי (בהיר) עוד לא נגמר.</p>' : '') + '</div>';
    var rows = keys.slice().reverse().map(function (k, i, arr) {
      var m = M[k], p = M[arr[i + 1]];
      var ch = p ? Math.round((m.total - p.total) / p.total * 100) : null;
      return '<tr><td>' + lab(k) + '</td><td>' + nis(m.total) + '</td><td>' + (ch === null ? '' : '<span dir="ltr" style="color:' + (ch >= 0 ? 'var(--leaf)' : 'var(--bad)') + '">' + (ch > 0 ? '+' : '') + ch + '%</span>') + '</td><td>' + m.days + '</td><td>' + nis(m.days ? m.total / m.days : 0) + '</td><td>' + Math.round(m.units) + '</td></tr>';
    }).join('');
    var table = '<div class="card"><div class="ch"><h2>חודש מול חודש</h2></div><div class="scroll"><table class="tbl"><tr><th>חודש</th><th>הכנסה</th><th>מול הקודם</th><th>ימי אפייה</th><th>ליום אפייה</th><th>לחמים</th></tr>' + rows + '</table></div></div>';
    return '<div class="grid">' + chart + table + '</div>';
  }
  function sPeople() {
    var cs = D.customers.filter(function (c) { return c['סטטוס'] && c['סטטוס'] !== 'אוחד או נמחק'; });
    var cnt = {}; cs.forEach(function (c) { cnt[c['סטטוס']] = (cnt[c['סטטוס']] || 0) + 1; });
    var monthAgo = ymd(new Date(Date.now() - 30 * 864e5));
    var newM = cs.filter(function (c) { return c['לקוח מאז'] >= monthAgo; }).length;
    var kp = '<div class="card"><div class="kpis k4"><div><span>קבועים</span><b>' + (cnt['קבוע'] || 0) + '</b><small>5 הזמנות ויותר</small></div><div><span>חדשים ב־30 יום</span><b>' + newM + '</b></div>' +
      '<div><span>מזדמנים</span><b>' + (cnt['מזדמן'] || 0) + '</b></div><div><span>רדומים</span><b>' + (cnt['רדום'] || 0) + '</b><small>לא הזמינו 6 שבועות</small></div></div></div>';
    var gone = cs.filter(function (c) { return c['סטטוס'] === 'רדום' && +c['הזמנות'] >= 5; })
      .sort(function (a, b) { return (+b['סה״כ ₪'] || 0) - (+a['סה״כ ₪'] || 0); }).slice(0, 25);
    var gl = gone.map(function (c) {
      return '<div class="row"><button class="grow" style="background:none;border:0;padding:0;text-align:start" data-a="cust" data-k="' + esc(c.key) + '"><b>' + esc(c['שם']) + '</b><small>' + esc(c['הזמנות'] + ' הזמנות · ' + nis(c['סה״כ ₪']) + ' · אחרונה לפני ' + c['ימים מאז'] + ' ימים') + '</small></button>' +
        (waLink(c['טלפון']) ? '<a class="b s" href="' + waLink(c['טלפון']) + '" target="_blank" rel="noopener" aria-label="וואטסאפ">' + I.wa + '</a>' : '') + '</div>';
    }).join('');
    var top = cs.slice().sort(function (a, b) { return (+b['סה״כ ₪'] || 0) - (+a['סה״כ ₪'] || 0); });
    var all = top.reduce(function (s, c) { return s + (+c['סה״כ ₪'] || 0); }, 0);
    var t10 = top.slice(0, 10), s10 = t10.reduce(function (s, c) { return s + (+c['סה״כ ₪'] || 0); }, 0);
    var tl = t10.map(function (c, i) { return '<div class="hb"><span>' + esc(c['שם']) + '</span><span class="tr"><i style="width:' + ((+c['סה״כ ₪'] || 0) / (+t10[0]['סה״כ ₪'] || 1) * 100) + '%"></i></span><b class="num">' + Math.round((+c['סה״כ ₪'] || 0) / all * 100) + '%</b><span class="d mut">' + esc(c['הזמנות']) + '</span></div>'; }).join('');
    return '<div class="grid">' + kp + '<div class="grid two"><div class="col"><div class="card"><div class="ch"><h2>קבועים שנעלמו</h2><span class="mut sm">5 הזמנות ויותר</span></div>' + (gl || '<p class="empty">אין כרגע 🎉</p>') + '</div></div>' +
      '<div class="col"><div class="card"><div class="ch"><h2>עשרת הגדולים</h2><span class="mut sm">' + Math.round(s10 / (all || 1) * 100) + '% מכל ההכנסה</span></div>' + tl + '<p class="note">האחוז הוא החלק מכל ההכנסה מאז 2023, והמספר האפור הוא כמה הזמנות.</p></div></div></div></div>';
  }
  function sBooks() {
    var vat = pct('מע״מ %', 18), fb = pct('עמלת ביט %', 0.8), fp = pct('עמלת פייבוקס %', 0);
    var M = {};
    D.payments.forEach(function (p) {
      var k = String(p.time).slice(0, 7); if (!/^\d{4}-\d\d$/.test(k)) return;
      var m = M[k] || (M[k] = {k: k, 'מזומן': 0, 'ביט': 0, 'פייבוקס': 0, 'העברה': 0, all: 0, n: 0});
      m[p.method] = (m[p.method] || 0) + p.amount; m.all += p.amount; m.n++;
    });
    var keys = Object.keys(M).sort().reverse();
    var lab = function (k) { return MONTHS[+k.slice(5) - 1] + ' ' + k.slice(0, 4); };
    var rows = keys.map(function (k) {
      var m = M[k], fee = m['ביט'] * fb / 100 + m['פייבוקס'] * fp / 100;
      return '<tr><td>' + lab(k) + '</td><td>' + nis(m['מזומן']) + '</td><td>' + nis(m['ביט']) + '</td><td>' + nis(m['פייבוקס']) + '</td>' + (m['העברה'] ? '<td>' + nis(m['העברה']) + '</td>' : '<td></td>') +
        '<td><b>' + nis(m.all) + '</b></td><td>' + nis(m.all * vat / (100 + vat), 1) + '</td><td>' + nis(fee, 1) + '</td><td><button class="link" data-a="csv" data-m="' + k + '">הורדה</button></td></tr>';
    }).join('');
    return '<div class="card"><div class="ch"><h2>תשלומים שנכנסו לפי חודש</h2></div><div class="scroll"><table class="tbl"><tr><th>חודש</th><th>מזומן</th><th>ביט</th><th>פייבוקס</th><th>העברה</th><th>סה״כ</th><th>מזה מע״מ</th><th>עמלות</th><th></th></tr>' +
      (rows || '<tr><td colspan="9" class="mut">עוד לא נרשמו תשלומים באפליקציה.</td></tr>') + '</table></div>' +
      '<p class="note">רק מה שסימנת באפליקציה כ"שילם". ההורדה היא קובץ שנפתח באקסל, עם כל תשלום בשורה, להשוואה מול הקבלות בפייפרלס.</p></div>';
  }

  // ---------- sheets (forms that slide up) ----------
  function openSheet(s) { S = s; renderSheet(); document.body.style.overflow = 'hidden'; }
  function closeSheet() { S = null; document.getElementById('sheet').innerHTML = ''; document.body.style.overflow = ''; }
  function renderSheet() {
    var el = document.getElementById('sheet');
    if (!S) { el.innerHTML = ''; return; }
    var scroll = el.querySelector('.sb') ? el.querySelector('.sb').scrollTop : 0;
    var f = document.activeElement, fid = f && f.id && el.contains(f) ? f.id : '', fs = fid && f.selectionStart;
    var body = ({order: shOrder, cust: shCust, settings: shSettings, amount: shAmount, gift: shGift})[S.type]();
    el.innerHTML = '<div class="scrim" data-a="scrim"><div class="sheet" role="dialog" aria-modal="true">' + body + '</div></div>';
    var sb = el.querySelector('.sb'); if (sb) sb.scrollTop = S.top ? 0 : scroll;
    S.top = false;
    if (fid) { var n = document.getElementById(fid); if (n) { n.focus(); try { if (fs != null) n.setSelectionRange(fs, fs); } catch (e) {} } }
  }
  function shHead(t, extra) { return '<div class="sh"><h2>' + t + '</h2>' + (extra || '') + '<button class="ib" data-a="close" aria-label="סגירה">' + I.x + '</button></div>'; }
  function opts(name, list, val) { return '<div class="opts">' + list.map(function (x) { return '<button class="b' + (x === val ? ' on' : '') + '" data-a="opt" data-f="' + name + '" data-v="' + esc(x) + '">' + esc(x) + '</button>'; }).join('') + '</div>'; }

  // --- order form ---
  function orderForm(o, c) {
    return {type: 'order', id: o ? o.id : '', isNew: !o, key: o ? keyOf(o) : c ? c.key : '', name: o ? custName(keyOf(o), o.name) : c ? c['שם'] : '', phone: o ? o.phone : c ? (c['טלפון'] || '') : '',
      items: o ? JSON.parse(JSON.stringify(o.items)) : {}, delivery: o ? o.delivery : (c && (c.last && c.last.delivery || c['איסוף או חלוקה'])) || '',
      slice: o ? o.slice : (c && (c.last && c.last.slice || c['פרוסה'])) || 'לפרוס', pay: o ? o.pay : (c && validPay(c['תשלום מועדף'])) || '',
      notes: o ? o.notes : '', total: o && Math.abs(o.total - orderTotal(o.items)) > 0.004 ? String(o.total) : '', q: '', picked: !!(o || c), sure: false};
  }
  function validPay(p) { return ['מזומן', 'ביט', 'פייבוקס', 'טרם החלטתי'].indexOf(p) >= 0 ? p : ''; }
  function shOrder() {
    var s = S, wb = weekBreads(), o = ordered();
    var mine = {}; if (!s.isNew) { var cur = D.orders.filter(function (x) { return x.id === s.id; })[0]; if (cur) mine = cur.items; }
    var names = wb.map(function (b) { return b.name; });
    Object.keys(s.items).forEach(function (k) { if (names.indexOf(k) < 0) names.push(k); });
    var over = [];
    var breads = names.map(function (n) {
      var m = menuBy(n), q = s.items[n] || 0, left = (m ? m.stock : 0) - (o[n] || 0) + (mine[n] || 0) - q;
      if (q && left < 0) over.push(n);
      return '<div><div class="grow"><b>' + esc(n) + '</b><small>' + (m ? nis(m.price) + ' · ' : '') + (left >= 0 ? 'נשארו ' + left : 'מעל המלאי ב־' + (-left)) + '</small></div>' +
        '<div class="stp big"><button data-a="qty" data-n="' + esc(n) + '" data-d="1" aria-label="עוד">+</button><output>' + q + '</output><button data-a="qty" data-n="' + esc(n) + '" data-d="-1"' + (q ? '' : ' disabled') + ' aria-label="פחות">−</button></div></div>';
    }).join('');
    var c = s.key ? custBy(s.key) : null;
    var who;
    if (s.picked) {
      who = '<div class="picked"><div class="grow"><b>' + esc(s.name || 'לקוח') + '</b><small>' + esc(c ? [c['סטטוס'], c['מועדף 1']].filter(Boolean).join(' · ') : 'לקוח חדש') + '</small></div><button class="link" data-a="unpick">החלפה</button></div>';
      if (c && c.last && s.isNew && !units(s.items)) {
        var li = {}; Object.keys(c.last.items).forEach(function (k) { var mb = matchBread(k, wb); if (mb) li[mb] = (li[mb] || 0) + c.last.items[k]; });
        var std = standing(c);
        if (Object.keys(std).length) who += '<button class="b" style="width:100%;margin-top:8px" data-a="fillLast">' + (c['לחם קבוע'] ? 'הלחם הקבוע: ' : 'כמו בפעם הקודמת: ') + esc(itemsText(std)) + '</button>';
      }
    } else {
      var qq = norm(s.q), sug = '';
      if (qq) {
        var found = D.customers.filter(function (x) { return x['סטטוס'] !== 'אוחד או נמחק' && (norm(x['שם']).indexOf(qq) >= 0 || norm(x['שמות נוספים']).indexOf(qq) >= 0 || (digits(qq).length >= 3 && digits(x['טלפון']).indexOf(digits(qq)) >= 0)); })
          .sort(function (a, b) { return (+b['הזמנות'] || 0) - (+a['הזמנות'] || 0); }).slice(0, 6);
        sug = '<div class="sug">' + found.map(function (x) { return '<button data-a="pick" data-k="' + esc(x.key) + '"><span>' + esc(x['שם']) + '</span><small class="mut">' + esc(x['טלפון'] || x['סטטוס'] || '') + '</small></button>'; }).join('') +
          '<button data-a="pickNew"><span>לקוח חדש: <b>' + esc(s.q) + '</b></span></button></div>';
      }
      who = '<input class="in" id="oq" placeholder="שם או טלפון" value="' + esc(s.q) + '" autocomplete="off">' + sug;
    }
    var auto = orderTotal(s.items);
    return shHead(s.isNew ? 'הזמנה חדשה' : 'עריכת הזמנה') + '<div class="sb">' +
      '<div class="f"><span class="lb">לקוח</span>' + who + '</div>' +
      (s.picked ? '<div class="f"><label for="ophone">טלפון</label><input class="in" id="ophone" data-f="phone" type="tel" inputmode="tel" value="' + esc(s.phone) + '" dir="ltr" style="text-align:right"></div>' : '') +
      '<div class="f"><span class="lb">לחמים</span><div class="bl">' + breads + '</div>' + (over.length ? '<p class="warnt">שים לב: יותר ממה שיש במלאי (' + esc(over.join(', ')) + '). אפשר לשמור בכל זאת.</p>' : '') + '</div>' +
      '<div class="f"><span class="lb">איסוף או חלוקה</span>' + opts('delivery', D.delivery || [], s.delivery) + '</div>' +
      '<div class="f"><span class="lb">פרוסה</span>' + opts('slice', ['לפרוס', 'לא לפרוס'], s.slice) + '</div>' +
      '<div class="f"><span class="lb">תשלום</span>' + opts('pay', ['מזומן', 'ביט', 'פייבוקס', 'טרם החלטתי'], s.pay) + '</div>' +
      '<div class="f"><label for="onotes">הערה</label><textarea class="in" id="onotes" data-f="notes" rows="2">' + esc(s.notes) + '</textarea></div>' +
      '<div class="f"><label for="ototal">סכום</label><input class="in" id="ototal" data-f="total" inputmode="decimal" placeholder="' + auto + ' (לפי המחירון)" value="' + esc(s.total) + '"><p class="hint">משאירים ריק כדי לחשב לפי המחירון (' + nis(auto) + ').</p></div>' +
      '</div><div class="sf">' + (s.isNew ? '' : '<button class="b d' + (s.sure ? ' sure' : '') + '" data-a="delOrder">' + (s.sure ? 'בטוח? למחוק' : 'מחיקה') + '</button>') +
      '<button class="b p" data-a="saveOrder"' + (s.picked && units(s.items) ? '' : ' disabled') + '>' + (s.isNew ? 'שמירה · ' : 'עדכון · ') + nis(s.total !== '' ? Number(s.total) || 0 : auto) + '</button></div>';
  }

  // --- customer card ---
  function shCust() {
    var c = custBy(S.key) || {key: S.key, 'שם': S.key.replace(/^שם:/, '')};
    var e = S.edit;
    var b = balance(c.key), wa = waLink(c['טלפון']), tel = telLink(c['טלפון']), addr = e['יישוב / כתובת'];
    var map = addr ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(addr) : '';
    var pays = D.payments.filter(function (p) { return p.key === c.key; }).slice(-6).reverse();
    var gifts = (D.gifts || []).filter(function (g) { return g.key === c.key; }).slice(-4).reverse();
    var fact = function (l, v, w) { return v === undefined || v === '' ? '' : '<div' + (w ? ' class="w2"' : '') + '><span>' + l + '</span><b>' + esc(v) + '</b></div>'; };
    var std = parseItems(e['לחם קבוע']), wb = weekBreads();
    var stdRows = wb.map(function (m) {
      var q = std[m.name] || 0;
      return '<div><div class="grow">' + esc(m.name) + '</div><div class="stp"><button data-a="std" data-n="' + esc(m.name) + '" data-d="1">+</button><output>' + q + '</output><button data-a="std" data-n="' + esc(m.name) + '" data-d="-1"' + (q ? '' : ' disabled') + '>−</button></div></div>';
    }).join('');
    var thisWeek = D.orders.filter(function (o) { return keyOf(o) === c.key; });
    return shHead(esc(c['שם'] || 'לקוח'), c['סטטוס'] ? '<span class="tag">' + esc(c['סטטוס']) + '</span>' : '') + '<div class="sb">' +
      '<div class="acts"><a href="' + (tel || '#') + '" class="' + (tel ? '' : 'off') + '">' + I.phone + 'חיוג</a>' +
      '<a href="' + (wa || '#') + '" target="_blank" rel="noopener" class="' + (wa ? '' : 'off') + '">' + I.wa + 'וואטסאפ</a>' +
      '<a href="' + (map || '#') + '" target="_blank" rel="noopener" class="' + (map ? '' : 'off') + '">' + I.map + 'מפה</a></div>' +
      '<div class="bal"><div class="grow" style="flex:1;display:grid"><span class="sm mut">' + (b > 0.004 ? 'חייב' : b < -0.004 ? 'זכות' : 'מאוזן') + '</span><b class="num">' + nis(Math.abs(b)) + '</b></div>' +
      (b > 0.004 ? '<button class="b s" data-a="payNow" data-k="' + esc(c.key) + '" data-m="מזומן">מזומן</button><button class="b s" data-a="payNow" data-k="' + esc(c.key) + '" data-m="ביט">ביט</button>' : '') +
      '<button class="b s" data-a="payOther" data-k="' + esc(c.key) + '">' + (b > 0.004 ? 'אחר' : 'תשלום') + '</button></div>' +
      (thisWeek.length ? '<div class="bl">' + thisWeek.map(function (o) { return '<div><div class="grow"><b>השבוע: ' + esc(itemsText(o.items)) + '</b><small>' + esc([o.delivery, o.slice, o.pay].filter(Boolean).join(' · ')) + '</small></div><button class="link" data-a="editOrder" data-id="' + esc(o.id) + '">עריכה</button></div>'; }).join('') + '</div>'
        : '<button class="b p" data-a="orderFor" data-k="' + esc(c.key) + '">' + I.plus + ' הזמנה לאפייה הזאת</button>') +
      '<div class="f"><label for="cname">שם</label><input class="in" id="cname" data-e="שם" value="' + esc(e['שם']) + '"></div>' +
      '<div class="f"><label for="caddr">כתובת</label><input class="in" id="caddr" data-e="יישוב / כתובת" value="' + esc(e['יישוב / כתובת']) + '" placeholder="יישוב, רחוב ומספר"></div>' +
      '<div class="f"><label for="cdel">הערת מסירה</label><input class="in" id="cdel" data-e="הערת מסירה" value="' + esc(e['הערת מסירה']) + '" placeholder="למשל: להשאיר ליד הדלת"></div>' +
      '<div class="f"><label for="cnotes">הערות</label><textarea class="in" id="cnotes" data-e="הערות" rows="2">' + esc(e['הערות']) + '</textarea></div>' +
      '<div class="f"><span class="lb">שמירה לפני פתיחת הדף</span>' + opts('reserve', ['לא', 'שומר תמיד', 'שואל קודם'], e['שמירה קבועה'] || 'לא') +
      (e['שמירה קבועה'] && e['שמירה קבועה'] !== 'לא' ? '<span class="lb" style="margin-top:6px">הלחם הקבוע</span><div class="bl">' + stdRows + '</div><p class="hint">אם לא בוחרים, נשמר מה שהזמין בפעם הקודמת.</p>' : '') + '</div>' +
      '<div class="f"><label for="cbd">יום הולדת</label><input class="in" id="cbd" data-e="יום הולדת" value="' + esc(e['יום הולדת']) + '" placeholder="למשל 14.3"></div>' +
      '<div class="facts">' + fact('טלפון', c['טלפון']) + fact('לקוח מאז', c['לקוח מאז'] && dm(c['לקוח מאז']) + '.' + String(c['לקוח מאז']).slice(2, 4)) +
      fact('הזמנות', c['הזמנות']) + fact('לחמים', c['לחמים']) + fact('סה״כ קנה', c['סה״כ ₪'] && nis(c['סה״כ ₪'])) + fact('ממוצע להזמנה', c['ממוצע להזמנה'] && nis(c['ממוצע להזמנה'])) +
      fact('הזמנה אחרונה', c['הזמנה אחרונה'] && dayLabel(c['הזמנה אחרונה'], 1) + (ago(c['ימים מאז']) ? ' (' + ago(c['ימים מאז']) + ')' : '')) + fact('מזמין כל', c['כל כמה שבועות'] && c['כל כמה שבועות'] + ' שבועות') +
      fact('הכי אוהב', [c['מועדף 1'], c['מועדף 2'], c['מועדף 3']].filter(Boolean).join(' · '), 1) +
      fact('איסוף או חלוקה', c['איסוף או חלוקה']) + fact('פרוסה', c['פרוסה']) + fact('משלם בדרך כלל', c['תשלום מועדף']) + fact('מכשיר', c['מכשיר']) +
      fact('שמות נוספים', c['שמות נוספים'], 1) + fact('פינוקים', c['פינוקים'] && c['פינוקים'] + ' (' + nis(c['שווי פינוקים ₪']) + ')') + fact('איך הגיע', c['איך הגיע אלינו'] || c['הגיע מ']) + '</div>' +
      (pays.length ? '<div class="f"><span class="lb">תשלומים אחרונים</span><div class="bl">' + pays.map(function (p) { return '<div><div class="grow">' + esc(p.method) + ' ' + nis(p.amount) + '<small>' + esc(String(p.time).slice(0, 10)) + ' · לאפיית ' + esc(dm(p.bake)) + '</small></div><button class="x" data-a="unpay" data-p="' + esc(p.pid) + '">ביטול</button></div>'; }).join('') + '</div></div>' : '') +
      '<div class="f"><span class="lb">פינוקים</span>' + (gifts.length ? '<div class="bl">' + gifts.map(function (g) { return '<div><div class="grow">' + esc(g.type) + (g.value ? ' · ' + nis(g.value) : '') + '<small>' + esc(g.day) + (g.note ? ' · ' + esc(g.note) : '') + '</small></div></div>'; }).join('') + '</div>' : '') +
      '<button class="b" data-a="gift" data-k="' + esc(c.key) + '">🎁 נתתי פינוק</button></div>' +
      '</div><div class="sf"><button class="b p" data-a="saveCust"' + (S.dirty ? '' : ' disabled') + '>' + (S.dirty ? 'שמירת השינויים' : 'אין שינויים') + '</button></div>';
  }

  // --- settings ---
  var SET_FIELDS = [
    ['תאריך אפייה', 'date'], ['פתיחה', 'dt'], ['סגירה', 'dt'], ['הודעה בדף', 'text', 'מופיע מעל הלחמים. ריק = בלי הודעה.']
  ];
  function shSettings() {
    var v = S.v, sp = D.menu.filter(function (m) { return m.type === 'ספיישל'; });
    var inp = function (k, type, hint) {
      var id = 'st' + Math.abs(hash(k)), val = v[k] || '';
      var field = type === 'date' ? '<input class="in" type="date" id="' + id + '" data-s="' + esc(k) + '" value="' + esc(val.slice(0, 10)) + '">' :
        type === 'dt' ? '<input class="in" type="datetime-local" id="' + id + '" data-s="' + esc(k) + '" value="' + esc(val.replace(' ', 'T').slice(0, 16)) + '">' :
        type === 'area' ? '<textarea class="in" id="' + id + '" data-s="' + esc(k) + '" rows="3">' + esc(val) + '</textarea>' :
        '<input class="in" id="' + id + '" data-s="' + esc(k) + '" value="' + esc(val) + '"' + (type === 'num' ? ' inputmode="decimal"' : '') + (type === 'ltr' ? ' dir="ltr"' : '') + '>';
      return '<div class="f"><label for="' + id + '">' + esc(k) + '</label>' + field + (hint ? '<p class="hint">' + esc(hint) + '</p>' : '') + '</div>';
    };
    var menuRows = D.menu.map(function (m) {
      var mm = S.menu[m.name] || m;
      return '<div style="display:grid;gap:8px"><div class="grow"><b>' + esc(m.name) + '</b> <span class="tag">' + esc(m.type) + '</span></div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><label class="sm">מחיר <input class="in" style="width:80px;height:38px" inputmode="decimal" data-m="price" data-n="' + esc(m.name) + '" value="' + esc(mm.price) + '"></label>' +
        '<label class="sm">עלות <input class="in" style="width:80px;height:38px" inputmode="decimal" data-m="cost" data-n="' + esc(m.name) + '" value="' + esc(mm.cost) + '"></label>' +
        (m.type !== 'ספיישל' ? '<button class="b s' + (mm.inMenu ? ' on' : '') + '" data-a="mtog" data-f="inMenu" data-n="' + esc(m.name) + '">' + (mm.inMenu ? 'בתפריט' : 'לא בתפריט') + '</button>' : '') +
        '<button class="b s' + (mm.popular ? ' on' : '') + '" data-a="mtog" data-f="popular" data-n="' + esc(m.name) + '">פופולרי</button></div></div>';
    }).join('');
    return shHead('הגדרות') + '<div class="sb">' +
      '<div class="f"><span class="lb">מצב הדף</span>' + opts('mode', ['אוטומטי', 'פתוח', 'סגור'], v['מצב'] || 'אוטומטי') + '<p class="hint">אוטומטי = נפתח ונסגר לפי השעות שלמטה.</p></div>' +
      SET_FIELDS.map(function (f) { return inp(f[0], f[1], f[2]); }).join('') +
      '<button class="b" data-a="shiftWeek">+7 ימים לאפייה, לפתיחה ולסגירה</button>' +
      '<div class="f"><span class="lb">ספיישל השבוע</span>' + opts('special', ['בלי ספיישל'].concat(sp.map(function (m) { return m.name; })), v['ספיישל השבוע'] || 'בלי ספיישל') + '</div>' +
      '<details class="more"><summary>לחמים: מחיר, עלות ותפריט</summary><div>' + menuRows + '<p class="hint">עלות = חומרי גלם ושקית לכיכר, בלי מע״מ. את הכמות לאפייה משנים במסך השבוע.</p></div></details>' +
      '<details class="more"><summary>הודעות כשהדף סגור</summary><div>' + inp('הודעה לפני פתיחה', 'area', 'השורה הראשונה היא הכותרת. אפשר לכתוב {פתיחה} או {אפייה}.') + inp('הודעה אחרי סגירה', 'area') + inp('הודעה כשהכול נמכר', 'area') + '</div></details>' +
      '<details class="more"><summary>תשלום וקשר</summary><div>' + inp('קישור ביט', 'ltr') + inp('מספר ביט', 'ltr') + inp('קישור פייבוקס', 'ltr') + inp('וואטסאפ', 'ltr') + '</div></details>' +
      '<details class="more"><summary>מע״מ, עמלות ומעקב חובות</summary><div>' + inp('מע״מ %', 'num') + inp('עמלת ביט %', 'num') + inp('עמלת פייבוקס %', 'num', 'חשבון פרטי: 0.') + inp('מעקב תשלומים מתאריך', 'date', 'הזמנות לפני התאריך הזה לא נספרות כחוב.') + '</div></details>' +
      '<p class="hint">לצאת מהאפליקציה במכשיר הזה: <button class="link" data-a="logout">התנתקות</button></p>' +
      '</div><div class="sf"><button class="b p" data-a="saveSettings"' + (S.dirty ? '' : ' disabled') + '>' + (S.dirty ? 'שמירה' : 'אין שינויים') + '</button></div>';
  }
  function hash(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }

  // --- payment of another amount ---
  function shAmount() {
    var s = S;
    return shHead('תשלום · ' + esc(custName(s.key))) + '<div class="sb">' +
      '<div class="f"><label for="amt">כמה שילם</label><input class="in" id="amt" data-f="amount" inputmode="decimal" value="' + esc(s.amount) + '" style="font-size:22px;height:56px"><p class="hint">' + (s.due > 0 ? 'חייב ' + nis(s.due) + '. ' : '') + 'יותר ממה שחייב נשמר כזכות לפעם הבאה.</p></div>' +
      '<div class="f"><span class="lb">איך</span>' + opts('method', D.payMethods || ['מזומן', 'ביט', 'פייבוקס', 'העברה'], s.method) + '</div>' +
      '<div class="f"><label for="anote">הערה</label><input class="in" id="anote" data-f="note" value="' + esc(s.note) + '"></div>' +
      '</div><div class="sf"><button class="b p" data-a="saveAmount"' + (Number(s.amount) ? '' : ' disabled') + '>רישום תשלום ' + (Number(s.amount) ? nis(Number(s.amount)) : '') + '</button></div>';
  }
  // --- a gift ---
  function shGift() {
    var s = S, types = (D.giftTypes || []).map(function (t) { return t[0]; });
    return shHead('פינוק · ' + esc(custName(s.key))) + '<div class="sb">' +
      '<div class="f"><span class="lb">מה</span>' + opts('gtype', types, s.gtype) + '</div>' +
      '<div class="f"><label for="gval">שווי ₪</label><input class="in" id="gval" data-f="value" inputmode="decimal" value="' + esc(s.value) + '" placeholder="ריק = לפי הסוג"></div>' +
      '<div class="f"><label for="gnote">הערה</label><input class="in" id="gnote" data-f="note" value="' + esc(s.note) + '" placeholder="למשל: הלחם יצא שרוף"></div>' +
      '</div><div class="sf"><button class="b p" data-a="saveGift"' + (s.gtype ? '' : ' disabled') + '>שמירה</button></div>';
  }

  // ---------- actions ----------
  var A = {
    unlock: function () {
      var v = (document.getElementById('keyin').value || '').trim(), m = v.match(/k=([A-Za-z0-9]{20,})/) || v.match(/^([A-Za-z0-9]{20,})$/);
      if (!m) return toast('זה לא נראה כמו הקישור');
      ls(LS.key, m[1]); KEY = m[1]; shell(); load();
    },
    logout: function () { ls(LS.key, null); ls(LS.data, null); ls(LS.queue, null); KEY = ''; D = null; Q = []; closeSheet(); lockScreen(); },
    tab: function (el) { TAB = el.getAttribute('data-t'); ls(LS.tab, TAB); window.scrollTo(0, 0); render(); },
    sub: function (el) { sub[el.getAttribute('data-s')] = el.getAttribute('data-v'); render(); },
    refresh: function () { flush(); load(); },
    settings: function () { if (!D) return; openSheet({type: 'settings', v: JSON.parse(JSON.stringify(D.settings)), menu: {}, changed: {}, mchanged: {}, dirty: false}); },
    close: function () { closeSheet(); },
    scrim: function (el, e) { if (e.target === el) closeSheet(); },

    // week
    stock: function (el) {
      var m = menuBy(el.getAttribute('data-n')); if (!m) return;
      m.stock = Math.max(0, m.stock + Number(el.getAttribute('data-d')));
      render();
      debounce('stock:' + m.name, function () { send({act: 'menu', name: m.name, field: 'stock', value: m.stock}); });
    },
    mode: function (el) { setSettings({'מצב': el.getAttribute('data-v')}, 'מצב הדף: ' + el.getAttribute('data-v')); },
    nextWeek: function () {
      var v = {'תאריך אפייה': addDays(D.bake, 7), 'פתיחה': addDays(set('פתיחה'), 7), 'סגירה': addDays(set('סגירה'), 7), 'מצב': 'אוטומטי'};
      setSettings(v, 'הועבר לאפייה של ' + dayLabel(v['תאריך אפייה']));
    },
    reserve: function (el) { var c = custBy(el.getAttribute('data-k')); if (c) { reserveOne(c); render(); toast('נשמר ל' + c['שם']); } },
    reserveAll: function () {
      var has = {}; D.orders.forEach(function (o) { has[keyOf(o)] = 1; });
      var n = 0;
      D.customers.forEach(function (c) { if (c['שמירה קבועה'] === 'שומר תמיד' && !has[c.key] && Object.keys(standing(c)).length) { reserveOne(c); n++; } });
      render(); toast('נשמרו ' + n + ' הזמנות');
    },
    newOrder: function () { if (D) openSheet(orderForm(null, null)); },
    orderFor: function (el) { var c = custBy(el.getAttribute('data-k')); openSheet(orderForm(null, c || {key: el.getAttribute('data-k'), 'שם': custName(el.getAttribute('data-k'))})); },
    editOrder: function (el) { var o = D.orders.filter(function (x) { return x.id === el.getAttribute('data-id'); })[0]; if (o) openSheet(orderForm(o)); },
    qty: function (el) { var n = el.getAttribute('data-n'); S.items[n] = Math.max(0, (S.items[n] || 0) + Number(el.getAttribute('data-d'))); if (!S.items[n]) delete S.items[n]; renderSheet(); },
    opt: function (el) {
      var f = el.getAttribute('data-f'), v = el.getAttribute('data-v');
      if (S.type === 'settings') {
        var k = {mode: 'מצב', special: 'ספיישל השבוע'}[f];
        if (f === 'special' && v === 'בלי ספיישל') v = '';
        S.v[k] = v; S.changed[k] = 1; S.dirty = true;
      } else if (S.type === 'cust') { S.edit['שמירה קבועה'] = v === 'לא' ? '' : v; S.dirty = true; }
      else if (S.type === 'gift') S.gtype = v;
      else S[f] = v;
      renderSheet();
    },
    pick: function (el) {
      var c = custBy(el.getAttribute('data-k')), f = orderForm(null, c);
      f.items = S.items; f.notes = S.notes; f.total = S.total;
      S = f; S.top = true; renderSheet();
    },
    pickNew: function () { S.picked = true; S.name = S.q; S.key = ''; if (/^[\d\s+-]{9,}$/.test(S.q)) { S.phone = S.q; S.name = ''; } renderSheet(); },
    unpick: function () { S.picked = false; S.key = ''; S.q = ''; S.name = ''; S.phone = ''; renderSheet(); var q = document.getElementById('oq'); if (q) q.focus(); },
    fillLast: function () { var c = custBy(S.key); if (c) S.items = standing(c); renderSheet(); },
    saveOrder: function () {
      var s = S, isNew = s.isNew, id = s.id || nid('m');
      var total = s.total !== '' ? Number(String(s.total).replace(/[^\d.]/g, '')) || 0 : orderTotal(s.items);
      var key = s.key || phone9(s.phone) || ('שם:' + norm(s.name));
      var o = {id: id, time: isNew ? ymdhm(new Date()) + ':00' : null, name: s.name, phone: s.phone, delivery: s.delivery, slice: s.slice, pay: s.pay, notes: s.notes,
        total: total, items: s.items, units: units(s.items), src: 'ידני', key: key};
      if (isNew) D.orders.push(o);
      else D.orders.forEach(function (x, i) { if (x.id === id) { o.time = x.time; o.src = x.src; D.orders[i] = o; } });
      ensureCust(key, s.name, s.phone);
      send({act: 'order', order: {id: id, name: s.name, phone: s.phone, delivery: s.delivery, slice: s.slice, pay: s.pay, notes: s.notes, items: s.items, total: s.total === '' ? '' : total}});
      closeSheet(); render(); toast(isNew ? 'ההזמנה נשמרה' : 'ההזמנה עודכנה');
    },
    delOrder: function () {
      if (!S.sure) { S.sure = true; return renderSheet(); }
      var id = S.id, gone = D.orders.filter(function (x) { return x.id === id; })[0];
      D.orders = D.orders.filter(function (x) { return x.id !== id; });
      send({act: 'removeOrder', id: id});
      closeSheet(); render(); toast('ההזמנה נמחקה (נשמרה בלשונית "הזמנות שנמחקו")');
      void gone;
    },

    // payments
    payNow: function (el) {
      var k = el.getAttribute('data-k'), b = balance(k);
      if (b <= 0.004) return;
      addPay(k, b, el.getAttribute('data-m'), '');
      toast(custName(k) + ' שילם ' + nis(b) + ' ב' + el.getAttribute('data-m'), function () { A.unpay({getAttribute: function () { return LASTPAY; }}); });
    },
    payOther: function (el) { var k = el.getAttribute('data-k'), b = balance(k); openSheet({type: 'amount', key: k, due: b, amount: b > 0 ? String(b) : '', method: 'מזומן', note: '', back: S}); },
    saveAmount: function () {
      var s = S, a = Number(String(s.amount).replace(/[^\d.]/g, ''));
      if (!a) return;
      addPay(s.key, a, s.method, s.note);
      if (s.back) { S = s.back; renderSheet(); } else closeSheet();
      toast('נרשם ' + nis(a) + ' ב' + s.method);
    },
    unpay: function (el) {
      var pid = el.getAttribute('data-p');
      D.payments = D.payments.filter(function (p) { return p.pid !== pid; });
      send({act: 'unpay', pid: pid}); render(); toast('התשלום בוטל');
    },

    // customers
    cust: function (el) {
      var c = custBy(el.getAttribute('data-k')) || {};
      openSheet({type: 'cust', key: el.getAttribute('data-k'), dirty: false, edit: {'שם': c['שם'] || '', 'יישוב / כתובת': c['יישוב / כתובת'] || '', 'הערת מסירה': c['הערת מסירה'] || '', 'הערות': c['הערות'] || '',
        'שמירה קבועה': c['שמירה קבועה'] || '', 'לחם קבוע': c['לחם קבוע'] || '', 'יום הולדת': c['יום הולדת'] || ''}});
    },
    std: function (el) {
      var it = parseItems(S.edit['לחם קבוע']), n = el.getAttribute('data-n');
      it[n] = Math.max(0, (it[n] || 0) + Number(el.getAttribute('data-d'))); if (!it[n]) delete it[n];
      S.edit['לחם קבוע'] = itemsText(it, ', '); S.dirty = true; renderSheet();
    },
    saveCust: function () {
      var c = custBy(S.key), f = {};
      Object.keys(S.edit).forEach(function (k) { if (!c || String(c[k] || '') !== String(S.edit[k])) f[k] = S.edit[k]; });
      if (!c) { c = {key: S.key}; D.customers.push(c); }
      Object.keys(f).forEach(function (k) { c[k] = f[k]; });
      if (Object.keys(f).length) send({act: 'customer', key: S.key, fields: f});
      S.dirty = false; renderSheet(); render(); toast('נשמר');
    },
    gift: function (el) { openSheet({type: 'gift', key: el.getAttribute('data-k'), gtype: '', value: '', note: '', back: S}); },
    saveGift: function () {
      var s = S, c = custBy(s.key);
      var who = c && c['טלפון'] ? c['טלפון'] : custName(s.key);
      (D.gifts = D.gifts || []).push({day: ymd(new Date()), who: who, key: s.key, type: s.gtype, value: s.value, note: s.note});
      send({act: 'gift', phone: c && c['טלפון'] || '', name: custName(s.key), type: s.gtype, value: s.value, note: s.note});
      if (s.back) { S = s.back; renderSheet(); } else closeSheet();
      toast('הפינוק נרשם');
    },

    // settings
    mtog: function (el) {
      var n = el.getAttribute('data-n'), f = el.getAttribute('data-f'), m = menuBy(n);
      var mm = S.menu[n] || (S.menu[n] = {price: m.price, cost: m.cost, inMenu: m.inMenu, popular: m.popular});
      mm[f] = !mm[f]; (S.mchanged[n] = S.mchanged[n] || {})[f] = 1; S.dirty = true; renderSheet();
    },
    shiftWeek: function () {
      ['תאריך אפייה', 'פתיחה', 'סגירה'].forEach(function (k) { if (S.v[k]) { S.v[k] = addDays(S.v[k], 7); S.changed[k] = 1; } });
      S.dirty = true; renderSheet();
    },
    saveSettings: function () {
      var vals = {};
      Object.keys(S.changed).forEach(function (k) { vals[k] = S.v[k] || ''; });
      if (Object.keys(vals).length) setSettings(vals);
      Object.keys(S.mchanged).forEach(function (n) {
        var m = menuBy(n), mm = S.menu[n];
        Object.keys(S.mchanged[n]).forEach(function (f) {
          var v = f === 'price' || f === 'cost' ? Number(String(mm[f]).replace(/[^\d.]/g, '')) || 0 : !!mm[f];
          m[f] = v; send({act: 'menu', name: n, field: f, value: v});
        });
      });
      closeSheet(); render(); toast('ההגדרות נשמרו');
    },
    csv: function (el) {
      var k = el.getAttribute('data-m'), vat = pct('מע״מ %', 18), fb = pct('עמלת ביט %', 0.8), fp = pct('עמלת פייבוקס %', 0);
      var rows = [['תאריך', 'לקוח', 'סכום', 'אמצעי', 'מזה מע״מ', 'עמלה', 'לאפיית', 'הערה']];
      D.payments.filter(function (p) { return String(p.time).slice(0, 7) === k; }).forEach(function (p) {
        var fee = p.method === 'ביט' ? p.amount * fb / 100 : p.method === 'פייבוקס' ? p.amount * fp / 100 : 0;
        rows.push([String(p.time).slice(0, 10), custName(p.key, p.name), p.amount, p.method, r2(p.amount * vat / (100 + vat)), r2(fee), p.bake, p.note || '']);
      });
      var csv = '\ufeff' + rows.map(function (r) { return r.map(function (x) { x = String(x == null ? '' : x); return /[",\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; }).join(','); }).join('\r\n');
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
      a.download = 'תשלומים-' + k + '.csv';
      document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }
  };

  var LASTPAY = '';
  function addPay(key, amount, method, note) {
    var pid = nid('p'); LASTPAY = pid;
    var c = custBy(key);
    D.payments.push({time: ymdhm(new Date()), bake: D.bake, key: key, name: custName(key), amount: r2(amount), method: method, note: note, pid: pid});
    send({act: 'pay', pid: pid, key: key, name: c && c['שם'] || custName(key), amount: r2(amount), method: method, note: note, bake: D.bake});
    render();
  }
  function reserveOne(c) {
    var it = standing(c), id = nid('m'), last = c.last || {};
    var o = {id: id, time: ymdhm(new Date()) + ':00', name: c['שם'], phone: c['טלפון'] || '', delivery: last.delivery || c['איסוף או חלוקה'] || '', slice: last.slice || c['פרוסה'] || '',
      pay: validPay(c['תשלום מועדף']) || '', notes: '', total: orderTotal(it), items: it, units: units(it), src: 'ידני', key: c.key};
    D.orders.push(o);
    send({act: 'order', order: {id: id, name: o.name, phone: o.phone, delivery: o.delivery, slice: o.slice, pay: o.pay, notes: '', items: it, total: ''}});
  }
  function ensureCust(key, name, phone) {
    if (custBy(key)) return;
    D.customers.push({key: key, 'שם': name || phone, 'טלפון': phone, 'סטטוס': 'חדש'});
  }
  function setSettings(vals, msg) {
    var old = {};
    Object.keys(vals).forEach(function (k) { old[k] = D.settings[k] || ''; D.settings[k] = vals[k]; });
    if (vals['תאריך אפייה'] && vals['תאריך אפייה'] !== old['תאריך אפייה']) { D.orders = []; D.bake = vals['תאריך אפייה']; }
    send({act: 'settings', values: vals});
    render();
    if (msg) toast(msg, function () { setSettings(old); });
  }
  var timers = {};
  function debounce(k, fn) { clearTimeout(timers[k]); timers[k] = setTimeout(fn, 700); }

  var toastT = 0;
  function toast(msg, undo) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.innerHTML = '<div class="toast" role="status"><span>' + esc(msg) + '</span>' + (undo ? '<button data-a="undo">ביטול</button>' : '') + '</div>';
    A.undo = function () { el.innerHTML = ''; if (undo) undo(); };
    clearTimeout(toastT); toastT = setTimeout(function () { el.innerHTML = ''; }, undo ? 6000 : 3000);
  }

  // ---------- events ----------
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-a]');
    if (!el) return;
    var a = el.getAttribute('data-a');
    if (a === 'scrim') { if (e.target === el) closeSheet(); return; }
    if (A[a]) { e.preventDefault(); A[a](el, e); }
  });
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t.id === 'q') {
      sub.q = t.value;
      var v = document.getElementById('view'), keep = t.selectionStart;
      v.innerHTML = vPeople();
      var q = document.getElementById('q'); q.focus(); try { q.setSelectionRange(keep, keep); } catch (er) {}
      return;
    }
    if (!S) return;
    if (t.id === 'oq') { S.q = t.value; renderSheet(); return; }
    if (t.hasAttribute('data-f')) { S[t.getAttribute('data-f')] = t.value; if (S.type === 'amount' || t.getAttribute('data-f') === 'total') renderSheet(); return; }
    if (t.hasAttribute('data-e')) { S.edit[t.getAttribute('data-e')] = t.value; if (!S.dirty) { S.dirty = true; renderSheet(); } return; }
    if (t.hasAttribute('data-s')) {
      var k = t.getAttribute('data-s'), v2 = t.value;
      if (t.type === 'datetime-local') v2 = v2.replace('T', ' ');
      S.v[k] = v2; S.changed[k] = 1; if (!S.dirty) { S.dirty = true; renderSheet(); }
      return;
    }
    if (t.hasAttribute('data-m')) {
      var n = t.getAttribute('data-n'), m = menuBy(n), f = t.getAttribute('data-m');
      var mm = S.menu[n] || (S.menu[n] = {price: m.price, cost: m.cost, inMenu: m.inMenu, popular: m.popular});
      mm[f] = t.value; (S.mchanged[n] = S.mchanged[n] || {})[f] = 1; if (!S.dirty) { S.dirty = true; renderSheet(); }
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && S) closeSheet();
    if (e.key === 'Enter' && e.target.id === 'keyin') A.unlock();
    if (e.key === 'Enter' && e.target.id === 'oq' && S && S.q) { var first = document.querySelector('.sug button'); if (first) first.click(); }
  });
  // chart tooltips (mouse and touch)
  function tip(e) {
    var t = e.target.closest && e.target.closest('[data-tip]'), el = document.getElementById('tip');
    if (!el) return;
    if (!t) { el.classList.add('hide'); return; }
    var r = t.getBoundingClientRect();
    el.textContent = t.getAttribute('data-tip');
    el.style.left = (r.left + r.width / 2) + 'px'; el.style.top = r.top + 'px';
    el.style.transform = 'translate(-50%,-100%)';
    el.classList.remove('hide');
  }
  document.addEventListener('pointerover', tip);
  document.addEventListener('pointerdown', tip);
})();
