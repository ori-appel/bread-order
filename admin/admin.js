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
    ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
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
  function start() {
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
  }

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
      var res = body.act === 'load' ? (D ? JSON.parse(JSON.stringify(D)) : JSON.parse(JSON.stringify(window.BREAD_DEMO))) :
        body.act === 'day' ? {ok: true, day: body.bake, orders: ((window.BREAD_DEMO.days || {})[body.bake]) || []} :
        body.act === 'hist' ? demoHist(body.key) : {ok: true, pid: body.pid, id: body.order && body.order.id};
      res.now = Date.now();
      return new Promise(function (ok) { setTimeout(function () { ok(res); }, 250); });
    }
    body.admin = KEY;
    return fetch(API, {method: 'POST', body: JSON.stringify(body)}).then(function (r) { return r.json(); });
  }
  // demo only: a made-up order history from what the customer row says (count, favourites, how often)
  function demoHist(key) {
    var c = custBy(key) || {}, n = Math.min(+c['הזמנות'] || 1, 60), every = Math.max(1, Math.round(+c['כל כמה שבועות'] || 2));
    var favs = [c['מועדף 1'], c['מועדף 2'], c['מועדף 3']].filter(Boolean).map(function (f) { return f.replace(/\s*\(.*\)/, ''); });
    if (!favs.length) favs = ['כפרי'];
    var d = pdate(c['הזמנה אחרונה'] || D.bake) || new Date(), out = [], breads = {};
    for (var i = 0; i < n; i++) {
      var it = {}; it[favs[i % 3 === 2 && favs[2] ? 2 : i % 2 && favs[1] ? 1 : 0]] = 1 + (i % 4 === 0 ? 1 : 0);
      if (i % 5 === 1 && favs[1]) it[favs[1]] = (it[favs[1]] || 0) + 1;
      Object.keys(it).forEach(function (b) { breads[b] = (breads[b] || 0) + it[b]; });
      var day = ymd(d);
      out.push({day: day, items: itemsText(it, ', '), total: orderTotal(it) || units(it) * 24, src: day < '2026-11-01' ? 'טופס ישן' : i % 6 === 3 ? 'ידני' : 'דף ההזמנות', id: 'demo' + i});
      d = new Date(d.getTime() - every * 7 * 864e5);
    }
    return {ok: true, key: key, orders: out, breads: breads};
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

  // ---------- screen updates: only what changed, so nothing blinks or jumps ----------
  function patch(el, html) {
    var t = document.createElement('div');
    t.innerHTML = html;
    patchKids(el, t);
  }
  function patchKids(a, b) {
    var bn = Array.prototype.slice.call(b.childNodes);
    for (var i = 0; i < bn.length; i++) {
      var x = a.childNodes[i], y = bn[i];
      if (!x) { a.appendChild(y); continue; }
      if (x.nodeType !== y.nodeType || x.nodeName !== y.nodeName || (x.nodeType === 1 && x.getAttribute('data-key') !== y.getAttribute('data-key'))) { a.replaceChild(y, x); continue; }
      if (x.nodeType !== 1) { if (x.nodeValue !== y.nodeValue) x.nodeValue = y.nodeValue; continue; }
      if (x.hasAttribute('data-keep')) continue; // a live map: Leaflet owns what is inside
      for (var j = x.attributes.length - 1; j >= 0; j--) {
        var n = x.attributes[j].name;
        if (!y.hasAttribute(n) && !(x.nodeName === 'DETAILS' && n === 'open')) x.removeAttribute(n);
      }
      for (j = 0; j < y.attributes.length; j++) { var at = y.attributes[j]; if (x.getAttribute(at.name) !== at.value) x.setAttribute(at.name, at.value); }
      if (x.nodeName === 'INPUT' || x.nodeName === 'TEXTAREA' || x.nodeName === 'SELECT') {
        var nv = x.nodeName === 'TEXTAREA' ? y.textContent : y.getAttribute('value') || '';
        if (x.nodeName === 'SELECT') { patchKids(x, y); nv = y.value; }
        if (document.activeElement !== x && x.value !== nv) x.value = nv;
        continue;
      }
      patchKids(x, y);
    }
    while (a.childNodes.length > bn.length) a.removeChild(a.lastChild);
  }

  // ---------- derived numbers ----------
  var ASIDE = 'בצד';
  function sales() { return D.orders.filter(function (o) { return o.src !== ASIDE; }); }
  function asideOrder() { return D.orders.filter(function (o) { return o.src === ASIDE; })[0] || null; }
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
  function orderTotal(items, gift) { var t = 0; Object.keys(items).forEach(function (b) { t += (items[b] - Math.min(items[b], (gift && gift[b]) || 0)) * priceOf(b); }); return t; }
  function units(items) { var u = 0; Object.keys(items || {}).forEach(function (b) { u += items[b]; }); return u; }
  function keyOf(o) { return o.key || (phone9(o.phone) || ('שם:' + norm(o.name))); }
  function custBy(key) { for (var i = 0; i < D.customers.length; i++) if (D.customers[i].key === key) return D.customers[i]; return null; }
  function custName(key, fallback) { var c = custBy(key); return (c && c['שם']) || fallback || String(key).replace(/^שם:/, ''); }
  function paidBy(key, day) { // day: only what was recorded for that bake
    var s = 0;
    D.payments.forEach(function (p) { if (p.key === key && (!day || p.bake === day)) s += p.amount; });
    return s;
  }
  var ADJ = 'תיקון יתרה'; // a balance fix, not money that came in: left out of income
  function isAdj(p) { return p.method === ADJ; }
  function weekTotal(key) { var s = 0; sales().forEach(function (o) { if (keyOf(o) === key) s += o.total; }); return s; }
  // positive = owes, negative = credit
  var DISCOUNT = 'הנחה כפיצוי';
  function discounts(key, day) {
    var s = 0, from = D.track || set('מעקב תשלומים מתאריך') || D.bake;
    (D.gifts || []).forEach(function (g) {
      if (g.key !== key || g.type !== DISCOUNT || !g.bake || g.bake < from || (day && g.bake !== day)) return;
      s += Number(g.value) || 0;
    });
    return s;
  }
  function balance(key) { return r2((D.charged[key] || 0) + weekTotal(key) - paidBy(key) - discounts(key)); }
  // all a customer bought, and all he paid: before payments were tracked everything counts as paid
  function bought(c) {
    var t = +c['סה״כ ₪'] || 0;
    (D.direct || []).forEach(function (x) { if (x.fresh && x.key === c.key) t += x.total; }); // not in the sheet yet
    return t;
  }
  function paidAll(c) { return Math.max(0, bought(c) - balance(c.key) - discounts(c.key)); }
  // the order history of one customer, fetched when the card opens; direct sales changed here are merged in
  var HIST = {};
  function loadHist(key) {
    if (!key || (HIST[key] && HIST[key].busy)) return;
    HIST[key] = HIST[key] || {};
    HIST[key].busy = true;
    call({act: 'hist', key: key}).then(function (res) {
      HIST[key] = res && res.ok ? {orders: res.orders || [], breads: res.breads || {}} : {err: true};
      if (S && S.type === 'cust' && S.key === key) renderSheet();
    }).catch(function () { HIST[key] = {err: true}; if (S && S.type === 'cust' && S.key === key) renderSheet(); });
  }
  var DIRECT = 'מכירה ישירה';
  function histOf(key) {
    var h = HIST[key];
    if (!h || !h.orders) return null;
    var mine = (D.direct || []).filter(function (x) { return x.key === key; }), byId = {};
    mine.forEach(function (x) { byId[x.id] = x; });
    var seen = {}, breads = JSON.parse(JSON.stringify(h.breads || {}));
    var list = h.orders.filter(function (o) {
      if (o.src !== DIRECT) return true;
      seen[o.id] = 1;
      if (!byId[o.id]) { Object.keys(parseItems(o.items)).forEach(function (b) { breads[b] = (breads[b] || 0) - parseItems(o.items)[b]; }); return false; } // deleted here
      return true;
    }).map(function (o) {
      var x = o.src === DIRECT && byId[o.id];
      return x ? {day: x.day, items: itemsText(x.items, ', '), total: x.total, src: DIRECT, id: x.id, note: x.note} : o;
    });
    mine.forEach(function (x) {
      if (seen[x.id]) return;
      list.push({day: x.day, items: itemsText(x.items, ', '), total: x.total, src: DIRECT, id: x.id, note: x.note});
      Object.keys(x.items).forEach(function (b) { breads[b] = (breads[b] || 0) + x.items[b]; });
    });
    list.sort(function (a, b) { return a.day < b.day ? 1 : a.day > b.day ? -1 : 0; });
    return {orders: list, breads: breads};
  }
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
    D.payments.forEach(function (p) { if (p.bake === D.bake && !isAdj(p)) paidByMethod[p.method] = (paidByMethod[p.method] || 0) + p.amount; });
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
    if (v.getAttribute('data-tab') !== TAB) { v.innerHTML = ''; v.setAttribute('data-tab', TAB); }
    patch(v, ({week: vWeek, pay: vPay, bake: vBake, people: vPeople, stats: vStats})[TAB]());
    if (TAB === 'bake' && sub.bake === 'route') syncRouteMap();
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
      '</div></div>' + nextLine() + '</div>';
    var stockCard = '<div class="card"><div class="ch"><h2>לחמים</h2><span class="mut sm">' + tOrd + ' מתוך ' + tStock + ' הוזמנו</span></div>' +
      '<div class="br h"><div>לחם</div><div class="c" style="font-size:12.5px">הוזמנו</div><div class="c" style="font-size:12.5px">נשארו</div><div style="text-align:center">כמה אופה</div></div>' +
      breads + '<div class="br tot"><div>סה״כ</div><div class="c">' + tOrd + '</div><div class="c">' + (tStock - tOrd) + '</div><div style="text-align:center" class="num">' + tStock + '</div></div>' + extraRow + '</div>';
    return '<div class="grid two"><div class="col">' + status + stockCard + asideCard() + reserveCard() + moneyCard() + '</div><div class="col">' + ordersCard() + '</div></div>';
  }

  function nextLine() {
    var n = plans().filter(function (p) { return p.bake > D.bake; })[0];
    return '<p class="note" style="margin:10px 0 0">' + (n ? 'האפייה הבאה: ' + esc(dayLabel(n.bake)) + ', נכנסת לבד ביום שאחרי האפייה. ' : 'עוד לא תכננת את האפייה הבאה. ') +
      '<button class="link" data-a="' + (n ? 'editPlan" data-id="' + esc(n.id) : 'newPlan') + '">' + (n ? 'עריכה' : 'לתכנן עכשיו') + '</button></p>';
  }
  // ----- regulars: reserved before the page opens -----
  var REG = {'שומר תמיד': 'בלי לשאול', 'שואל קודם': 'שואל', 'שואל בלי ספיישל': 'שואל, בלי ספיישל'};
  function regulars() { return D.customers.filter(function (c) { return REG[c['שמירה קבועה']] && c['סטטוס'] !== 'אוחד או נמחק'; }); }
  function skipped() { // "לא השבוע": a settings row "קבועים שדילגו" = bake|key,key
    var v = String(set('קבועים שדילגו')), i = v.indexOf('|');
    return i > 0 && v.slice(0, i) === D.bake ? v.slice(i + 1).split(',').filter(Boolean) : [];
  }
  function askedKey() { return 'bk-asked-' + D.bake; }
  function asked() { try { return JSON.parse(ls(askedKey()) || '{}'); } catch (e) { return {}; } }
  function special() { return set('ספיישל השבוע'); }
  function reserveCard() {
    var regs = regulars(), has = {}, sk = skipped(), ak = asked();
    D.orders.forEach(function (o) { has[keyOf(o)] = o; });
    var state = function (c) { return has[c.key] ? 3 : sk.indexOf(c.key) >= 0 ? 4 : c['שמירה קבועה'] === 'שומר תמיד' ? 0 : ak[c.key] ? 2 : 1; };
    var pendingAuto = regs.filter(function (c) { return state(c) === 0 && units(standing(c)); });
    var rows = regs.sort(function (a, b) { return state(a) - state(b) || String(a['שם']).localeCompare(b['שם'], 'he'); }).map(function (c) {
      var st = state(c), it = standing(c), fixed = !!String(c['לחם קבוע'] || '').trim();
      var tag = '<span class="tag' + (c['שמירה קבועה'] === 'שומר תמיד' ? '' : ' w') + '">' + REG[c['שמירה קבועה']] + '</span>';
      var line = st === 3 ? '✓ שמור: ' + itemsText(has[c.key].items) : st === 4 ? 'לא השבוע' : (fixed ? 'קבוע: ' : 'בדרך כלל: ') + (itemsText(it) || 'אין עוד הזמנות קודמות');
      var btns;
      if (st === 3) btns = '<button class="link" data-a="editOrder" data-id="' + esc(has[c.key].id) + '">עריכה</button>';
      else if (st === 4) btns = '<button class="link" data-a="unskip" data-k="' + esc(c.key) + '">ביטול</button>';
      else btns = (c['שמירה קבועה'] !== 'שומר תמיד' && waLink(c['טלפון']) ? '<a class="b s' + (ak[c.key] ? '' : ' on') + '" href="' + askLink(c) + '" target="_blank" rel="noopener" data-a="asked" data-k="' + esc(c.key) + '" aria-label="לשאול בוואטסאפ">' + I.wa + '</a>' : '') +
        '<button class="b s p" data-a="reserve" data-k="' + esc(c.key) + '"' + (units(it) ? '' : ' disabled') + '>כרגיל</button>' +
        '<button class="b s" data-a="reserveEdit" data-k="' + esc(c.key) + '">לשנות</button>' +
        '<button class="link" data-a="skip" data-k="' + esc(c.key) + '">לא השבוע</button>';
      return '<div class="row' + (st >= 3 ? ' done' : '') + '" style="flex-wrap:wrap"><div class="grow" style="min-width:150px"><b>' + esc(c['שם']) + ' ' + tag + (st === 2 ? ' <span class="tag">נשאל</span>' : '') + '</b><small>' + esc(line) + '</small></div>' +
        '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' + btns + '</div></div>';
    }).join('');
    var n = {wait: regs.filter(function (c) { return state(c) < 3; }).length};
    return '<div class="card"><div class="ch"><h2>קבועים השבוע</h2>' + (pendingAuto.length ? '<button class="b s" data-a="reserveAll">לשמור לכל ה"בלי לשאול" (' + pendingAuto.length + ')</button>' : '<span class="mut sm">' + (regs.length ? n.wait + ' מחכים' : '') + '</span>') + '</div>' +
      (rows || '<p class="empty">עוד אין קבועים. בכרטיס לקוח בוחרים "שמירה לפני פתיחת הדף".</p>') +
      (regs.length ? '<p class="note">"כרגיל" שומר את מה שכתוב. וואטסאפ רק פותח שיחה עם הודעה מוכנה, ואתה מחליט אם לשלוח.</p>' : '') + '</div>';
  }
  // the WhatsApp ask, in Ori's words. The special line only for who hears about it.
  function askText(c) {
    var first = String(c['שם'] || '').trim().split(/\s+/)[0] || '';
    var sp = special(), lines = ['היי ' + first + ' בוקר טוב!', 'לשמור לכם לחם לשבוע הבא?'];
    if (sp && c['שמירה קבועה'] !== 'שואל בלי ספיישל') lines.push('הספיישל יהיה ' + sp);
    return lines.join('\n');
  }
  function askLink(c) { var w = waLink(c['טלפון']); return w ? w + '?text=' + encodeURIComponent(askText(c)) : ''; }
  // what to reserve: "לחם קבוע" (with "ספיישל" = this week's special, and "; אם הספיישל X: ..." for a week with that special),
  // otherwise what he took most often in his last orders
  function standing(c) {
    var raw = String(c['לחם קבוע'] || '').trim(), sp = special(), it = {};
    if (raw) {
      var parts = raw.split(';'), pick = parts[0];
      parts.slice(1).forEach(function (p) { var m = p.match(/^\s*אם הספיישל\s+(.+?)\s*:\s*(.+)$/); if (m && sp && norm(m[1]) === norm(sp)) pick = m[2]; });
      var t = parseItems(pick);
      Object.keys(t).forEach(function (k) { var n = norm(k) === 'ספיישל' ? sp : k; if (n) it[n] = (it[n] || 0) + t[k]; });
    } else it = usual(c);
    var wb = weekBreads(), out = {};
    Object.keys(it).forEach(function (k) { var m = matchBread(k, wb); if (m) out[m] = (out[m] || 0) + it[k]; });
    return out;
  }
  function usual(c) {
    var list = (c.recent && c.recent.length ? c.recent : c.last ? [c.last.items] : []), cnt = {}, best = null;
    list.forEach(function (x, i) { var k = itemsText(x, ', '); if (!k) return; cnt[k] = (cnt[k] || {n: 0, i: i, items: x}); cnt[k].n++; });
    Object.keys(cnt).forEach(function (k) { var x = cnt[k]; if (!best || x.n > best.n || (x.n === best.n && x.i < best.i)) best = x; });
    return best ? best.items : {};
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
    var m = money(sales());
    return '<div class="card"><div class="ch"><h2>כסף ליום האפייה</h2><span class="mut sm">' + sales().length + ' הזמנות</span></div>' +
      '<div class="ledger"><div><span>נכנס (כולל מע״מ)</span><b class="num">' + nis(m.rev) + '</b></div>' +
      '<div class="mut"><span>מע״מ ' + m.vatPct + '%</span><span class="num">−' + nis(m.vat) + '</span></div>' +
      '<div class="mut"><span>עמלות ביט ופייבוקס</span><span class="num">−' + nis(m.fees) + '</span></div>' +
      '<div class="mut"><span>חומרי גלם ושקיות</span><span class="num">−' + nis(m.ingr) + '</span></div>' +
      '<div class="t"><span>נשאר לך</span><span class="num">' + nis(m.net) + '</span></div></div>' +
      '<p class="note">לפני מס הכנסה וביטוח לאומי, שנקבעים בסוף השנה לפי כל הרווח. מזומן נספר כמו כל הכנסה.</p></div>';
  }

  function ordersCard() {
    var list = sales().sort(function (a, b) { return a.time < b.time ? 1 : -1; });
    var rows = list.map(function (o) {
      return '<button class="row tap" data-a="editOrder" data-id="' + esc(o.id) + '"><div class="grow"><b>' + esc(custName(keyOf(o), o.name)) +
        (o.src === 'אתר' ? '' : ' <span class="tag">' + esc(o.src || 'ידני') + '</span>') + '</b><small>' + esc(itemsText(o.items)) + (o.delivery ? ' · ' + esc(o.delivery) : '') + '</small></div>' +
        '<div style="text-align:left"><div class="amt">' + nis(o.total) + '</div><div class="sm mut">' + esc(String(o.time).slice(11, 16) || '') + '</div></div></button>';
    }).join('');
    return '<div class="card"><div class="ch"><h2>מי הזמין</h2><button class="b s p" data-a="newOrder">' + I.plus + ' הזמנה</button></div>' +
      (rows || '<p class="empty">עוד אין הזמנות לאפייה הזאת.</p>') + '</div>';
  }

  // ===== תשלומים =====
  // the payments tab shows this bake, or the one before it (kept at hand until the next switch)
  function onPrev() { return sub.pd === 'prev' && !!D.prev; }
  function payBake() { return onPrev() ? D.prev.day : D.bake; }
  function payList() { return onPrev() ? D.prev.orders.filter(function (o) { return o.src !== ASIDE; }) : sales(); }
  // what the customer owes; on the previous bake, without what he ordered for this bake
  function dueOf(k) { return onPrev() ? r2(balance(k) - weekTotal(k)) : balance(k); }
  function payRows() {
    var by = {}, day = payBake();
    payList().forEach(function (o) {
      var k = keyOf(o);
      var r = by[k] || (by[k] = {key: k, name: custName(k, o.name), orders: [], total: 0, pay: o.pay, phone: o.phone});
      r.orders.push(o); r.total += o.total;
    });
    // earlier weeks: whoever still owes, even with no order now
    var owing = Object.keys(D.charged); D.payments.forEach(function (p) { if (isAdj(p) && owing.indexOf(p.key) < 0) owing.push(p.key); });
    if (!onPrev()) owing.forEach(function (k) {
      if (by[k] || balance(k) <= 0.004) return;
      var c = custBy(k);
      by[k] = {key: k, name: custName(k), orders: [], total: 0, pay: c && c['תשלום מועדף'], phone: c && c['טלפון'], old: true};
    });
    return Object.keys(by).map(function (k) { var r = by[k]; r.bal = dueOf(k); r.prev = r2(r.bal - r.total + paidBy(k, day) + discounts(k, day)); return r; });
  }
  function vPay() {
    var rows = payRows(), f = sub.pay || 'open', day = payBake(), prev = onPrev();
    var wkPaid = 0; D.payments.forEach(function (p) { if (p.bake === day && !isAdj(p)) wkPaid += p.amount; });
    var due = 0, openN = 0; rows.forEach(function (r) { if (r.bal > 0.004) { due += r.bal; openN++; } });
    var byM = {}; D.payments.forEach(function (p) { if (p.bake === day && !isAdj(p)) byM[p.method] = (byM[p.method] || 0) + p.amount; });
    var mtxt = Object.keys(byM).map(function (k) { return k + ' ' + nis(byM[k]); }).join(' · ');
    var pq = norm(sub.pq || '');
    var shown = rows.filter(function (r) { return !pq || norm(r.name).indexOf(pq) >= 0 || (phone9(pq) && phone9(r.phone) === phone9(pq)); }).filter(function (r) { return f === 'all' || (f === 'open' ? r.bal > 0.004 : r.bal <= 0.004); })
      .sort(function (a, b) { return (a.old ? 1 : 0) - (b.old ? 1 : 0) || a.name.localeCompare(b.name, 'he'); });
    var which = D.prev ? '<div class="seg" style="flex:0 1 auto">' + [['', dayLabel(D.bake)], ['prev', dayLabel(D.prev.day) + ' (קודמת)']].map(function (x) {
      return '<button data-a="sub" data-s="pd" data-v="' + x[0] + '" aria-pressed="' + ((x[0] === 'prev') === prev) + '">' + esc(x[1]) + '</button>'; }).join('') + '</div>' : '';
    var html = '<div class="bar"><h1>תשלומים</h1>' + which +
      '<div class="seg" style="flex:0 1 auto">' +
      [['open', 'לא שילמו (' + openN + ')'], ['paid', 'שילמו'], ['all', 'כולם']].map(function (x) { return '<button data-a="sub" data-s="pay" data-v="' + x[0] + '" aria-pressed="' + (f === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div></div>' +
      '<div class="card" style="margin-bottom:16px"><div class="kpis k4"><div><span>' + (prev ? 'נרשם לאפייה הזאת' : 'נכנס השבוע') + '</span><b>' + nis(wkPaid) + '</b><small>' + esc(mtxt || 'עוד לא נרשם תשלום') + '</small></div>' +
      '<div><span>עוד חייבים</span><b>' + nis(due) + '</b><small>' + openN + ' לקוחות</small></div>' +
      '<div><span>' + (prev ? 'הזמנות באפייה הזאת' : 'הזמנות השבוע') + '</span><b>' + nis(money(payList()).rev) + '</b><small>' + payList().length + ' הזמנות</small></div>' +
      '<div><span>זכות אצל לקוחות</span><b>' + nis(-rows.reduce(function (s, r) { return s + Math.min(0, r.bal); }, 0)) + '</b><small>שילמו מראש או ביותר</small></div></div></div>' +
      '<div class="sx" style="margin-bottom:12px"><input class="search" id="pq" type="search" placeholder="חיפוש שם" value="' + esc(sub.pq || '') + '" autocomplete="off">' + (sub.pq ? '<button class="clr" data-a="clearPq" aria-label="ניקוי החיפוש">' + I.x + '</button>' : '') + '</div>' +
      '<div class="card">' + (shown.map(payRow).join('') || '<p class="empty">' + (pq ? 'אין תוצאות ל"' + esc(sub.pq) + '"' : f === 'open' ? 'כולם שילמו 🎉' : 'אין כאן אף אחד') + '</p>') + '</div>' +
      (prev ? '<p class="hint" style="margin-top:12px">האפייה הקודמת נשארת כאן עד המעבר הבא. תשלום שתרשום כאן נרשם לאפייה של ' + esc(dm(day)) + ', וחוב שנשאר פתוח מופיע גם באפייה הנוכחית.</p>' : '') +
      '<p class="hint" style="margin-top:12px">החובות נספרים מאפיית ' + esc(dm(set('מעקב תשלומים מתאריך') || D.bake)) + '. לחיצה על אמצעי תשלום רושמת שהלקוח שילם את כל מה שהוא חייב. "סכום אחר" לתשלום חלקי או עודף.</p>';
    return html;
  }
  function adjText(p) { return isAdj(p) ? (p.amount < 0 ? 'נוסף לחוב ' + nis(-p.amount) : 'ירד מהחוב ' + nis(p.amount)) + (p.note ? ' · ' + esc(p.note) : '') : esc(p.method) + ' ' + nis(p.amount); }
  function payRow(r) {
    var day = payBake();
    var pays = D.payments.filter(function (p) { return p.key === r.key && p.bake === day; });
    var done = r.bal <= 0.004;
    var pref = ['מזומן', 'ביט', 'פייבוקס'];
    if (r.pay && pref.indexOf(r.pay) > 0) pref = [r.pay].concat(pref.filter(function (x) { return x !== r.pay; }));
    var info = r.old ? 'חוב משבועות קודמים' : itemsText(r.orders.reduce(function (a, o) { Object.keys(o.items).forEach(function (b) { a[b] = (a[b] || 0) + o.items[b]; }); return a; }, {}));
    var extra = [];
    if (r.prev > 0.004 && !r.old) extra.push('<span class="tag r">חוב קודם ' + nis(r.prev) + '</span>');
    if (r.prev < -0.004) extra.push('<span class="tag g">זכות ' + nis(-r.prev) + '</span>');
    r.orders.forEach(function (o) { if (o.gift && Object.keys(o.gift).length) extra.push('<span class="tag a">🎁 ' + esc(itemsText(o.gift)) + (o.giftType === 'לחם חינם כפיצוי' ? ' (פיצוי)' : '') + '</span>'); });
    (D.gifts || []).forEach(function (g) {
      if (g.key === r.key && g.type === DISCOUNT && g.bake === day) extra.push('<span class="tag a">פיצוי ' + nis(g.value) + '</span><button class="x" data-a="ungift" data-g="' + esc(g.gid || g.order) + '">ביטול</button>');
    });
    return '<div class="pr ' + (done ? 'done' : '') + '"><div class="top2"><div class="grow"><button class="nm" data-a="cust" data-k="' + esc(r.key) + '">' + esc(r.name) + '</button><span class="oi">' + esc(info) + '</span></div>' +
      '<div style="text-align:left"><div class="amt">' + (done ? (r.bal < -0.004 ? '<span class="tag g">זכות ' + nis(-r.bal) + '</span>' : '<span class="tag g">✓ שולם</span>') : nis(r.bal)) + '</div>' +
      (!r.old && r.bal !== r.total && !done ? '<div class="sm mut">' + (onPrev() ? 'באפייה הזאת ' : 'השבוע ') + nis(r.total) + '</div>' : '') + '</div></div>' +
      (extra.length ? '<div class="paid">' + extra.join('') + '</div>' : '') +
      (pays.length ? '<div class="paid">' + pays.map(function (p) { return '<span class="tag ' + (isAdj(p) ? 'a' : 'g') + '">' + adjText(p) + '</span><button class="x" data-a="unpay" data-p="' + esc(p.pid) + '">ביטול</button>'; }).join(' ') + '</div>' : '') +
      (done ? '' : '<div class="paybtns">' + pref.map(function (m) { return '<button class="b' + (m === r.pay ? ' on' : '') + '" data-a="payNow" data-k="' + esc(r.key) + '" data-m="' + m + '">' + m + '</button>'; }).join('') +
        '<button class="b" data-a="payOther" data-k="' + esc(r.key) + '">סכום אחר</button></div>') +
      '<div class="lnks"><button class="link" data-a="comp" data-k="' + esc(r.key) + '">🎁 פינוק / פיצוי</button>' +
      (r.orders.length ? '<button class="link red" data-a="cancelOrd" data-k="' + esc(r.key) + '">ביטול הזמנה</button>' : '') + '</div></div>';
  }

  // ===== יום אפייה =====
  var PAST = {}; // past bake days, loaded when picked
  function pastOf(d) { return PAST[d] || (D.prev && D.prev.day === d ? D.prev.orders.filter(function (o) { return o.src !== ASIDE; }) : null); }
  function bakeOrders() { return sub.day ? (pastOf(sub.day) || []) : sales(); }
  function pastDays() {
    var ds = (D.stats && D.stats.days || []).map(function (d) { return d.day; }).filter(function (d) { return d < D.bake; });
    return ds.slice(-16).reverse();
  }
  function vBake() {
    var f = sub.bake, day = sub.day || D.bake;
    var pick = '<select class="in" id="daysel" data-a="none" style="width:auto;height:40px;flex:0 1 auto">' +
      '<option value="">' + esc(dayLabel(D.bake)) + ' (הנוכחית)</option>' +
      pastDays().map(function (d) { return '<option value="' + d + '"' + (d === sub.day ? ' selected' : '') + '>' + esc(dayLabel(d)) + '</option>'; }).join('') + '</select>';
    var head = '<div class="bar"><h1>' + esc(dayLabel(day)) + '</h1>' + pick + '<div class="seg" style="flex:0 1 auto">' +
      [['bake', 'אפייה'], ['pack', 'אריזה'], ['route', 'חלוקה']].map(function (x) { return '<button data-a="sub" data-s="bake" data-v="' + x[0] + '" aria-pressed="' + (f === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div></div>';
    if (sub.day && !pastOf(sub.day)) return head + '<p class="loading">טוען את ' + esc(dayLabel(sub.day)) + '…</p>';
    return head + (sub.day ? '<p class="hint" style="margin:-4px 0 12px">יום אפייה קודם, לצפייה בלבד.</p>' : '') + (f === 'pack' ? vPack() : f === 'route' ? vRoute() : vOven());
  }
  function countItems(list) { var o = {}; list.forEach(function (x) { Object.keys(x.items).forEach(function (b) { o[b] = (o[b] || 0) + x.items[b]; }); }); return o; }
  function vOven() {
    var past = !!sub.day, list = bakeOrders(), aside = past ? null : asideOrder();
    var o = countItems(past ? list : D.orders), wb = past ? [] : weekBreads(), sliced = {};
    list.forEach(function (x) { if (x.slice === 'לפרוס') Object.keys(x.items).forEach(function (b) { sliced[b] = (sliced[b] || 0) + x.items[b]; }); });
    var names = wb.map(function (b) { return b.name; });
    Object.keys(o).forEach(function (k) { if (names.indexOf(k) < 0) names.push(k); });
    var tOrd = 0, tStock = 0;
    var rows = names.map(function (n) {
      var m = menuBy(n), q = o[n] || 0, stock = m ? m.stock : 0, a = aside && aside.items[n] || 0; tOrd += q; tStock += Math.max(stock, q);
      var left = stock - q, info = [];
      if (!past) info.push(left > 0 ? 'עוד ' + left + ' לא נמכרו (מלאי ' + stock + ')' : left < 0 ? 'הוזמנו ' + (-left) + ' מעל המלאי' : 'כל המלאי נמכר');
      if (a) info.push(a + ' בצד');
      if (sliced[n]) info.push(sliced[n] + ' לפרוס');
      return '<div class="bake"><b>' + esc(n) + '</b><div class="big">' + q + '</div><small>' + esc(info.join(' · ')) + '</small></div>';
    }).join('');
    return '<div class="grid two"><div class="col"><div class="card"><div class="ch"><h2>' + (past ? 'מה נאפה' : 'כמה לאפות') + '</h2><span class="mut sm">' + (past ? '' : 'הזמנות ובצד') + '</span></div>' + rows +
      '<div class="bake" style="background:#fbf3e6"><b>סה״כ</b><div class="big">' + tOrd + '</div><small>' + Math.ceil(tOrd / 6) + ' סטים של 6' + (past ? '' : ' · עם כל המלאי ' + tStock + ' (' + Math.ceil(tStock / 6) + ' סטים)') + '</small></div></div></div>' +
      '<div class="col"><div class="card"><div class="ch"><h2>לפי איסוף וחלוקה</h2></div>' + groupsSummary(list) + '</div></div></div>';
  }
  function groupsSummary(list) {
    var g = {};
    list.forEach(function (o) { var k = o.delivery || NODEL; var x = g[k] || (g[k] = {n: 0, u: 0}); x.n++; x.u += units(o.items); });
    var ks = Object.keys(g);
    return ks.length ? ks.map(function (k) { return '<div class="row"><div class="grow"><b>' + esc(k) + '</b></div><span class="num">' + g[k].n + ' הזמנות · ' + g[k].u + ' לחמים</span></div>'; }).join('') : '<p class="empty">אין הזמנות.</p>';
  }
  function who(o) { return custName(keyOf(o), o.name) || o.phone || 'בלי שם'; }
  var NODEL = 'לא צוינה החלוקה';
  // a bag per bread goes without saying. A bag with a handle from 3 breads, one for every 5.
  function handles(o) { var n = units(o.items); return n >= 3 ? Math.ceil(n / 5) : 0; }
  function vPack() {
    var by = sub.pack || 'name', list = bakeOrders();
    var seg = '<div class="seg" style="margin-bottom:12px;max-width:320px">' + [['name', 'לפי שם'], ['bread', 'לפי לחם']].map(function (x) {
      return '<button data-a="sub" data-s="pack" data-v="' + x[0] + '" aria-pressed="' + (by === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div>';
    if (by === 'bread') {
      var B = {};
      list.forEach(function (o) { Object.keys(o.items).forEach(function (b) { (B[b] = B[b] || []).push(o); }); });
      var names = Object.keys(B).sort(function (x, y) { return countOf(B[y], y) - countOf(B[x], x); });
      var html2 = names.map(function (b) {
        var l = B[b].sort(function (x, y) { return who(x).localeCompare(who(y), 'he'); });
        return '<div class="grp"><span>' + esc(b) + '</span><span>' + countOf(l, b) + ' לחמים · ' + l.length + ' לקוחות</span></div>' + l.map(function (o) {
          var g = o.gift && o.gift[b];
          return '<div class="row"><div class="grow"><b>' + esc(who(o)) + '</b><small>' + esc(o.delivery || '') + '</small></div>' +
            (g ? '<span class="tag a">🎁 ' + g + '</span>' : '') + (o.slice === 'לפרוס' ? '<span class="tag a">לפרוס</span>' : o.slice ? '<span class="tag">לא לפרוס</span>' : '') +
            '<b class="num" style="font-size:18px;min-width:28px;text-align:center">' + o.items[b] + '</b></div>';
        }).join('');
      }).join('');
      return seg + '<div class="card"><div class="pklist">' + (html2 || '<p class="empty">אין הזמנות לאריזה.</p>') + '</div></div>';
    }
    var groups = {};
    list.forEach(function (o) { (groups[o.delivery || NODEL] = groups[o.delivery || NODEL] || []).push(o); });
    var order = (D.delivery || []).concat(Object.keys(groups).filter(function (k) { return (D.delivery || []).indexOf(k) < 0; }));
    var html = order.filter(function (k) { return groups[k]; }).map(function (k) {
      var l = groups[k].sort(function (a, b) { return who(a).localeCompare(who(b), 'he'); });
      var u = l.reduce(function (s, o) { return s + units(o.items); }, 0);
      var h = l.reduce(function (s, o) { return s + handles(o); }, 0);
      return '<div class="grp"><span>' + esc(k) + '</span><span>' + l.length + ' הזמנות · ' + u + ' לחמים' + (h ? ' · ' + h + ' עם ידית' : '') + '</span></div>' + l.map(function (o) {
        var c = custBy(keyOf(o)), hb = handles(o);
        var note = [o.notes, c && c['הערת מסירה']].filter(Boolean).join(' · ');
        var gift = o.gift && Object.keys(o.gift).length ? '<span class="tag a">🎁 ' + esc(itemsText(o.gift)) + '</span>' : '';
        return '<div class="pk"><div class="nm"><b>' + esc(who(o)) + '</b>' + (o.slice === 'לפרוס' ? '<span class="tag a">לפרוס</span>' : o.slice ? '<span class="tag">לא לפרוס</span>' : '') + gift +
          (hb ? '<span class="tag">' + (hb > 1 ? hb + ' שקיות עם ידית' : 'שקית עם ידית') + '</span>' : '') +
          (c && c['יישוב / כתובת'] ? '<span class="sm mut">' + esc(c['יישוב / כתובת']) + '</span>' : '') + '</div>' +
          '<div class="it">' + esc(itemsText(o.items)) + '</div>' + (note ? '<div class="nt">' + esc(note) + '</div>' : '') + '</div>';
      }).join('');
    }).join('');
    var allH = list.reduce(function (s, o) { return s + handles(o); }, 0);
    return seg + (allH ? '<p class="note" style="margin:0 0 10px">צריך <b>' + (allH > 1 ? allH + ' שקיות עם ידית' : 'שקית אחת עם ידית') + '</b> (לכל הזמנה של 3 לחמים ומעלה, אחת לכל 5).</p>' : '') +
      '<div class="card"><div class="pklist">' + (html || '<p class="empty">אין הזמנות לאריזה.</p>') + '</div></div>';
  }
  function countOf(list, b) { return list.reduce(function (s, o) { return s + (o.items[b] || 0); }, 0); }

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
    return '<div class="bar"><h1>לקוחות</h1><span class="sx"><input class="search" id="q" type="search" placeholder="חיפוש שם או טלפון" value="' + esc(sub.q || '') + '" autocomplete="off">' + (sub.q ? '<button class="clr" data-a="clearQ" aria-label="ניקוי החיפוש">' + I.x + '</button>' : '') + '</span></div>' +
      '<div class="chips" style="margin-bottom:12px">' + chips + '</div>' +
      '<div class="pacts"><button class="b s" data-a="newCust">' + I.plus + ' לקוח חדש</button><button class="b s" data-a="directFor">🍞 מכרתי לחם מחוץ לדף</button></div>' +
      '<div class="card" id="plist">' + (rows || '<p class="empty">לא נמצא.</p>') + '</div>';
  }

  // ===== נתונים =====
  function vStats() {
    var f = sub.stats;
    var head = '<div class="bar"><h1>נתונים</h1><div class="seg" style="flex:0 1 auto">' +
      [['weeks', 'שבועות'], ['months', 'חודשים'], ['people', 'לקוחות'], ['route', 'חלוקה'], ['books', 'לרואה החשבון']].map(function (x) { return '<button data-a="sub" data-s="stats" data-v="' + x[0] + '" aria-pressed="' + (f === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div></div>';
    return head + ({weeks: sWeeks, months: sMonths, people: sPeople, route: sRoute, books: sBooks})[f]();
  }
  // bake days: the saved history, with the current one from the live orders
  function bakeDays() {
    var days = (D.stats && D.stats.days || []).filter(function (d) { return d.day < D.bake; });
    var cur = {day: D.bake, total: 0, units: 0, orders: sales().length, items: {}, cur: true};
    sales().forEach(function (o) { cur.total += o.total; Object.keys(o.items).forEach(function (b) { cur.units += o.items[b]; cur.items[b] = (cur.items[b] || 0) + o.items[b]; }); });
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
        (waLink(d.phone) ? '<a class="b s" href="' + waLink(d.phone) + '" target="_blank" rel="noopener" aria-label="וואטסאפ">' + I.wa + '</a>' : '') +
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
  // deliveries: how long, who takes long, who was late or not there
  function sRoute() {
    var days = routeDays().reverse(), P = {}, rows = [], durs = [], stopsAll = [];
    var pp = function (k) { return P[k] || (P[k] = {key: k, mins: [], n: 0, late: 0, no: 0, nc: 0, why: {}}); };
    days.forEach(function (d) {
      var st = rState(d), n = 0;
      Object.keys(st.by).forEach(function (k) { var e = st.by[k]; if (!e) return; var x = pp(k); if (DONE[e.status]) { x.n++; n++; } if (e.status === 'לא נמסר' || e.status === 'לא הגיע') { x.no++; if (e.reason) x.why[e.reason] = (x.why[e.reason] || 0) + 1; } });
      Object.keys(st.late).forEach(function (k) { pp(k).late++; });
      Object.keys(st.coord).forEach(function (k) { var e = st.coord[k]; if (e.status === 'לא תואם') { var x = pp(k); x.nc++; if (e.reason) x.why[e.reason] = (x.why[e.reason] || 0) + 1; } });
      Object.keys(st.mins).forEach(function (k) { var m = st.mins[k]; if (m != null && m <= 45) { pp(k).mins.push(m); stopsAll.push(m); } });
      var total = st.start && st.end ? mins(st.start, st.end) : null, back = rEvents(d).filter(function (e) { return e.status === 'חזרתי'; }).pop();
      if (total != null) durs.push(total);
      rows.push('<tr><td>' + esc(dayLabel(d, 1)) + '</td><td class="num">' + n + '</td><td class="num">' + (total != null ? dur(total) : '–') + '</td><td class="num">' +
        (Object.keys(st.mins).length ? dur(median(Object.keys(st.mins).map(function (k) { return st.mins[k]; }))) : '–') + '</td><td class="num">' + (back && back.note ? esc(back.note) : '–') + '</td></tr>');
    });
    if (!days.length) return '<div class="card"><p class="empty" style="border:0">עוד אין חלוקות מתועדות. ביום האפייה: יום אפייה › חלוקה, "יצאתי לחלוקה" ואז "מסרתי" ליד כל לקוח.</p></div>';
    var avg = function (a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : 0; };
    var kp = '<div class="card"><div class="kpis k4"><div><span>חלוקות מתועדות</span><b>' + days.length + '</b></div><div><span>חלוקה בממוצע</span><b>' + (durs.length ? dur(avg(durs)) : '–') + '</b></div>' +
      '<div><span>עצירה בדרך כלל</span><b>' + (stopsAll.length ? dur(median(stopsAll)) : '–') + '</b><small>כולל הנסיעה אליה</small></div><div><span>לא נמסרו</span><b>' + Object.keys(P).reduce(function (s, k) { return s + P[k].no; }, 0) + '</b></div></div></div>';
    var tbl = '<div class="card"><div class="ch"><h2>לפי חלוקה</h2></div><div class="scroll"><table class="tbl"><thead><tr><th>יום</th><th>נמסרו</th><th>משך</th><th>לעצירה</th><th>ק״מ</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div></div>';
    var people = Object.keys(P).map(function (k) { return P[k]; });
    var slow = people.filter(function (x) { return x.mins.length; }).sort(function (a, b) { return median(b.mins) - median(a.mins); });
    var sl = slow.map(function (x) { return '<div class="row"><div class="grow"><b>' + esc(custName(x.key)) + '</b><small>' + x.mins.length + ' מדידות</small></div><b class="num">' + dur(median(x.mins)) + '</b></div>'; }).join('');
    var black = people.filter(function (x) { return x.late + x.no + x.nc; }).sort(function (a, b) { return (b.no * 2 + b.nc + b.late) - (a.no * 2 + a.nc + a.late); });
    var bl = black.map(function (x) {
      var why = Object.keys(x.why).map(function (r) { return r + (x.why[r] > 1 ? ' ×' + x.why[r] : ''); }).join(', ');
      return '<div class="row"><div class="grow"><b>' + esc(custName(x.key)) + '</b><small>' + esc(why || ' ') + '</small></div>' +
        (x.no ? '<span class="tag r">לא נמסר ' + x.no + '</span>' : '') + (x.nc ? '<span class="tag r">לא תואם ' + x.nc + '</span>' : '') + (x.late ? '<span class="tag w">התעכב ' + x.late + '</span>' : '') + '</div>';
    }).join('');
    return '<div class="grid">' + kp + '<div class="grid two"><div class="col">' + tbl + '<div class="card"><div class="ch"><h2>הרשימה השחורה 🙂</h2><span class="mut sm">התעכבו, לא תואמו, לא נמסר</span></div>' + (bl || '<p class="empty">כולם היו בבית 🎉</p>') + '</div></div>' +
      '<div class="col"><div class="card"><div class="ch"><h2>מי לוקח הכי הרבה זמן</h2><span class="mut sm">חציון לעצירה</span></div>' + (sl || '<p class="empty">עוד אין מדידות.</p>') +
      '<p class="note">הזמן של עצירה = מהעצירה הקודמת (או מהיציאה מהבית) עד "מסרתי", כולל הנסיעה. מזה מחושבות השעות בהודעות התיאום.</p></div></div></div></div>';
  }
  function sBooks() {
    var vat = pct('מע״מ %', 18), fb = pct('עמלת ביט %', 0.8), fp = pct('עמלת פייבוקס %', 0);
    var M = {};
    D.payments.forEach(function (p) {
      var k = String(p.time).slice(0, 7); if (!/^\d{4}-\d\d$/.test(k) || isAdj(p)) return;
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
  function closeSheet() { if (MAPS.pmap) { MAPS.pmap.m.remove(); MAPS.pmap = null; } var wasPins = S && S.type === 'pins'; S = null; if (wasPins) setTimeout(render, 0); document.getElementById('sheet').innerHTML = ''; document.body.style.overflow = ''; }
  function renderSheet() {
    var el = document.getElementById('sheet');
    if (!S) { el.innerHTML = ''; return; }
    var body = ({order: shOrder, cust: shCust, direct: shDirect, newcust: shNewCust, settings: shSettings, plan: shPlan, amount: shAmount, adj: shAdj, cancel: shCancel, gift: shGift, comp: shComp, give: shGive, rstat: shRstat, pins: shPins})[S.type]();
    var sheet = el.querySelector('.sheet');
    // the sheet slides up once; after that only its inside is updated
    if (!sheet || sheet.getAttribute('data-type') !== S.type) {
      el.innerHTML = '<div class="scrim" data-a="scrim"><div class="sheet" role="dialog" aria-modal="true" data-type="' + S.type + '">' + body + '</div></div>';
    } else patch(sheet, body);
    if (S.top) { var sb = el.querySelector('.sb'); if (sb) sb.scrollTop = 0; S.top = false; }
    if (S.type === 'pins') syncPinsMap();
  }
  function shHead(t, extra) { return '<div class="sh"><h2>' + t + '</h2>' + (extra || '') + '<button class="ib" data-a="close" aria-label="סגירה">' + I.x + '</button></div>'; }
  function opts(name, list, val) { return '<div class="opts">' + list.map(function (x) { var v = x instanceof Array ? x[0] : x, l = x instanceof Array ? x[1] : x; return '<button class="b' + (v === val ? ' on' : '') + '" data-a="opt" data-f="' + name + '" data-v="' + esc(v) + '">' + esc(l) + '</button>'; }).join('') + '</div>'; }

  // --- order form ---
  function orderForm(o, c) {
    return {type: 'order', id: o ? o.id : '', isNew: !o, key: o ? keyOf(o) : c ? c.key : '', name: o ? custName(keyOf(o), o.name) : c ? c['שם'] : '', phone: o ? o.phone : c ? (c['טלפון'] || '') : '',
      items: o ? JSON.parse(JSON.stringify(o.items)) : {}, delivery: o ? o.delivery : (c && (c.last && c.last.delivery || c['איסוף או חלוקה'])) || '',
      slice: o ? o.slice : (c && (c.last && c.last.slice || c['פרוסה'])) || 'לפרוס', pay: o ? o.pay : (c && validPay(c['תשלום מועדף'])) || '',
      notes: o ? o.notes : '', total: o && Math.abs(o.total - orderTotal(o.items, o.gift)) > 0.004 ? String(o.total) : '', q: '', picked: !!(o || c), sure: false,
      gift: o && o.gift ? JSON.parse(JSON.stringify(o.gift)) : {}, giftType: o && o.giftType || 'לחם מתנה'};
  }
  // breads you bake one less of, to bake one more of a bread that ran out (a settings row; never זיתים unless you add it there)
  function donors(n, leftOf) {
    var list = String(set('מורידים מהם כשחסר') || 'זרעים, כוסמין, ספיישל').split(/[,،]/).map(function (x) { x = x.trim(); return x === 'ספיישל' ? special() : matchBread(x, weekBreads()); })
      .filter(function (x, i, a) { return x && x !== n && a.indexOf(x) === i && leftOf(x) > 0; });
    return list.sort(function (a, b) { return leftOf(b) - leftOf(a); });
  }
  function validPay(p) { return ['מזומן', 'ביט', 'פייבוקס', 'טרם החלטתי'].indexOf(p) >= 0 ? p : ''; }
  function shOrder() {
    var s = S, wb = weekBreads(), o = ordered();
    var mine = {}; if (!s.isNew) { var cur = D.orders.filter(function (x) { return x.id === s.id; })[0]; if (cur) mine = cur.items; }
    var names = wb.map(function (b) { return b.name; });
    Object.keys(s.items).forEach(function (k) { if (names.indexOf(k) < 0) names.push(k); });
    var over = [];
    var leftOf = function (n) { var m = menuBy(n); return (m ? m.stock : 0) - (o[n] || 0) + (mine[n] || 0) - (s.items[n] || 0); };
    var breads = names.map(function (n) {
      var m = menuBy(n), q = s.items[n] || 0, left = leftOf(n);
      if (q && left < 0) over.push(n);
      var swap = '';
      if (q && left < 0 && m) { // bake one more of it, one less of a bread that has the most left
        var ds = donors(n, leftOf), pick = ds.indexOf(s.donor && s.donor[n]) >= 0 ? s.donor[n] : ds[0];
        if (pick) swap = '<div class="swap"><button class="b s p" data-a="swapStock" data-n="' + esc(n) + '" data-y="' + esc(pick) + '">לאפות עוד ' + esc(n) + ' במקום ' + esc(pick) + '</button>' +
          (ds.length > 1 ? '<span class="sm mut">או במקום ' + ds.filter(function (d) { return d !== pick; }).map(function (d) { return '<button class="link" data-a="donor" data-n="' + esc(n) + '" data-y="' + esc(d) + '">' + esc(d) + '</button>'; }).join(' · ') + '</span>' : '') + '</div>';
      }
      var g = Math.min(s.gift[n] || 0, q);
      return '<div><div class="grow"><b>' + esc(n) + '</b><small>' + (m ? nis(m.price) + ' · ' : '') + (left >= 0 ? 'נשארו ' + left : 'מעל המלאי ב־' + (-left)) + '</small>' +
        (q ? '<button class="link" data-a="giftq" data-n="' + esc(n) + '" style="font-size:13px">' + (g ? '🎁 ' + g + ' פינוק' + (g < q ? ' · עוד' : ' · ביטול') : '🎁 לסמן כפינוק') + '</button>' : '') + '</div>' +
        '<div class="stp big"><button data-a="qty" data-n="' + esc(n) + '" data-d="1" aria-label="עוד">+</button><output>' + q + '</output><button data-a="qty" data-n="' + esc(n) + '" data-d="-1"' + (q ? '' : ' disabled') + ' aria-label="פחות">−</button></div></div>' + swap;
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
    var auto = orderTotal(s.items, s.gift);
    var hasGift = Object.keys(s.gift).some(function (k) { return Math.min(s.gift[k], s.items[k] || 0) > 0; });
    return shHead(s.isNew ? 'הזמנה חדשה' : 'עריכת הזמנה') + '<div class="sb">' +
      '<div class="f"><span class="lb">לקוח</span>' + who + '</div>' +
      (s.picked ? '<div class="f"><label for="ophone">טלפון</label><input class="in" id="ophone" data-f="phone" type="tel" inputmode="tel" value="' + esc(s.phone) + '" dir="ltr" style="text-align:right"></div>' : '') +
      '<div class="f"><span class="lb">לחמים</span><div class="bl">' + breads + '</div>' + (over.length ? '<p class="warnt">אין מספיק ' + esc(over.join(', ')) + ' במלאי. אפשר לאפות עוד במקום לחם אחר, או לשמור בכל זאת מעל המלאי.</p>' : '') + '</div>' +
      (hasGift ? '<div class="f"><span class="lb">הפינוק הוא</span>' + opts('giftType', ['לחם מתנה', 'לחם חינם כפיצוי'], s.giftType) + '<p class="hint">לחם פינוק יורד מהמלאי, לא נכנס לסכום, ונרשם בלשונית "פינוקים".</p></div>' : '') +
      '<div class="f"><span class="lb">איסוף או חלוקה</span>' + opts('delivery', D.delivery || [], s.delivery) + '</div>' +
      '<div class="f"><span class="lb">פרוסה</span>' + opts('slice', ['לפרוס', 'לא לפרוס'], s.slice) + '</div>' +
      '<div class="f"><span class="lb">תשלום</span>' + opts('pay', ['מזומן', 'ביט', 'פייבוקס', 'טרם החלטתי'], s.pay) + '</div>' +
      '<div class="f"><label for="onotes">הערה</label><textarea class="in" id="onotes" data-f="notes" rows="2">' + esc(s.notes) + '</textarea></div>' +
      '<div class="f"><label for="ototal">סכום</label><input class="in" id="ototal" data-f="total" inputmode="decimal" placeholder="' + auto + ' (לפי המחירון)" value="' + esc(s.total) + '"><p class="hint">משאירים ריק כדי לחשב לפי המחירון (' + nis(auto) + ').</p></div>' +
      '</div><div class="sf">' + (s.isNew ? '' : '<button class="b d' + (s.sure ? ' sure' : '') + '" data-a="delOrder">' + (s.sure ? 'בטוח? למחוק' : 'מחיקה') + '</button>') +
      '<button class="b p" data-a="saveOrder"' + (s.picked && units(s.items) ? '' : ' disabled') + '>' + (s.isNew ? 'שמירה · ' : 'עדכון · ') + nis(s.total !== '' ? Number(s.total) || 0 : auto) + '</button></div>';
  }

  // --- customer card: order history and breads, folded so a big customer does not fill the screen ---
  function histBox(c) {
    var h = histOf(c.key), raw = HIST[c.key];
    if (!h) {
      var msg = raw && raw.err ? 'אין חיבור. <button class="link" data-a="histRetry" data-k="' + esc(c.key) + '">לנסות שוב</button>' : 'טוען…';
      return '<p class="hint" style="margin:0">היסטוריית הזמנות: ' + msg + '</p>';
    }
    var all = S.histAll, list = all ? h.orders : h.orders.slice(0, 10);
    var rows = list.map(function (o) {
      var dir = o.src === DIRECT;
      return '<div><div class="grow"><b>' + esc(dm(o.day) + '.' + String(o.day).slice(2, 4)) + ' · ' + esc(o.items) + '</b><small>' +
        esc([nis(o.total), o.src + (o.shared ? ' (משותף)' : ''), o.note].filter(Boolean).join(' · ')) + '</small></div>' +
        (dir ? '<button class="link" data-a="editDirect" data-id="' + esc(o.id) + '">עריכה</button>' : '') + '</div>';
    }).join('');
    var bs = Object.keys(h.breads).filter(function (b) { return h.breads[b] > 0.04; }).sort(function (a, b) { return h.breads[b] - h.breads[a]; });
    var max = bs.length ? h.breads[bs[0]] : 1, tot = bs.reduce(function (t, b) { return t + h.breads[b]; }, 0);
    var bars = bs.map(function (b) {
      var v = Math.round(h.breads[b] * 10) / 10;
      return '<div class="hb"><span>' + esc(b) + '</span><span class="tr"><i style="width:' + (h.breads[b] / max * 100) + '%"></i></span><b class="num">' + v + '</b><span class="d mut">' + Math.round(h.breads[b] / (tot || 1) * 100) + '%</span></div>';
    }).join('');
    var last = h.orders[0];
    return '<details class="more" data-key="hist"><summary>היסטוריית הזמנות · ' + h.orders.length + '</summary><div>' +
      (rows ? '<div class="bl">' + rows + '</div>' : '<p class="hint" style="margin:0">עוד אין הזמנות.</p>') +
      (!all && h.orders.length > 10 ? '<button class="link" data-a="histAll">להציג את כל ' + h.orders.length + ' ההזמנות</button>' : '') + '</div></details>' +
      (bars ? '<details class="more" data-key="breads"><summary>הלחמים שלו · ' + Math.round(tot) + '</summary><div style="padding:0 0 14px;gap:2px">' + bars +
        (last ? '<p class="hint" style="margin:6px 16px 0">הלחם האחרון: ' + esc(last.items) + ' (' + esc(dm(last.day)) + ')</p>' : '') + '</div></details>' : '');
  }

  // --- bread sold outside the order page ---
  function directForm(x, key) {
    return {type: 'direct', id: x ? x.id : '', isNew: !x, key: x ? x.key : key || '', q: '', day: x ? x.day : ymd(new Date()),
      items: x ? JSON.parse(JSON.stringify(x.items)) : {}, total: x ? String(x.total) : '', paid: 'מזומן', note: x ? x.note || '' : '', sure: false, back: S};
  }
  function shDirect() {
    var s = S, from = D.track || set('מעקב תשלומים מתאריך') || D.bake, old = s.day < from;
    var who;
    if (s.key) {
      var c = custBy(s.key);
      who = '<div class="picked"><div class="grow"><b>' + esc(custName(s.key)) + '</b><small>' + esc(c ? [c['סטטוס'], c['טלפון']].filter(Boolean).join(' · ') : 'לקוח חדש') + '</small></div>' +
        (s.isNew && !s.fixed ? '<button class="link" data-a="dunpick">החלפה</button>' : '') + '</div>';
    } else {
      var qq = norm(s.q), sug = '';
      if (qq) {
        var found = D.customers.filter(function (x) { return x['סטטוס'] !== 'אוחד או נמחק' && (norm(x['שם']).indexOf(qq) >= 0 || norm(x['שמות נוספים']).indexOf(qq) >= 0 || (digits(qq).length >= 3 && digits(x['טלפון']).indexOf(digits(qq)) >= 0)); })
          .sort(function (a, b) { return (+b['הזמנות'] || 0) - (+a['הזמנות'] || 0); }).slice(0, 6);
        sug = '<div class="sug">' + found.map(function (x) { return '<button data-a="dpick" data-k="' + esc(x.key) + '"><span>' + esc(x['שם']) + '</span><small class="mut">' + esc(x['טלפון'] || x['סטטוס'] || '') + '</small></button>'; }).join('') +
          '<button data-a="newCust" data-q="' + esc(s.q) + '"><span>לקוח חדש: <b>' + esc(s.q) + '</b></span></button></div>';
      }
      who = '<input class="in" id="dq" placeholder="שם או טלפון" value="' + esc(s.q) + '" autocomplete="off">' + sug;
    }
    var names = weekBreads().map(function (m) { return m.name; });
    D.menu.forEach(function (m) { if (names.indexOf(m.name) < 0 && (m.inMenu || s.items[m.name])) names.push(m.name); });
    Object.keys(s.items).forEach(function (k) { if (names.indexOf(k) < 0) names.push(k); });
    var more = D.menu.filter(function (m) { return names.indexOf(m.name) < 0; });
    var row = function (n) {
      var q = s.items[n] || 0, m = menuBy(n);
      return '<div><div class="grow"><b>' + esc(n) + '</b>' + (m ? '<small>' + nis(m.price) + '</small>' : '') + '</div><div class="stp big"><button data-a="dqty" data-n="' + esc(n) + '" data-d="1" aria-label="עוד">+</button><output>' + q + '</output><button data-a="dqty" data-n="' + esc(n) + '" data-d="-1"' + (q ? '' : ' disabled') + ' aria-label="פחות">−</button></div></div>';
    };
    var auto = orderTotal(s.items), tot = s.total !== '' ? Number(String(s.total).replace(/[^\d.]/g, '')) || 0 : auto;
    return shHead(s.isNew ? 'מכירה מחוץ לדף' : 'עריכת מכירה ישירה') + '<div class="sb">' +
      '<div class="f"><span class="lb">למי</span>' + who + '</div>' +
      '<div class="f"><label for="dday">מתי</label><input class="in" id="dday" type="date" data-f="day" value="' + esc(s.day) + '" max="' + ymd(new Date()) + '"></div>' +
      '<div class="f"><span class="lb">לחמים</span><div class="bl">' + names.map(row).join('') + '</div>' +
        (more.length ? '<details class="more" style="margin-top:8px"><summary>עוד לחמים</summary><div style="padding:0"><div class="bl" style="border:0;border-top:1px solid var(--ln);border-radius:0">' + more.map(function (m) { return row(m.name); }).join('') + '</div></div></details>' : '') + '</div>' +
      '<div class="f"><label for="dtotal">סכום</label><input class="in" id="dtotal" data-f="total" inputmode="decimal" placeholder="' + auto + ' (לפי המחירון)" value="' + esc(s.total) + '"><p class="hint">ריק = לפי המחירון (' + nis(auto) + '). אפשר לכתוב 0 אם זה היה במתנה.</p></div>' +
      (s.isNew && tot > 0 ? '<div class="f"><span class="lb">שילם?</span>' + (old ? '<p class="hint" style="margin:0">לפני ' + esc(dm(from)) + ' (תחילת מעקב התשלומים), אז נחשב כמשולם.</p>' :
        opts('dpaid', [['מזומן', 'שילם במזומן'], ['ביט', 'שילם בביט'], ['פייבוקס', 'בפייבוקס'], ['', 'עוד לא']], s.paid) + (s.paid ? '' : '<p class="hint">נכנס לחוב שלו.</p>')) + '</div>' : '') +
      '<div class="f"><label for="dnote">הערה</label><input class="in" id="dnote" data-f="note" value="' + esc(s.note) + '" placeholder="למשל: קנה בבית, בשוק"></div>' +
      '<p class="hint">נספר אצל הלקוח (הזמנות, לחמים אהובים, סה״כ) ובנתונים. לא יורד מהמלאי של הדף ולא נכנס לרשימת האריזה.</p>' +
      '</div><div class="sf">' + (s.isNew ? '' : '<button class="b d' + (s.sure ? ' sure' : '') + '" data-a="delDirect">' + (s.sure ? 'בטוח? למחוק' : 'מחיקה') + '</button>') +
      '<button class="b p" data-a="saveDirect"' + (s.key && units(s.items) && s.day ? '' : ' disabled') + '>שמירה · ' + nis(tot) + '</button></div>';
  }

  // --- a customer added by hand ---
  function shNewCust() {
    var s = S, p9 = phone9(s.phone), dup = p9 && custBy(p9);
    return shHead('לקוח חדש') + '<div class="sb">' +
      '<div class="f"><label for="nname">שם</label><input class="in" id="nname" data-f="name" value="' + esc(s.name) + '" placeholder="שם ושם משפחה"></div>' +
      '<div class="f"><label for="nphone">טלפון</label><input class="in" id="nphone" data-f="phone" type="tel" inputmode="tel" dir="ltr" style="text-align:right" value="' + esc(s.phone) + '" placeholder="05X-XXXXXXX">' +
        (dup ? '<p class="warnt">המספר הזה כבר של ' + esc(dup['שם']) + '. <button class="link" data-a="cust" data-k="' + esc(dup.key) + '">לפתוח את הכרטיס שלו</button></p>' :
          s.phone && !p9 ? '<p class="warnt">זה לא נראה כמו מספר נייד</p>' : '<p class="hint">הזמנות מהמספר הזה יתחברו ללקוח לבד. אפשר גם בלי טלפון.</p>') + '</div>' +
      '<div class="f"><label for="naddr">כתובת</label><input class="in" id="naddr" data-f="addr" value="' + esc(s.addr) + '" placeholder="יישוב, רחוב ומספר"></div>' +
      '<div class="f"><label for="nnotes">הערות</label><textarea class="in" id="nnotes" data-f="notes" rows="2">' + esc(s.notes) + '</textarea></div>' +
      '</div><div class="sf"><button class="b p" data-a="saveNewCust"' + (String(s.name).trim() && !dup && (!s.phone || p9) ? '' : ' disabled') + '>הוספה</button></div>';
  }

  // --- customer card ---
  function shCust() {
    var c = custBy(S.key) || {key: S.key, 'שם': S.key.replace(/^שם:/, '')};
    var e = S.edit;
    var b = balance(c.key), wa = waLink(c['טלפון']), tel = telLink(c['טלפון']), addr = e['יישוב / כתובת'];
    var pin = ll(c['מיקום']), map = pin ? 'https://www.google.com/maps/search/?api=1&query=' + pin.join(',') : addr ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(addr) : '';
    var pays = D.payments.filter(function (p) { return p.key === c.key; }).slice(-6).reverse();
    var gifts = (D.gifts || []).filter(function (g) { return g.key === c.key; }).slice(-4).reverse();
    var fact = function (l, v, w) { return v === undefined || v === '' ? '' : '<div' + (w ? ' class="w2"' : '') + '><span>' + l + '</span><b>' + esc(v) + '</b></div>'; };
    var stdRaw = String(e['לחם קבוע'] || ''), std = parseItems(stdRaw.split(';')[0]), wb = weekBreads().concat([{name: 'ספיישל'}]);
    var stdRows = wb.filter(function (m) { return m.name !== special(); }).map(function (m) {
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
      '<div class="facts">' + fact('קנה בסה״כ', nis(bought(c))) + fact('שילם בסה״כ', nis(paidAll(c))) + '</div>' +
      '<div><button class="adjb" data-a="adjust" data-k="' + esc(c.key) + '">תיקון יתרה</button></div>' +
      (thisWeek.length ? '<div class="bl">' + thisWeek.map(function (o) { return '<div><div class="grow"><b>השבוע: ' + esc(itemsText(o.items)) + '</b><small>' + esc([o.delivery, o.slice, o.pay].filter(Boolean).join(' · ')) + '</small></div><button class="link" data-a="editOrder" data-id="' + esc(o.id) + '">עריכה</button></div>'; }).join('') + '</div>'
        : '<button class="b p" data-a="orderFor" data-k="' + esc(c.key) + '">' + I.plus + ' הזמנה לאפייה הזאת</button>') +
      '<button class="b" data-a="directFor" data-k="' + esc(c.key) + '">🍞 מכרתי לו לחם (מחוץ לדף)</button>' +
      histBox(c) +
      '<div class="f"><label for="cname">שם</label><input class="in" id="cname" data-e="שם" value="' + esc(e['שם']) + '"></div>' +
      '<div class="f"><label for="cphone">טלפון</label><input class="in" id="cphone" data-e="טלפון" type="tel" inputmode="tel" dir="ltr" style="text-align:right" value="' + esc(e['טלפון']) + '" placeholder="05X-XXXXXXX">' +
        (e['טלפון'] && !phone9(e['טלפון']) ? '<p class="warnt">זה לא נראה כמו מספר נייד</p>' : '<p class="hint">הזמנות עם המספר הזה יתחברו ללקוח הזה.</p>') + '</div>' +
      '<div class="f"><label for="caddr">כתובת</label><input class="in" id="caddr" data-e="יישוב / כתובת" value="' + esc(e['יישוב / כתובת']) + '" placeholder="יישוב, רחוב ומספר"></div>' +
      '<div class="f"><span class="lb">מיקום במפה</span><div class="bl"><div><div class="grow">' + (pin ? '✓ מסומן' + (routeNo(c) ? '<small>מספר ' + routeNo(c) + ' בסדר החלוקה</small>' : '') : 'לא מסומן') + '</div>' +
        '<button class="b s' + (pin ? '' : ' p') + '" data-a="pins" data-k="' + esc(c.key) + '">' + (pin ? 'להזיז' : 'לסמן במפה') + '</button></div></div></div>' +
      '<div class="f"><span class="lb">מסירה</span>' + opts('how', [['', 'ברכב'], ['רגלית', 'רגלית תמיד'], ['לפעמים רגלית', 'לפעמים רגלית'], ['איסוף', 'אוסף בעצמו']], e['מסירה'] || '') +
        '<p class="hint">רגלית תמיד = לא בסבב הרכב, ברשימה נפרדת. לפעמים רגלית = בסבב, עם כפתור "רגלית" ליד השם. אוסף בעצמו = כשההזמנה לא אומרת אחרת.</p></div>' +
      '<div class="f"><label for="cdel">הערת מסירה</label><input class="in" id="cdel" data-e="הערת מסירה" value="' + esc(e['הערת מסירה']) + '" placeholder="למשל: להשאיר ליד הדלת"></div>' +
      '<div class="f"><label for="cnotes">הערות</label><textarea class="in" id="cnotes" data-e="הערות" rows="2">' + esc(e['הערות']) + '</textarea></div>' +
      '<div class="f"><span class="lb">שמירה לפני פתיחת הדף</span>' + opts('reserve', [['לא', 'לא'], ['שומר תמיד', 'בלי לשאול'], ['שואל קודם', 'שואל'], ['שואל בלי ספיישל', 'שואל, בלי ספיישל']], e['שמירה קבועה'] || 'לא') +
      (REG[e['שמירה קבועה']] ? '<span class="lb" style="margin-top:6px">לחם קבוע</span><div class="bl">' + stdRows + '</div>' +
        '<p class="hint">' + (stdRaw ? 'שומר: ' + esc(stdRaw) + '. ' : 'ריק = מה שהזמין הכי הרבה ב־6 ההזמנות האחרונות' + (units(usual(c)) ? ' (' + esc(itemsText(usual(c))) + ')' : '') + '. ') +
        '"ספיישל" = הספיישל של אותו שבוע. לשבוע עם ספיישל מסוים כותבים בגיליון, למשל: 2 כוסמין; אם הספיישל צימוקים אגוזים: 1 כוסמין, 1 צימוקים אגוזים</p>' : '') + '</div>' +
      '<div class="f"><label for="cbd">יום הולדת</label><input class="in" id="cbd" data-e="יום הולדת" value="' + esc(e['יום הולדת']) + '" placeholder="למשל 14.3"></div>' +
      '<div class="facts">' + fact('טלפון', c['טלפון']) + fact('לקוח מאז', c['לקוח מאז'] && dm(c['לקוח מאז']) + '.' + String(c['לקוח מאז']).slice(2, 4)) +
      fact('הזמנות', c['הזמנות']) + fact('לחמים', c['לחמים']) + fact('סה״כ קנה', c['סה״כ ₪'] && nis(c['סה״כ ₪'])) + fact('ממוצע להזמנה', c['ממוצע להזמנה'] && nis(c['ממוצע להזמנה'])) +
      fact('הזמנה אחרונה', c['הזמנה אחרונה'] && dayLabel(c['הזמנה אחרונה'], 1) + (ago(c['ימים מאז']) ? ' (' + ago(c['ימים מאז']) + ')' : '')) + fact('מזמין כל', c['כל כמה שבועות'] && c['כל כמה שבועות'] + ' שבועות') +
      fact('הכי אוהב', [c['מועדף 1'], c['מועדף 2'], c['מועדף 3']].filter(Boolean).join(' · '), 1) +
      fact('איסוף או חלוקה', c['איסוף או חלוקה']) + fact('פרוסה', c['פרוסה']) + fact('משלם בדרך כלל', c['תשלום מועדף']) + fact('מכשיר', c['מכשיר']) +
      fact('שמות נוספים', c['שמות נוספים'], 1) + fact('פינוקים', c['פינוקים'] && c['פינוקים'] + ' (' + nis(c['שווי פינוקים ₪']) + ')') + fact('איך הגיע', c['איך הגיע אלינו'] || c['הגיע מ']) + '</div>' +
      (pays.length ? '<div class="f"><span class="lb">תשלומים ותיקונים אחרונים</span><div class="bl">' + pays.map(function (p) { return '<div><div class="grow">' + adjText(p) + '<small>' + esc(String(p.time).slice(0, 10)) + ' · לאפיית ' + esc(dm(p.bake)) + '</small></div><button class="x" data-a="unpay" data-p="' + esc(p.pid) + '">ביטול</button></div>'; }).join('') + '</div></div>' : '') +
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
      var id = 'st' + Math.abs(hash(k)), val = v[k] || (k === 'מורידים מהם כשחסר' ? 'זרעים, כוסמין, ספיישל' : '');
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
    return shHead('הגדרות') + '<div class="sb">' + plansBox() +
      '<div class="f"><span class="lb">מצב הדף</span>' + opts('mode', ['אוטומטי', 'פתוח', 'סגור'], v['מצב'] || 'אוטומטי') + '<p class="hint">אוטומטי = נפתח ונסגר לפי השעות שלמטה.</p></div>' +
      SET_FIELDS.map(function (f) { return inp(f[0], f[1], f[2]); }).join('') +
      '<div class="f"><span class="lb">ספיישל השבוע</span>' + opts('special', ['בלי ספיישל'].concat(sp.map(function (m) { return m.name; })), v['ספיישל השבוע'] || 'בלי ספיישל') + '</div>' +
      '<details class="more"><summary>לחמים: מחיר, עלות ותפריט</summary><div>' + menuRows + '<p class="hint">עלות = חומרי גלם ושקית לכיכר, בלי מע״מ. את הכמות לאפייה משנים במסך השבוע.</p>' +
        inp('מורידים מהם כשחסר', 'text', 'כשלחם נגמר ומוסיפים אותו להזמנה, אופים עוד אחד במקום אחד מאלה (ממה שנשאר הכי הרבה). "ספיישל" = הספיישל של השבוע.') + '</div></details>' +
      '<details class="more"><summary>הודעות כשהדף סגור</summary><div>' + inp('הודעה לפני פתיחה', 'area', 'השורה הראשונה היא הכותרת. אפשר לכתוב {פתיחה} או {אפייה}.') + inp('הודעה אחרי סגירה', 'area') + inp('הודעה כשהכול נמכר', 'area') + '</div></details>' +
      '<details class="more"><summary>הודעות חלוקה</summary><div>' + inp('הודעת תיאום', 'area', 'ריק = "' + MSG_DEF['תיאום'] + '". {שעה} = השעה המשוערת, {שם} = השם הפרטי.') +
        inp('הודעה בדרך', 'area', 'ריק = "' + MSG_DEF['בדרך'] + '".') + '</div></details>' +
      '<details class="more"><summary>תשלום וקשר</summary><div>' + inp('קישור ביט', 'ltr') + inp('מספר ביט', 'ltr') + inp('קישור פייבוקס', 'ltr') + inp('וואטסאפ', 'ltr') + '</div></details>' +
      '<details class="more"><summary>מע״מ, עמלות ומעקב חובות</summary><div>' + inp('מע״מ %', 'num') + inp('עמלת ביט %', 'num') + inp('עמלת פייבוקס %', 'num', 'חשבון פרטי: 0.') + inp('מעקב תשלומים מתאריך', 'date', 'הזמנות לפני התאריך הזה לא נספרות כחוב.') + '</div></details>' +
      '<p class="hint">לצאת מהאפליקציה במכשיר הזה: <button class="link" data-a="logout">התנתקות</button></p>' +
      '</div><div class="sf"><button class="b p" data-a="saveSettings"' + (S.dirty ? '' : ' disabled') + '>' + (S.dirty ? 'שמירה' : 'אין שינויים') + '</button></div>';
  }
  // --- bakes planned ahead ---
  function plans() { return (D.plans || []).slice().sort(function (a, b) { return a.bake < b.bake ? -1 : 1; }); }
  function plansBox() {
    var list = plans(), next = list.filter(function (p) { return p.bake > D.bake; })[0];
    var rows = list.map(function (p) {
      var st = units(p.stock), as = units(p.aside);
      return '<div class="row"><div class="grow"><b>' + esc(dayLabel(p.bake)) + '</b><small>' +
        esc((pdate(p.opens) ? 'נפתח ' + when(pdate(p.opens)).replace(/^ביום /, '') : 'בלי שעת פתיחה') + ' · ' + st + ' לחמים' + (p.special ? ' · ' + p.special : '') + (as ? ' · ' + as + ' בצד' : '')) + '</small></div>' +
        '<button class="b s" data-a="editPlan" data-id="' + esc(p.id) + '">עריכה</button></div>';
    }).join('');
    var adv = next ? (S.advSure
      ? '<div class="paybtns"><button class="b p" data-a="advance">כן, לעבור עכשיו ל' + esc(dayLabel(next.bake)) + '</button><button class="b" data-a="advNo">לא</button></div><p class="hint">האפייה של ' + esc(dm(D.bake)) + ' עוברת ל"קודמת": ההזמנות והתשלומים שלה נשארים בתשלומים וביום אפייה.</p>'
      : '<button class="link" data-a="advance">לעבור עכשיו ל' + esc(dayLabel(next.bake)) + '</button>') : '';
    return '<div class="f"><span class="lb">אפיות הבאות</span>' + (rows ? '<div>' + rows + '</div>' : '<p class="hint" style="margin:0">עוד לא תכננת אפייה הבאה.</p>') +
      '<div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:8px"><button class="b s" data-a="newPlan">+ לתכנן אפייה</button>' + adv + '</div>' +
      '<p class="hint">ביום שאחרי האפייה הנוכחית, מחצות, האפייה הקרובה נכנסת לבד: תאריכים, ספיישל, מלאי ולחמים בצד. השעות והמלאי של השבוע הנוכחי משתנים כאן למטה ובמסך השבוע.</p></div>';
  }
  function planForm(p) {
    var last = plans().slice(-1)[0], a = asideOrder();
    if (p) return {type: 'plan', p: JSON.parse(JSON.stringify(p)), isNew: false, back: S};
    var base = last || {bake: D.bake, opens: set('פתיחה'), closes: set('סגירה'), special: set('ספיישל השבוע'), stock: {}, aside: a ? a.items : {}};
    var stock = {};
    if (last) stock = JSON.parse(JSON.stringify(last.stock));
    else weekBreads().forEach(function (m) { stock[m.name] = m.stock; });
    return {type: 'plan', isNew: true, back: S, p: {id: nid('n'), bake: addDays(base.bake, 7), opens: base.opens ? addDays(base.opens, 7) : '', closes: base.closes ? addDays(base.closes, 7) : '',
      special: base.special || '', stock: stock, aside: JSON.parse(JSON.stringify(base.aside || {}))}};
  }
  function planBreads(p) {
    return D.menu.filter(function (m) { return m.type === 'ספיישל' ? m.name === p.special : m.inMenu || p.stock[m.name]; });
  }
  function shPlan() {
    var p = S.p, sp = D.menu.filter(function (m) { return m.type === 'ספיישל'; });
    var clash = p.bake <= D.bake ? 'התאריך צריך להיות אחרי האפייה הנוכחית (' + dm(D.bake) + ').' :
      plans().some(function (x) { return x.bake === p.bake && x.id !== p.id; }) ? 'כבר יש אפייה מתוכננת בתאריך הזה.' : '';
    var rows = planBreads(p).map(function (m) {
      var q = p.stock[m.name] || 0, a = p.aside[m.name] || 0;
      return '<div class="br" style="grid-template-columns:minmax(0,1fr) auto auto"><div class="n">' + esc(m.name) + '</div>' +
        '<div class="stp"><button data-a="pq" data-f="stock" data-n="' + esc(m.name) + '" data-d="1" aria-label="עוד אחד">+</button><output>' + q + '</output>' +
        '<button data-a="pq" data-f="stock" data-n="' + esc(m.name) + '" data-d="-1"' + (q ? '' : ' disabled') + ' aria-label="אחד פחות">−</button></div>' +
        '<div class="stp"><button data-a="pq" data-f="aside" data-n="' + esc(m.name) + '" data-d="1" aria-label="עוד אחד בצד">+</button><output>' + a + '</output>' +
        '<button data-a="pq" data-f="aside" data-n="' + esc(m.name) + '" data-d="-1"' + (a ? '' : ' disabled') + ' aria-label="אחד פחות בצד">−</button></div></div>';
    }).join('');
    return shHead(S.isNew ? 'אפייה הבאה' : 'אפייה מתוכננת') + '<div class="sb">' +
      '<div class="f"><label for="pbake">תאריך אפייה</label><input class="in" type="date" id="pbake" data-p="bake" value="' + esc(p.bake) + '">' + (clash ? '<p class="hint" style="color:var(--bad,#a33)">' + esc(clash) + '</p>' : '') + '</div>' +
      '<div class="f"><label for="popen">הדף נפתח</label><input class="in" type="datetime-local" id="popen" data-p="opens" value="' + esc(String(p.opens).replace(' ', 'T').slice(0, 16)) + '"></div>' +
      '<div class="f"><label for="pclose">הדף נסגר</label><input class="in" type="datetime-local" id="pclose" data-p="closes" value="' + esc(String(p.closes).replace(' ', 'T').slice(0, 16)) + '"></div>' +
      '<div class="f"><span class="lb">ספיישל</span>' + opts('pspecial', ['בלי ספיישל'].concat(sp.map(function (m) { return m.name; })), p.special || 'בלי ספיישל') + '</div>' +
      '<div class="f"><div class="br" style="grid-template-columns:minmax(0,1fr) auto auto;border:0;padding-bottom:0"><span class="lb">לחם</span><span class="lb" style="width:116px;text-align:center">כמה לאפות</span><span class="lb" style="width:116px;text-align:center">מזה בצד</span></div>' + rows +
      '<p class="hint">בצד = לחמים שאתה שומר מראש (למשל לקבועים). הם יורדים מהמלאי בדף, ותוכל לתת אותם ללקוח מהמסך של השבוע.</p></div>' +
      (S.isNew ? '' : '<p class="hint">' + (S.sure ? '<button class="link" data-a="delPlan" style="color:var(--bad,#a33)">כן, למחוק את האפייה הזאת</button>' : '<button class="link" data-a="delPlan">מחיקת האפייה המתוכננת</button>') + '</p>') +
      '</div><div class="sf"><button class="b p" data-a="savePlan"' + (clash || !p.bake ? ' disabled' : '') + '>' + (S.isNew ? 'הוספה' : 'שמירה') + '</button></div>';
  }
  // the nearest planned bake becomes the current one (on the server the same happens by itself after midnight)
  function advanceLocal(p) {
    var from = D.track || set('מעקב תשלומים מתאריך') || D.bake;
    if (D.bake >= from) sales().forEach(function (o) { var k = keyOf(o); D.charged[k] = r2((D.charged[k] || 0) + o.total); });
    D.prev = {day: D.bake, orders: D.orders.slice()};
    D.bake = p.bake; D.bakeLabel = dayLabel(p.bake);
    D.settings['תאריך אפייה'] = p.bake; D.settings['פתיחה'] = p.opens; D.settings['סגירה'] = p.closes; D.settings['ספיישל השבוע'] = p.special; D.settings['מצב'] = 'אוטומטי';
    Object.keys(p.stock).forEach(function (b) { var m = menuBy(b); if (m) m.stock = p.stock[b]; });
    D.orders = [];
    if (units(p.aside)) D.orders.push({id: nid('s'), time: ymdhm(new Date()) + ':00', name: ASIDE, phone: '', delivery: '', slice: '', pay: '', notes: '', total: 0, items: JSON.parse(JSON.stringify(p.aside)), units: units(p.aside), src: ASIDE, key: '', gift: {}});
    D.drafts = [];
    D.plans = (D.plans || []).filter(function (x) { return x.id !== p.id; });
  }
  function hash(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }

  // --- cancel an order from the payments tab, with a reason kept in the customer's notes ---
  function shCancel() {
    var s = S, os = payList().filter(function (o) { return keyOf(o) === s.key; });
    var pick = os.length > 1 ? '<div class="f"><span class="lb">איזו הזמנה</span>' + opts('id', os.map(function (o) { return [o.id, itemsText(o.items) + ' · ' + nis(o.total)]; }), s.id) + '</div>'
      : os.length ? '<div class="bl"><div><div class="grow"><b>' + esc(itemsText(os[0].items)) + '</b><small>' + esc([o0(os).delivery, nis(os[0].total)].filter(Boolean).join(' · ')) + '</small></div></div></div>' : '';
    var paid = paidBy(s.key, payBake()) > 0.004;
    return shHead('ביטול הזמנה · ' + esc(custName(s.key))) + '<div class="sb">' + pick +
      '<div class="f"><label for="cwhy">סיבה</label><textarea class="in" id="cwhy" data-f="reason" rows="2" placeholder="למשל: חולה, נסעה">' + esc(s.reason) + '</textarea>' +
      '<p class="hint">הסיבה תישמר בהערות של הלקוח. הלחמים חוזרים למלאי, וההזמנה נשמרת בלשונית "הזמנות שנמחקו".' + (paid ? ' מה שכבר שילם יישאר אצלו כזכות.' : '') + '</p></div>' +
      '</div><div class="sf"><button class="b p red" data-a="saveCancel"' + (s.id && String(s.reason || '').trim() ? '' : ' disabled') + '>ביטול ההזמנה</button></div>';
  }
  function o0(os) { return os[0]; }

  // --- a manual fix of the balance: an old debt, a mistake. Saved as a row in "תשלומים" ---
  function shAdj() {
    var s = S, a = Number(String(s.amount).replace(/[^\d.]/g, '')) || 0, b = balance(s.key), nb = r2(b + (s.dir === 'add' ? a : -a));
    var st = function (v) { return v > 0.004 ? 'חייב ' + nis(v) : v < -0.004 ? 'זכות ' + nis(-v) : 'מאוזן'; };
    return shHead('תיקון יתרה · ' + esc(custName(s.key))) + '<div class="sb">' +
      '<div class="f"><span class="lb">מה לעשות</span>' + opts('dir', [['add', 'להוסיף לחוב'], ['sub', 'להוריד מהחוב']], s.dir) + '</div>' +
      '<div class="f"><label for="adja">סכום</label><input class="in" id="adja" data-f="amount" inputmode="decimal" value="' + esc(s.amount) + '" style="font-size:22px;height:56px">' +
        '<p class="hint">עכשיו: ' + st(b) + (a ? '. אחרי התיקון: <b>' + st(nb) + '</b>' : '') + '</p></div>' +
      '<div class="f"><label for="adjn">הערה</label><input class="in" id="adjn" data-f="note" value="' + esc(s.note) + '" placeholder="למשל: חוב ישן"></div>' +
      '<p class="hint">נרשם בטאב התשלומים ולא נספר כהכנסה. אפשר לבטל מכרטיס הלקוח.</p>' +
      '</div><div class="sf"><button class="b p" data-a="saveAdj"' + (a ? '' : ' disabled') + '>שמירה</button></div>';
  }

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

  // --- gift or compensation, from the payments row ---
  function shComp() {
    var s = S, o = sales().filter(function (x) { return keyOf(x) === s.key; })[0];
    var list = weekBreads().map(function (m) { return m.name; });
    var body;
    if (s.ctype === DISCOUNT) {
      body = '<div class="f"><label for="camt">כמה להוריד ₪</label><input class="in" id="camt" data-f="amount" inputmode="decimal" value="' + esc(s.amount) + '" style="font-size:22px;height:56px"><p class="hint">יורד ממה שהוא חייב, ונרשם בלשונית "פינוקים".</p></div>';
    } else {
      body = '<div class="f"><span class="lb">איזה לחם</span>' + opts('cbread', list, s.cbread) + '<p class="hint">' +
        (o && o.items[s.cbread] ? 'הלחם כבר בהזמנה שלו, והוא יהפוך לחינם.' : o ? 'הלחם יתווסף להזמנה שלו, בחינם.' : 'תיפתח לו הזמנה עם הלחם הזה, בחינם.') + ' יורד מהמלאי ולא נכנס להכנסה.</p></div>';
    }
    return shHead('פינוק / פיצוי · ' + esc(custName(s.key))) + '<div class="sb">' +
      (s.only ? '<p class="hint">באפייה קודמת אפשר רק להוריד מהחוב. לחם בחינם נותנים מהאפייה הנוכחית.</p>' : '<div class="f"><span class="lb">מה</span>' + opts('ctype', ['לחם מתנה', 'לחם חינם כפיצוי', DISCOUNT], s.ctype) + '</div>') + body +
      '<div class="f"><label for="cnote">הערה</label><input class="in" id="cnote" data-f="note" value="' + esc(s.note) + '" placeholder="למשל: הלחם יצא שרוף"></div>' +
      '</div><div class="sf"><button class="b p" data-a="saveComp"' + ((s.ctype === DISCOUNT ? Number(s.amount) : s.cbread) ? '' : ' disabled') + '>שמירה</button></div>';
  }
  // --- give a set-aside bread to a customer ---
  function shGive() {
    var s = S, qq = norm(s.q), wk = {}, rows;
    sales().forEach(function (o) { wk[keyOf(o)] = o; });
    var list = qq ? D.customers.filter(function (x) { return x['סטטוס'] !== 'אוחד או נמחק' && (norm(x['שם']).indexOf(qq) >= 0 || norm(x['שמות נוספים']).indexOf(qq) >= 0 || (digits(qq).length >= 3 && digits(x['טלפון']).indexOf(digits(qq)) >= 0)); })
      .sort(function (a, b) { return (wk[b.key] ? 1 : 0) - (wk[a.key] ? 1 : 0) || (+b['הזמנות'] || 0) - (+a['הזמנות'] || 0); }).slice(0, 8)
      : Object.keys(wk).map(function (k) { return custBy(k) || {key: k, 'שם': who(wk[k])}; }).sort(function (a, b) { return String(a['שם']).localeCompare(String(b['שם']), 'he'); });
    rows = list.map(function (c) {
      var o = wk[c.key];
      return '<button data-a="givePick" data-k="' + esc(c.key) + '"><span>' + esc(c['שם'] || c.key) + '</span><small class="mut">' + esc(o ? 'מזמין השבוע: ' + itemsText(o.items) : (c['טלפון'] || '')) + '</small></button>';
    }).join('');
    var a = asideOrder(), ai = a ? a.items : {};
    var breads = weekBreads().map(function (m) { return m.name; }).sort(function (x, y) { return (ai[y] ? 1 : 0) - (ai[x] ? 1 : 0); });
    var froms = Object.keys(ai).filter(function (b) { return ai[b] > 0; }).concat(['כלום, מהמלאי']);
    return shHead('לתת לחם מהצד') + '<div class="sb">' +
      '<div class="f"><span class="lb">איזה לחם הוא מקבל</span>' + opts('gbread', breads, s.bread) + '</div>' +
      '<div class="f"><span class="lb">מה יורד מהצד</span>' + opts('gfrom', froms, s.from) +
      '<p class="hint">' + (s.from === 'כלום, מהמלאי' ? 'הלחם יוצא מהמלאי הרגיל, ומה שבצד נשאר בצד.' : s.from === s.bread ? 'אחד ' + esc(s.bread) + ' יורד מהצד.' : esc(s.from) + ' אחד יורד מהצד וחוזר למכירה, ו' + esc(s.bread) + ' יוצא מהמלאי.') + '</p></div>' +
      '<input class="in" id="gq" placeholder="חיפוש לקוח" value="' + esc(s.q) + '" autocomplete="off">' +
      '<div class="f"><span class="lb">' + (qq ? 'תוצאות' : 'מזמינים השבוע') + '</span><div class="sug">' + (rows || '<p class="empty" style="border:0">אין</p>') + '</div>' +
      '<p class="hint">לחיצה על לקוח נותנת לו ' + esc(s.bread) + ' אחד. אם יש לו הזמנה השבוע, הלחם מתווסף אליה (בתשלום).</p></div></div>';
  }
  function asideCard() {
    var a = asideOrder(), wb = weekBreads();
    var tot = a ? units(a.items) : 0;
    var rows = wb.map(function (m) {
      var q = a && a.items[m.name] || 0;
      return '<div class="br" style="grid-template-columns:minmax(0,1fr) auto auto"><div class="n">' + esc(m.name) + '</div>' +
        '<span></span>' +
        '<div class="stp"><button data-a="aside" data-n="' + esc(m.name) + '" data-d="1" aria-label="עוד אחד בצד">+</button><output>' + q + '</output>' +
        '<button data-a="aside" data-n="' + esc(m.name) + '" data-d="-1"' + (q ? '' : ' disabled') + ' aria-label="להחזיר למכירה">−</button></div></div>';
    }).join('');
    return '<div class="card"><div class="ch"><h2>בצד</h2>' + (tot ? '<button class="b s p" data-a="give">לתת ללקוח</button>' : '<span class="mut sm">לחמים שאתה שומר לעצמך</span>') + '</div>' + rows +
      (tot ? '<p class="note" style="margin-top:8px">' + tot + ' לחמים לא מוצעים בדף.</p>' : '') +
      '<p class="note">מה ששמים בצד יורד מהמלאי בדף. "−" מחזיר למכירה.</p></div>';
  }
  function logGifts(o) {
    D.gifts = (D.gifts || []).filter(function (g) { return g.order !== 'order:' + o.id; });
    Object.keys(o.gift || {}).forEach(function (b) {
      D.gifts.push({day: ymd(new Date()), who: o.phone || o.name, key: keyOf(o), type: o.giftType || 'לחם מתנה', value: o.gift[b] * priceOf(b), note: o.gift[b] + ' ' + b, bake: D.bake, order: 'order:' + o.id});
    });
  }
  function sendOrder(o) {
    send({act: 'order', order: {id: o.id, name: o.name, phone: o.phone, delivery: o.delivery, slice: o.slice, pay: o.pay, notes: o.notes || '', items: o.items,
      total: '', gift: o.gift || {}, giftType: o.giftType || '', aside: o.src === ASIDE}});
  }

  // ===== חלוקה: מפה, נעצים, מסלול וזמנים =====
  // Each customer's pin is "lat,lng" in the column "מיקום"; the fixed route is "סדר חלוקה" (1, 2, 3...).
  // Every tap in the delivery screen is a row in "יומן חלוקה"; the last row of a customer on a bake day is his status.
  var HOME_DEF = [32.3975, 34.8735]; // between מכמורת and כפר ויתקין, until the home pin is set
  var DONE = {'נמסר': 1, 'השארתי': 1, 'רגלית': 1, 'נאסף': 1};
  var CAR = {'נמסר': 1, 'השארתי': 1, 'לא נמסר': 1}; // stops of the car round (timed); walking is not
  var ST = {'נמסר': ['נמסר', 'g'], 'השארתי': ['הושאר', 'g'], 'רגלית': ['נמסר רגלית', 'g'], 'נאסף': ['נאסף', 'g'],
    'מתעכב': ['מתעכב', 'w'], 'לא נמסר': ['לא נמסר', 'r'], 'לא הגיע': ['לא הגיע לאסוף', 'r']};
  var REASONS = ['לא ענה', 'לא היה בבית', 'ביקש לדחות', 'אחר'];
  function ll(s) { var m = String(s || '').match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/); return m ? [+m[1], +m[2]] : null; }
  function llStr(p) { return p[0].toFixed(6) + ',' + p[1].toFixed(6); }
  function homeLL() { return ll(set('נקודת יציאה')); }
  function dist(a, b) { // km, straight line
    var r = Math.PI / 180, x = (b[1] - a[1]) * r * Math.cos((a[0] + b[0]) / 2 * r), y = (b[0] - a[0]) * r;
    return Math.sqrt(x * x + y * y) * 6371;
  }
  function routeNo(c) { var n = parseFloat(c && c['סדר חלוקה']); return isNaN(n) ? 0 : n; }
  function nowStr() { var d = new Date(); return ymdhm(d) + ':' + pad(d.getSeconds()); }
  function ptime(s) { var m = String(s || '').match(/(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/); return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) : null; }
  function hm(s) { var d = ptime(s); return d ? d.getHours() + ':' + pad(d.getMinutes()) : ''; }
  function mins(a, b) { var x = ptime(a), y = ptime(b); return x && y ? (y - x) / 60000 : null; }
  function dur(m) { m = Math.round(m); return m < 60 ? m + ' דק׳' : Math.floor(m / 60) + ':' + pad(m % 60) + ' שע׳'; }

  // ----- the log -----
  function rDay() { return sub.day || D.bake; }
  function rEvents(day) {
    var ev = (D.route || []).filter(function (e) { return e.bake === day; }), gone = {};
    ev.forEach(function (e) { if (e.status === 'בוטל') gone[e.note] = 1; });
    return ev.filter(function (e) { return e.status !== 'בוטל' && !gone[e.id]; });
  }
  function rState(day) {
    var by = {}, late = {}, msg = {}, coord = {}, start = '', end = '', ev = rEvents(day);
    ev.forEach(function (e) {
      if (e.status === 'יצאתי') { start = e.time; end = ''; return; }
      if (e.status === 'הודעה') { (msg[e.key] = msg[e.key] || {})[e.reason] = e.time; return; }
      if (e.status === 'תואם' || e.status === 'לא תואם') { coord[e.key] = e; return; }
      if (e.status === 'חזרתי') { end = e.time; return; }
      if (!e.key) return;
      if (e.status === 'מתעכב') late[e.key] = 1;
      by[e.key] = e.status === 'נוקה' ? null : e;
    });
    // minutes per stop of the car round: from the stop before (or from leaving home)
    var t = {}, prev = start;
    ev.filter(function (e) { return e.key && CAR[e.status] && by[e.key] === e; }).sort(function (a, b) { return a.time < b.time ? -1 : 1; }).forEach(function (e) {
      if (prev && e.time >= prev) t[e.key] = mins(prev, e.time);
      prev = e.time;
    });
    return {by: by, late: late, msg: msg, coord: coord, start: start, end: end, mins: t, last: prev, ev: ev};
  }
  // who was moved to "on foot" today (status רגלית): out of the car round, its km and its times
  function rWalkToday() { var st = rState(rDay()), o = {}; Object.keys(st.by).forEach(function (k) { if (st.by[k] && st.by[k].status === 'רגלית') o[k] = 1; }); return o; }
  function rLog(key, status, reason, note) {
    var ev = {id: nid('r'), time: nowStr(), bake: rDay(), key: key || '', name: key ? custName(key) : '', status: status, reason: reason || '', note: note || ''};
    (D.route = D.route || []).push(ev);
    send({act: 'route', ev: ev});
    return ev;
  }
  function rUndo(ev) { return function () { rLog(ev.key, 'בוטל', '', ev.id); render(); }; }

  // ----- who is in the round -----
  // "מסירה" in the customer card: '' = by car, 'רגלית' = always on foot, 'לפעמים רגלית', 'איסוף' = picks up
  function howOf(c) { return String(c && c['מסירה'] || ''); }
  function isDelivery(o) {
    var d = o.delivery || '';
    if (/חלוקה/.test(d)) return true;
    if (/איסוף/.test(d)) return false;
    var c = custBy(keyOf(o));
    if (!c || howOf(c) === 'איסוף') return false;
    return !!(howOf(c) || ll(c['מיקום']) || routeNo(c) || /חלוקה/.test(c['איסוף או חלוקה'] || ''));
  }
  function rLists() {
    var stops = {}, picks = {};
    bakeOrders().forEach(function (o) {
      var k = keyOf(o), g = isDelivery(o) ? stops : picks;
      var x = g[k] || (g[k] = {key: k, name: who(o), items: {}, notes: [], phone: o.phone, area: o.delivery || NODEL});
      Object.keys(o.items).forEach(function (b) { x.items[b] = (x.items[b] || 0) + o.items[b]; });
      if (o.notes) x.notes.push(o.notes);
    });
    var walkNow = rWalkToday();
    var all = Object.keys(stops).map(function (k) { var s = stops[k]; s.c = custBy(k); s.ll = s.c ? ll(s.c['מיקום']) : null; s.no = routeNo(s.c); s.how = howOf(s.c); return s; });
    var walk = all.filter(function (s) { return s.how === 'רגלית' || walkNow[s.key]; }).sort(function (a, b) { return a.name.localeCompare(b.name, 'he'); });
    var arr = all.filter(function (s) { return walk.indexOf(s) < 0; });
    return {stops: orderStops(arr), walk: walk, picks: Object.keys(picks).map(function (k) { var p = picks[k]; p.c = custBy(k); return p; }).sort(function (a, b) { return a.name.localeCompare(b.name, 'he'); })};
  }
  // the fixed order first; a customer with a pin but no number goes where it adds the least driving
  function orderStops(arr) {
    var seq = arr.filter(function (s) { return s.no; }).sort(function (a, b) { return a.no - b.no; });
    var home = homeLL() || HOME_DEF;
    var near = function (i, dir) { for (var j = i; j >= 0 && j < seq.length; j += dir) if (seq[j].ll) return seq[j].ll; return home; };
    arr.filter(function (s) { return !s.no && s.ll; }).forEach(function (s) {
      var best = 0, bc = Infinity;
      for (var i = 0; i <= seq.length; i++) {
        var a = near(i - 1, -1), b = near(i, 1), c = dist(a, s.ll) + dist(s.ll, b) - dist(a, b);
        if (c < bc) { bc = c; best = i; }
      }
      seq.splice(best, 0, s);
    });
    return seq.concat(arr.filter(function (s) { return !s.no && !s.ll; }));
  }

  // ----- km on real roads (OSRM, free), kept on the phone; a straight-line guess until it answers -----
  var ROAD = null;
  function road(pts) {
    if (!ROAD) { try { ROAD = JSON.parse(ls('bk-road') || '{}'); } catch (e) { ROAD = {}; } }
    var k = pts.map(llStr).join(';');
    if (ROAD[k] !== undefined) return ROAD[k];
    ROAD[k] = null;
    if (DEMO) return null;
    fetch('https://router.project-osrm.org/route/v1/driving/' + pts.map(function (p) { return p[1].toFixed(6) + ',' + p[0].toFixed(6); }).join(';') + '?overview=full&geometries=geojson')
      .then(function (r) { return r.json(); }).then(function (j) {
        var rt = j && j.routes && j.routes[0];
        if (!rt) throw new Error('no route');
        ROAD = {}; // keep only the latest route
        ROAD[k] = {km: rt.distance / 1000, min: rt.duration / 60, geo: rt.geometry.coordinates.map(function (c) { return [+c[1].toFixed(5), +c[0].toFixed(5)]; })};
        try { ls('bk-road', JSON.stringify(ROAD)); } catch (e) {}
        render();
      }).catch(function () { delete ROAD[k]; });
    return null;
  }
  function straightKm(path) { var s = 0; for (var i = 1; i < path.length; i++) s += dist(path[i - 1], path[i]); return s * 1.3; }

  // ----- estimated arrival: leaving time + each customer's usual minutes (median of his last 6 stops), or the usual stop -----
  function median(a) { if (!a.length) return 0; var b = a.slice().sort(function (x, y) { return x - y; }), h = b.length >> 1; return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2; }
  function routeDays() { var o = {}; (D.route || []).forEach(function (e) { o[e.bake] = 1; }); return Object.keys(o).sort(); }
  function stopHistory(skip) {
    var per = {}, all = [];
    routeDays().forEach(function (d) {
      if (d === skip) return;
      var st = rState(d);
      Object.keys(st.mins).forEach(function (k) { var m = st.mins[k]; if (m == null || m > 45) return; (per[k] = per[k] || []).push(m); all.push(m); });
    });
    return {per: per, all: all};
  }
  var DEF_STOP = 5; // minutes per stop until there is a history
  function depart() { var v = String(set('שעת יציאה לחלוקה') || '17:00').match(/(\d{1,2}):(\d{2})/); return v ? v[1].padStart(2, '0') + ':' + v[2] : '17:00'; }
  function etas(stops, day) {
    var H = stopHistory(day), base = median(H.all) || DEF_STOP, t = ptime(day + ' ' + depart()), out = {};
    if (!t) return {map: out, base: base, n: H.all.length};
    t = t.getTime();
    stops.forEach(function (s) {
      var l = (H.per[s.key] || []).slice(-6), m = l.length >= 2 ? median(l) : base;
      t += m * 60000;
      var d = new Date(Math.round(t / 300000) * 300000); // to 5 minutes, like "בסביבות 17:10"
      out[s.key] = d.getHours() + ':' + pad(d.getMinutes());
    });
    return {map: out, base: base, n: H.all.length};
  }
  function firstName(k) { return String(custName(k) || '').trim().split(/\s+/)[0] || ''; }
  var MSG_DEF = {'תיאום': 'היי! אני מתכנן להגיע עם הלחם בסביבות {שעה}, מישהו יהיה בבית?', 'בדרך': 'היי! אני מגיע עוד 5-6 דקות עם הלחם'};
  function msgText(kind, k, eta) { return String(set(kind === 'תיאום' ? 'הודעת תיאום' : 'הודעה בדרך') || MSG_DEF[kind]).replace(/\\n/g, '\n').replace(/\{שעה\}/g, eta || '').replace(/\{שם\}/g, firstName(k)); }
  function msgLink(kind, k, eta) { var c = custBy(k), w = waLink(c && c['טלפון']); return w ? w + '?text=' + encodeURIComponent(msgText(kind, k, eta)) : ''; }
  function routeKm(R) {
    var home = homeLL() || HOME_DEF, pts = R.stops.filter(function (s) { return s.ll; }).map(function (s) { return s.ll; });
    if (!pts.length) return null;
    var path = [home].concat(pts, [home]), rd = road(path);
    return {km: rd ? rd.km : straightKm(path), road: !!rd, min: rd ? rd.min : 0, path: path, rd: rd};
  }

  // ----- the delivery screen -----
  function vRoute() {
    var day = rDay(), R = rLists(), st = rState(day), home = homeLL();
    var pts = R.stops.filter(function (s) { return s.ll; }).map(function (s) { return s.ll; });
    var path = [home || HOME_DEF].concat(pts, [home || HOME_DEF]);
    var rd = pts.length ? road(path) : null, km = rd ? rd.km : straightKm(path);
    var breads = R.stops.reduce(function (s, x) { return s + units(x.items); }, 0);
    var done = R.stops.filter(function (s) { var e = st.by[s.key]; return e && DONE[e.status]; }).length;
    var noPin = R.stops.filter(function (s) { return !s.ll; }).length;
    var facts = '<div class="facts" style="margin:0 16px">' +
      '<div><span>עצירות</span><b>' + R.stops.length + ' · ' + breads + ' לחמים</b></div>' +
      '<div><span>' + (rd ? 'ק״מ בכבישים' : 'ק״מ (בערך)') + '</span><b class="num">' + (pts.length ? km.toFixed(1) + ' ק״מ' : '–') + '</b></div>' +
      '<div><span>נמסרו</span><b>' + done + ' מתוך ' + R.stops.length + '</b></div>' +
      '<div><span>' + (st.end ? 'החלוקה לקחה' : st.start ? 'יצאת ב־' + hm(st.start) : 'נסיעה בלי עצירות') + '</span><b class="num">' +
        (st.end ? dur(mins(st.start, st.end)) : st.start ? dur(Math.max(0, (Date.now() - ptime(st.start)) / 60000)) + ' בדרך' : rd ? 'כ־' + dur(rd.min) : '–') + '</b></div></div>';
    var go = !st.start ? '<button class="b p" data-a="rgo" data-v="יצאתי">יצאתי לחלוקה</button>' :
      !st.end ? '<button class="b" data-a="rgo" data-v="חזרתי">חזרתי הביתה</button>' : '<span class="tag g">החלוקה הסתיימה ב־' + hm(st.end) + '</span>';
    var warn = (!home ? '<p class="note"><b>עוד לא סימנת את הבית.</b> <button class="link" data-a="pins" data-k="home">לסמן את נקודת היציאה</button></p>' : '') +
      (noPin ? '<p class="note">' + noPin + (noPin > 1 ? ' לקוחות' : ' לקוח') + ' בלי נעץ במפה, לכן בסוף הרשימה. <button class="link" data-a="pins">לסמן</button></p>' : '');
    var head = '<div class="card"><div class="ch"><h2>מסלול החלוקה</h2><button class="b s" data-a="pins">' + I.map + 'נעצים וסדר</button></div>' + facts +
      '<div style="display:flex;gap:8px;align-items:center;padding:12px 16px">' + go + '</div>' + warn + '</div>';
    var map = '<div class="card rcard"><div class="rmap" id="rmap" data-keep="1" data-key="rmap"></div></div>';
    // in the round: the order of the route; late ones go to "לחזור אליהם" until they get a final status
    var inRound = R.stops.filter(function (s) { var e = st.by[s.key]; return !(e && e.status === 'מתעכב'); });
    var back = R.stops.filter(function (s) { var e = st.by[s.key]; return e && e.status === 'מתעכב'; });
    var num = {}; R.stops.forEach(function (s, i) { num[s.key] = i + 1; });
    var E = etas(R.stops, day);
    st.eta = st.start ? {} : E.map;
    st.next = st.start && !st.end ? (inRound.filter(function (s) { return !st.by[s.key]; })[0] || {}).key : '';
    var plan = st.start ? '' : '<div class="card"><div class="ch"><h2>הודעות תיאום</h2></div><div class="dep"><label for="rdep">יוצא מהבית ב־</label>' +
      '<input class="in" type="time" id="rdep" value="' + depart() + '"></div>' +
      '<p class="note">' + (E.n >= 3 ? 'השעות משוערות לפי ' + E.n + ' עצירות מחלוקות קודמות (בדרך כלל ' + Math.round(E.base) + ' דק׳ לעצירה, ולקוח שיש עליו מספיק נתונים לפי הזמן שלו).' :
        'עוד אין מספיק חלוקות מדודות, אז בינתיים ' + DEF_STOP + ' דק׳ לכל עצירה. אחרי כמה חלוקות עם "יצאתי" ו"מסרתי" השעות יחושבו לבד.') +
      ' כפתור הוואטסאפ ליד כל לקוח פותח הודעה מוכנה עם השעה שלו, ואתה שולח.</p></div>';
    var list = '<div class="card"><div class="ch"><h2>הסבב</h2><span class="mut sm">לפי הסדר</span></div>' +
      (inRound.map(function (s) { return stopRow(s, num[s.key], st, false); }).join('') || '<p class="empty">אין הזמנות עם חלוקה.</p>') +
      (back.length ? '<div class="grp"><span>לחזור אליהם</span><span>' + back.length + '</span></div>' + back.map(function (s) { return stopRow(s, num[s.key], st, false); }).join('') : '') + '</div>';
    var walk = R.walk.length ? '<div class="card"><div class="ch"><h2>רגלית</h2><span class="mut sm">' + R.walk.length + ' · לא בסבב הרכב</span></div>' +
      R.walk.map(function (s) { return stopRow(s, 0, st, 'walk'); }).join('') + '</div>' : '';
    var picks = R.picks.length ? '<div class="card"><div class="ch"><h2>אוספים בעצמם</h2><span class="mut sm">' + R.picks.length + '</span></div>' +
      R.picks.map(function (p) { return stopRow(p, 0, st, true); }).join('') + '</div>' : '';
    return '<div class="grid two"><div class="col">' + head + plan + map + '</div><div class="col">' + list + walk + picks + '</div></div>';
  }
  function stopRow(s, n, st, pickup) {
    var onFoot = pickup === 'walk'; if (onFoot) pickup = false;
    var e = st.by[s.key], cls = e && ST[e.status] ? ST[e.status][1] : '';
    var tag = e && ST[e.status] ? ' <span class="tag ' + cls + '">' + ST[e.status][0] + (e.reason ? ': ' + esc(e.reason) : '') + ' ' + hm(e.time) + '</span>' : '';
    var late = st.late[s.key] && !(e && e.status === 'מתעכב') ? ' <span class="tag w">התעכב</span>' : '';
    var t = st.mins[s.key] != null ? ' <span class="sm mut num">' + dur(st.mins[s.key]) + '</span>' : '';
    var note = s.notes.concat(s.c && s.c['הערת מסירה'] ? [s.c['הערת מסירה']] : []).join(' · ');
    var open = !e || e.status === 'מתעכב', co = st.coord[s.key], sent = st.msg[s.key] || {};
    if (co) tag += ' <span class="tag ' + (co.status === 'תואם' ? 'g' : 'r') + '">' + (co.status === 'תואם' ? 'תואם' : 'לא תואם' + (co.reason ? ': ' + esc(co.reason) : '')) + '</span>';
    var eta = !pickup && open && st.eta && st.eta[s.key], wa = '';
    if (eta) {
      var l1 = msgLink('תיאום', s.key, eta);
      wa = l1 ? '<a class="b s wa' + (sent['תיאום'] ? '' : ' on') + '" href="' + esc(l1) + '" target="_blank" rel="noopener" data-a="rmsg" data-k="' + esc(s.key) + '" data-v="תיאום" aria-label="הודעת תיאום בוואטסאפ">' + I.wa + (sent['תיאום'] ? '✓' : '') + '</a>' : '';
    } else if (!pickup && st.next === s.key) {
      var l2 = msgLink('בדרך', s.key);
      wa = l2 ? '<a class="b s wa' + (sent['בדרך'] ? '' : ' on') + '" href="' + esc(l2) + '" target="_blank" rel="noopener" data-a="rmsg" data-k="' + esc(s.key) + '" data-v="בדרך">' + I.wa + (sent['בדרך'] ? '✓' : 'עוד 5 דק׳') + '</a>' : '';
    }
    var main = !open ? '' : onFoot ? '<button class="b s p" data-a="rset" data-k="' + esc(s.key) + '" data-v="רגלית">מסרתי</button>' :
      (s.how === 'לפעמים רגלית' ? '<button class="b s" data-a="rset" data-k="' + esc(s.key) + '" data-v="רגלית">🚶 רגלית</button>' : '') +
      '<button class="b s p" data-a="rset" data-k="' + esc(s.key) + '" data-v="' + (pickup ? 'נאסף' : 'נמסר') + '">' + (pickup ? 'נאסף' : 'מסרתי') + '</button>';
    if (onFoot) { eta = ''; wa = ''; }
    return '<div class="stop' + (open ? '' : ' done') + '" data-key="s' + esc(s.key) + (pickup ? 'p' : '') + '">' +
      (pickup || onFoot ? '' : '<span class="no ' + cls + '">' + n + '</span>') +
      '<div class="grow"><b>' + esc(s.name) + '</b>' + (tag || late || t ? '<span class="stl">' + tag + late + t + '</span>' : '') + '<small>' + esc(itemsText(s.items)) + (pickup && s.area === NODEL ? ' · לא צוין איסוף או חלוקה' : '') + '</small>' +
      (eta ? '<small class="eta">בסביבות ' + eta + (sent['תיאום'] ? ' · נשלחה הודעה ' + hm(sent['תיאום']) : '') + '</small>' : '') +
      (note ? '<small class="nt">' + esc(note) + '</small>' : '') + (!pickup && !onFoot && !s.ll ? '<small class="warnt">אין נעץ במפה</small>' : '') + '</div>' + wa + main +
      '<button class="ib" data-a="rmore" data-k="' + esc(s.key) + '" data-p="' + (pickup ? 1 : 0) + '" aria-label="עוד אפשרויות">⋯</button></div>';
  }
  // ----- status sheet -----
  function shRstat() {
    var day = rDay(), st = rState(day), e = st.by[S.key], c = custBy(S.key), pickup = S.pickup;
    var wa = waLink(c && c['טלפון']), tel = telLink(c && c['טלפון']), p = c && ll(c['מיקום']);
    var choices = pickup ? [['נאסף', 'נאסף'], ['מתעכב', 'מתעכב (לסטטיסטיקה)'], ['לא הגיע', 'לא הגיע לאסוף']] :
      [['נמסר', 'מסרתי'], ['השארתי', 'השארתי ליד הדלת או אצל שכן'], ['רגלית', 'מסרתי רגלית, לא בסבב'], ['מתעכב', 'מתעכב, אחזור אליו בסוף'], ['לא נמסר', 'לא נמסר']];
    var needWhy = S.st === 'לא נמסר' || S.st === 'לא הגיע';
    var hist = rEvents(day).filter(function (x) { return x.key === S.key; }).reverse();
    return shHead(esc(custName(S.key)), e && ST[e.status] ? '<span class="tag ' + ST[e.status][1] + '">' + ST[e.status][0] + '</span>' : '') + '<div class="sb">' +
      '<div class="acts"><a href="' + (tel || '#') + '" class="' + (tel ? '' : 'off') + '">' + I.phone + 'חיוג</a>' +
      '<a href="' + (wa || '#') + '" target="_blank" rel="noopener" class="' + (wa ? '' : 'off') + '">' + I.wa + 'וואטסאפ</a>' +
      (pickup ? '<a class="off" href="#">' + I.map + 'מפה</a>' : '<button data-a="pins" data-k="' + esc(S.key) + '">' + I.map + (p ? 'להזיז נעץ' : 'לסמן במפה') + '</button>') + '</div>' +
      (pickup ? '' : '<div class="f"><span class="lb">תיאום מראש</span><div class="opts">' +
        '<button class="b' + (st.coord[S.key] && st.coord[S.key].status === 'תואם' ? ' on' : '') + '" data-a="rcoord" data-v="תואם">תואם, יהיה מישהו</button>' +
        '<button class="b' + (S.cno || (st.coord[S.key] && st.coord[S.key].status === 'לא תואם') ? ' on' : '') + '" data-a="rcoord" data-v="לא תואם">לא תואם</button></div>' +
        (S.cno ? '<span class="lb" style="margin-top:6px">למה</span><div class="opts">' + ['לא ענה', 'לא יהיה בבית', 'ביקש לדחות', 'אחר'].map(function (r) { return '<button class="b" data-a="rcoordWhy" data-v="' + r + '">' + r + '</button>'; }).join('') + '</div>' : '') +
        (waLink(c && c['טלפון']) ? '<div class="opts" style="margin-top:8px"><a class="b s" href="' + esc(msgLink('תיאום', S.key, etas(rLists().stops, day).map[S.key])) + '" target="_blank" rel="noopener" data-a="rmsg" data-k="' + esc(S.key) + '" data-v="תיאום">' + I.wa + 'הודעת תיאום</a>' +
          '<a class="b s" href="' + esc(msgLink('בדרך', S.key)) + '" target="_blank" rel="noopener" data-a="rmsg" data-k="' + esc(S.key) + '" data-v="בדרך">' + I.wa + 'עוד 5-6 דק׳</a></div>' : '') + '</div>') +
      '<div class="f"><span class="lb">מה קרה</span><div class="opts col1">' + choices.map(function (x) {
        return '<button class="b' + (S.st === x[0] ? ' on' : '') + '" data-a="rpick" data-v="' + x[0] + '">' + esc(x[1]) + '</button>'; }).join('') +
        (e ? '<button class="b" data-a="rpick" data-v="נוקה">בלי סטטוס (עוד לא טופל)</button>' : '') + '</div></div>' +
      (needWhy ? '<div class="f"><span class="lb">למה</span>' + opts('why', REASONS, S.why) + '</div>' : '') +
      (S.st ? '<div class="f"><label for="rnote">הערה (לא חובה)</label><input class="in" id="rnote" data-f="note" value="' + esc(S.note || '') + '" placeholder="למשל: ביקש שאחזור אחרי 18:00"></div>' : '') +
      (hist.length ? '<div class="f"><span class="lb">היום</span><div class="bl">' + hist.map(function (x) {
        return '<div><div class="grow">' + esc(ST[x.status] ? ST[x.status][0] : x.status === 'נוקה' ? 'סטטוס נמחק' : x.status) + (x.reason ? ': ' + esc(x.reason) : '') + (x.note ? '<small>' + esc(x.note) + '</small>' : '') + '</div><span class="num sm mut">' + hm(x.time) + '</span></div>'; }).join('') + '</div></div>' : '') +
      '</div><div class="sf"><button class="b p" data-a="rsave"' + (S.st && (!needWhy || S.why) ? '' : ' disabled') + '>' + (needWhy && !S.why ? 'בוחרים סיבה' : 'שמירה') + '</button></div>';
  }

  // ----- the pins and fixed-order sheet -----
  function pinCands() {
    var q = norm(S.q || ''), wk = {};
    D.orders.forEach(function (o) { if (o.src !== ASIDE && isDelivery(o)) wk[keyOf(o)] = 1; });
    return D.customers.filter(function (c) {
      if (c['סטטוס'] === 'אוחד או נמחק') return false;
      if (q) return norm(c['שם']).indexOf(q) >= 0 || norm(c['שמות נוספים']).indexOf(q) >= 0;
      return wk[c.key] || /חלוקה/.test(c['איסוף או חלוקה'] || '') || ll(c['מיקום']);
    }).sort(function (a, b) { return (wk[b.key] ? 1 : 0) - (wk[a.key] ? 1 : 0) || String(a['שם']).localeCompare(String(b['שם']), 'he'); });
  }
  function shPins() {
    var seg = '<div class="seg">' + [['pins', 'נעצים'], ['order', 'הסדר הקבוע']].map(function (x) { return '<button data-a="pmode" data-v="' + x[0] + '" aria-pressed="' + (S.mode === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div>';
    var map = '<div class="pmap" id="pmap" data-keep="1" data-key="pmap"></div>';
    var body, foot;
    if (S.mode === 'order') {
      var cur = S.seq || S.ord, ord = cur.map(custBy).filter(Boolean), out = D.customers.filter(function (c) { return ll(c['מיקום']) && cur.indexOf(c.key) < 0 && c['סטטוס'] !== 'אוחד או נמחק'; });
      body = '<p class="hint">' + (S.seq ? '<b>מקישים על הנעצים במפה לפי סדר הנסיעה.</b> כל הקשה מוסיפה את הלקוח הבא. מי שלא תקיש עליו יוצא מהסדר.' :
        'זה הסדר שלך. בכל אפייה המסלול לוקח מכאן רק את מי שהזמין חלוקה. מי שלא בסדר נכנס איפה שהכי קרוב.') + '</p>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' + (S.seq ? '<button class="b s" data-a="pseq" data-v="stop">סיימתי להקיש</button>' : '<button class="b s" data-a="pseq">לסמן מחדש לפי הסדר במפה</button>') + '</div>' +
        '<div class="bl">' + (ord.map(function (c, i) {
          return '<div><span class="no">' + (i + 1) + '</span><div class="grow">' + esc(c['שם']) + '</div>' +
            (S.seq ? '' : '<button class="ib sm" data-a="pmove" data-k="' + esc(c.key) + '" data-d="-1" aria-label="למעלה"' + (i ? '' : ' disabled') + '>▲</button>' +
            '<button class="ib sm" data-a="pmove" data-k="' + esc(c.key) + '" data-d="1" aria-label="למטה"' + (i < ord.length - 1 ? '' : ' disabled') + '>▼</button>' +
            '<button class="ib sm" data-a="pdrop" data-k="' + esc(c.key) + '" aria-label="להוציא מהסדר">' + I.x + '</button>') + '</div>';
        }).join('') || '<div class="mut">עוד אין סדר קבוע.</div>') + '</div>' +
        (out.length && !S.seq ? '<div class="f"><span class="lb">עם נעץ, בלי מקום בסדר</span><div class="bl">' + out.map(function (c) {
          return '<div><div class="grow">' + esc(c['שם']) + '</div><button class="b s" data-a="padd" data-k="' + esc(c.key) + '">להוסיף לסוף</button></div>'; }).join('') + '</div></div>' : '');
      foot = S.seq ? '<button class="b p" data-a="pseq" data-v="stop">סיימתי (' + S.seq.length + ')</button><button class="b" data-a="pseq" data-v="cancel">ביטול</button>' : '<button class="b p" data-a="psaveOrder"' + (S.dirty ? '' : ' disabled') + '>' + (S.dirty ? 'שמירת הסדר' : 'אין שינויים') + '</button>';
    } else {
      var home = homeLL(), cands = pinCands();
      var tgtName = S.target === 'home' ? 'הבית (נקודת היציאה)' : S.target ? custName(S.target) : '';
      body = (S.target ? '<p class="pbar"><b>' + esc(tgtName) + ':</b> ' + (S.pt ? 'אפשר לגרור את הנעץ לדיוק, ואז לשמור.' : 'מקישים על המקום במפה.') + '</p>' :
          '<p class="hint">בוחרים לקוח ואז מקישים על הבית שלו במפה. כדאי לעבור לתצוגת לוויין (בפינת המפה).</p>') +
        '<div class="bl"><div><div class="grow"><b>🏠 הבית (נקודת היציאה)</b><small>' + (home ? 'מסומן' : 'לא מסומן') + '</small></div><button class="b s' + (S.target === 'home' ? ' on' : '') + '" data-a="ptarget" data-k="home">' + (home ? 'להזיז' : 'לסמן') + '</button></div></div>' +
        '<span class="sx"><input class="search" id="pinq" type="search" placeholder="חיפוש לקוח" value="' + esc(S.q || '') + '" autocomplete="off"></span>' +
        '<div class="bl">' + (cands.map(function (c) {
          var has = !!ll(c['מיקום']);
          return '<div><div class="grow">' + esc(c['שם'] || c['טלפון']) + '<small>' + (has ? '✓ מסומן' : 'בלי נעץ') + (c['איסוף או חלוקה'] ? ' · ' + esc(c['איסוף או חלוקה']) : '') + '</small></div>' +
            '<button class="b s' + (S.target === c.key ? ' on' : has ? '' : ' p') + '" data-a="ptarget" data-k="' + esc(c.key) + '">' + (has ? 'להזיז' : 'לסמן') + '</button></div>';
        }).join('') || '<div class="mut">לא נמצא.</div>') + '</div>' +
        '<p class="hint">ברשימה: מי שמקבל חלוקה בדרך כלל. לקוח אחר מוצאים בחיפוש.</p>';
      foot = S.target ? '<button class="b p" data-a="psavePin"' + (S.pt ? '' : ' disabled') + '>' + (S.pt ? 'שמירת המיקום' : 'מקישים על המפה') + '</button><button class="b" data-a="ptarget" data-k="">ביטול</button>' :
        '<button class="b" data-a="close">סגירה</button>';
    }
    return shHead('המפה של החלוקה') + '<div class="sb">' + seg + map + body + '</div><div class="sf">' + foot + '</div>';
  }

  // ----- Leaflet (in vendor/, so it opens offline too) -----
  var LEAF = 0, MAPS = {};
  function leaflet() {
    if (window.L) return true;
    if (LEAF) return false;
    LEAF = 1;
    var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'vendor/leaflet.css?v=1'; document.head.appendChild(l);
    var s = document.createElement('script'); s.src = 'vendor/leaflet.js?v=1';
    s.onload = function () { render(); };
    s.onerror = function () { LEAF = 0; };
    document.head.appendChild(s);
    return false;
  }
  function getMap(id, onClick) {
    var el = document.getElementById(id), M = MAPS[id];
    if (M && (!el || M.m.getContainer() !== el)) { M.m.remove(); M = MAPS[id] = null; }
    if (!el || !leaflet()) return null;
    if (!M) {
      var m = L.map(el, {zoomControl: true, tap: true});
      m.attributionControl.setPrefix('');
      var base = {
        'מפה': L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '© OpenStreetMap', referrerPolicy: 'strict-origin-when-cross-origin'}),
        'לוויין': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {maxZoom: 19, attribution: 'Esri, Maxar', referrerPolicy: 'strict-origin-when-cross-origin'})
      };
      var pick = ls('bk-maplayer'); (base[pick] || base['מפה']).addTo(m);
      L.control.layers(base, null, {position: 'topleft'}).addTo(m);
      m.on('baselayerchange', function (e) { ls('bk-maplayer', e.name); });
      if (onClick) m.on('click', function (e) { onClick([e.latlng.lat, e.latlng.lng]); });
      m.setView(homeLL() || HOME_DEF, 15);
      M = MAPS[id] = {m: m, layer: L.layerGroup().addTo(m), sig: ''};
      setTimeout(function () { m.invalidateSize(); }, 60);
    }
    return M;
  }
  function mk(p, html, cls, opt) {
    var z = /\bdot\b/.test(cls) ? 14 : /\bnew\b/.test(cls) && !/home/.test(cls) ? 22 : 28;
    return L.marker(p, Object.assign({icon: L.divIcon({className: 'mk ' + (cls || ''), html: html, iconSize: [z, z], iconAnchor: [z / 2, z / 2]})}, opt || {}));
  }
  function fit(M, pts, sig) {
    if (M.sig === sig) return;
    M.sig = sig;
    if (pts.length > 1) M.m.fitBounds(pts, {padding: [28, 28], maxZoom: 17}); else if (pts.length) M.m.setView(pts[0], 16);
  }
  function syncRouteMap() {
    var M = getMap('rmap');
    if (!M) return;
    var R = rLists(), st = rState(rDay()), home = homeLL() || HOME_DEF;
    M.layer.clearLayers();
    mk(home, '🏠', 'home').addTo(M.layer);
    var pts = [], num = 0;
    R.stops.forEach(function (s, i) {
      if (!s.ll) return;
      var e = st.by[s.key], cls = e && ST[e.status] ? ST[e.status][1] : '';
      pts.push(s.ll); num = i + 1;
      mk(s.ll, '<b>' + num + '</b><span>' + esc(s.name.split(' ')[0]) + '</span>', 'n ' + cls).on('click', function () { A.rmore({getAttribute: function (a) { return a === 'data-k' ? s.key : '0'; }}); }).addTo(M.layer);
    });
    var path = [home].concat(pts, [home]), rd = pts.length ? road(path) : null;
    if (pts.length) L.polyline(rd ? rd.geo : path, {color: '#a5531f', weight: 4, opacity: .75, dashArray: rd ? null : '6 8'}).addTo(M.layer);
    fit(M, [home].concat(pts), [home].concat(pts).map(llStr).join(';'));
  }
  function syncPinsMap() {
    var M = getMap('pmap', function (p) {
      if (!S || S.type !== 'pins' || S.mode !== 'pins' || !S.target) return;
      S.pt = p; renderSheet();
    });
    if (!M) return;
    M.layer.clearLayers();
    var home = homeLL(), all = [];
    if (home && S.target !== 'home') { mk(home, '🏠', 'home').addTo(M.layer); all.push(home); }
    var ordIdx = {};
    if (S.mode === 'order') (S.seq || S.ord).forEach(function (k, i) { ordIdx[k] = i + 1; });
    D.customers.forEach(function (c) {
      var p = ll(c['מיקום']);
      if (!p || c.key === S.target || c['סטטוס'] === 'אוחד או נמחק') return;
      all.push(p);
      var label = esc(String(c['שם'] || '').split(' ')[0]);
      var m = S.mode === 'order' ? mk(p, (ordIdx[c.key] ? '<b>' + ordIdx[c.key] + '</b>' : '<b>·</b>') + '<span>' + label + '</span>', 'n' + (ordIdx[c.key] ? '' : ' off')) :
        mk(p, '<span>' + label + '</span>', 'dot');
      m.on('click', function () {
        if (S.mode === 'order') { if (S.seq && S.seq.indexOf(c.key) < 0) { S.seq.push(c.key); renderSheet(); } }
        else if (S.target) { S.pt = p; renderSheet(); } // placing someone: a tap on a neighbour's pin is a tap on that spot
        else { S.target = c.key; S.pt = p; renderSheet(); }
      }).addTo(M.layer);
    });
    if (S.mode === 'order') {
      var line = (S.seq || S.ord).map(function (k) { var c = custBy(k); return c && ll(c['מיקום']); }).filter(Boolean);
      if (home) line = [home].concat(line);
      if (line.length > 1) L.polyline(line, {color: '#a5531f', weight: 3, opacity: .7, dashArray: '6 8'}).addTo(M.layer);
    }
    if (S.target && S.pt) {
      var t = mk(S.pt, S.target === 'home' ? '🏠' : '<span>' + esc(custName(S.target).split(' ')[0]) + '</span>', S.target === 'home' ? 'new home' : 'new', {draggable: true});
      t.on('dragend', function () { var q = t.getLatLng(); S.pt = [q.lat, q.lng]; renderSheet(); });
      t.addTo(M.layer);
    }
    if (M.sig !== S.mode) { // first open, or switched between pins and order
      var first = !M.sig; M.sig = S.mode;
      if (first && S.pt) M.m.setView(S.pt, 17); else if (all.length > 1) M.m.fitBounds(all, {padding: [28, 28], maxZoom: 16});
    }
    if (M.tgt !== S.target) { M.tgt = S.target; if (S.target && S.pt) M.m.setView(S.pt, Math.max(M.m.getZoom(), 17)); }
  }
  function openPins(target) {
    var ord = D.customers.filter(function (c) { return routeNo(c) && ll(c['מיקום']); }).sort(function (a, b) { return routeNo(a) - routeNo(b); }).map(function (c) { return c.key; });
    var s = {type: 'pins', mode: 'pins', target: target || '', pt: null, q: '', ord: ord, seq: null, dirty: false};
    if (target) s.pt = target === 'home' ? homeLL() : (custBy(target) && ll(custBy(target)['מיקום'])) || null;
    openSheet(s);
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

    // delivery route
    rgo: function (el) {
      var v = el.getAttribute('data-v'), k = v === 'חזרתי' ? routeKm(rLists()) : null;
      var ev = rLog('', v, '', k ? k.km.toFixed(1) + (k.road ? '' : ' בערך') : ''); render(); toast(v === 'יצאתי' ? 'יצאת ב־' + hm(ev.time) + '. הזמן נמדד' : 'החלוקה הסתיימה', rUndo(ev)); },
    rset: function (el) { var k = el.getAttribute('data-k'), v = el.getAttribute('data-v'), ev = rLog(k, v); render(); toast(custName(k) + ': ' + ST[v][0], rUndo(ev)); },
    rmsg: function (el) { // opens the chat with the text ready; Ori sends it himself. Here only remember that it was opened.
      window.open(el.getAttribute('href'), '_blank', 'noopener');
      rLog(el.getAttribute('data-k'), 'הודעה', el.getAttribute('data-v'));
      setTimeout(render, 300);
    },
    rcoord: function (el) {
      var v = el.getAttribute('data-v');
      if (v === 'לא תואם') { S.cno = true; renderSheet(); return; }
      S.cno = false; rLog(S.key, 'תואם'); render(); toast(custName(S.key) + ': תואם');
    },
    rcoordWhy: function (el) { S.cno = false; var ev = rLog(S.key, 'לא תואם', el.getAttribute('data-v')); render(); toast(custName(S.key) + ': לא תואם', rUndo(ev)); },
    rmore: function (el) { openSheet({type: 'rstat', key: el.getAttribute('data-k'), pickup: el.getAttribute('data-p') === '1', st: '', why: '', note: ''}); },
    rpick: function (el) { S.st = el.getAttribute('data-v'); if (S.st !== 'לא נמסר' && S.st !== 'לא הגיע') S.why = ''; renderSheet(); },
    rsave: function () {
      var s = S; if (!s.st) return;
      var ev = rLog(s.key, s.st, s.why, s.note); closeSheet(); render();
      toast(custName(s.key) + ': ' + (ST[s.st] ? ST[s.st][0] : 'בלי סטטוס'), rUndo(ev));
    },
    pins: function (el) { if (S && S.type === 'cust' && S.dirty) return toast('קודם לשמור את השינויים בכרטיס'); openPins(el.getAttribute('data-k') || ''); },
    pmode: function (el) { S.mode = el.getAttribute('data-v'); S.target = ''; S.pt = null; S.seq = null; renderSheet(); },
    ptarget: function (el) {
      var k = el.getAttribute('data-k');
      S.target = k; S.pt = !k ? null : k === 'home' ? homeLL() : ll((custBy(k) || {})['מיקום']);
      renderSheet();
      var sb = document.querySelector('.sheet .sb'); if (k && sb) sb.scrollTop = 0;
    },
    psavePin: function () {
      if (!S.pt) return;
      var v = llStr(S.pt), k = S.target;
      if (k === 'home') setSettings({'נקודת יציאה': v}, 'הבית סומן במפה');
      else { var c = custBy(k); if (c) c['מיקום'] = v; send({act: 'customer', key: k, fields: {'מיקום': v}}); toast(custName(k) + ' סומן במפה'); }
      S.target = ''; S.pt = null; renderSheet(); render();
    },
    pseq: function (el) {
      var v = el.getAttribute('data-v');
      if (v === 'stop') { if (S.seq.length) { S.ord = S.seq; S.dirty = true; } S.seq = null; }
      else if (v === 'cancel') S.seq = null;
      else S.seq = [];
      renderSheet();
    },
    pmove: function (el) {
      var k = el.getAttribute('data-k'), i = S.ord.indexOf(k), j = i + Number(el.getAttribute('data-d'));
      if (i < 0 || j < 0 || j >= S.ord.length) return;
      S.ord[i] = S.ord[j]; S.ord[j] = k; S.dirty = true; renderSheet();
    },
    pdrop: function (el) { var k = el.getAttribute('data-k'); S.ord = S.ord.filter(function (x) { return x !== k; }); S.dirty = true; renderSheet(); },
    padd: function (el) { S.ord.push(el.getAttribute('data-k')); S.dirty = true; renderSheet(); },
    psaveOrder: function () {
      var keys = S.ord.slice();
      D.customers.forEach(function (c) { var i = keys.indexOf(c.key); c['סדר חלוקה'] = i >= 0 ? String(i + 1) : ''; });
      send({act: 'routeOrder', keys: keys});
      S.dirty = false; renderSheet(); render(); toast('הסדר הקבוע נשמר');
    },

    // week
    stock: function (el) {
      var m = menuBy(el.getAttribute('data-n')); if (!m) return;
      m.stock = Math.max(0, m.stock + Number(el.getAttribute('data-d')));
      render();
      debounce('stock:' + m.name, function () { send({act: 'menu', name: m.name, field: 'stock', value: m.stock}); });
    },
    mode: function (el) { setSettings({'מצב': el.getAttribute('data-v')}, 'מצב הדף: ' + el.getAttribute('data-v')); },
    reserve: function (el) { var c = custBy(el.getAttribute('data-k')); if (c) { reserveOne(c); render(); toast('נשמר ל' + c['שם']); } },
    reserveEdit: function (el) { var c = custBy(el.getAttribute('data-k')); if (!c) return; var f = orderForm(null, c); f.items = standing(c); openSheet(f); },
    asked: function (el, e) { // the link opens the chat; here only remember that he was asked
      var a = asked(); a[el.getAttribute('data-k')] = 1; ls(askedKey(), JSON.stringify(a));
      window.open(el.getAttribute('href'), '_blank', 'noopener'); void e; setTimeout(render, 300);
    },
    skip: function (el) { var k = el.getAttribute('data-k'), l = skipped().concat([k]); setSettings({'קבועים שדילגו': D.bake + '|' + l.join(',')}, custName(k) + ' לא השבוע'); },
    unskip: function (el) { var k = el.getAttribute('data-k'), l = skipped().filter(function (x) { return x !== k; }); setSettings({'קבועים שדילגו': D.bake + '|' + l.join(',')}); },
    reserveAll: function () {
      var has = {}; D.orders.forEach(function (o) { has[keyOf(o)] = 1; });
      var n = 0;
      var sk = skipped();
      regulars().forEach(function (c) { if (c['שמירה קבועה'] === 'שומר תמיד' && !has[c.key] && sk.indexOf(c.key) < 0 && units(standing(c))) { reserveOne(c); n++; } });
      render(); toast('נשמרו ' + n + ' הזמנות');
    },
    newOrder: function () { if (D) openSheet(orderForm(null, null)); },
    orderFor: function (el) { var c = custBy(el.getAttribute('data-k')); openSheet(orderForm(null, c || {key: el.getAttribute('data-k'), 'שם': custName(el.getAttribute('data-k'))})); },
    editOrder: function (el) { var o = D.orders.filter(function (x) { return x.id === el.getAttribute('data-id'); })[0]; if (o) openSheet(orderForm(o)); },
    qty: function (el) { var n = el.getAttribute('data-n'); S.items[n] = Math.max(0, (S.items[n] || 0) + Number(el.getAttribute('data-d'))); if (!S.items[n]) delete S.items[n]; renderSheet(); },
    donor: function (el) { (S.donor = S.donor || {})[el.getAttribute('data-n')] = el.getAttribute('data-y'); renderSheet(); },
    swapStock: function (el) {
      var n = el.getAttribute('data-n'), y = el.getAttribute('data-y'), a = menuBy(n), b = menuBy(y);
      if (!a || !b || b.stock <= 0) return;
      var move = function (d) {
        a.stock += d; b.stock -= d;
        send({act: 'menu', name: n, field: 'stock', value: a.stock}); send({act: 'menu', name: y, field: 'stock', value: b.stock});
        if (S) renderSheet(); render();
      };
      move(1);
      toast('אופים עוד ' + n + ' ואחד פחות ' + y, function () { move(-1); });
    },
    giftq: function (el) { var n = el.getAttribute('data-n'), g = (S.gift[n] || 0) + 1; S.gift[n] = g > (S.items[n] || 0) ? 0 : g; renderSheet(); },
    none: function () {},
    clearPq: function () { sub.pq = ''; render(); var q = document.getElementById('pq'); if (q) q.focus(); },
    clearQ: function () { sub.q = ''; render(); var q = document.getElementById('q'); if (q) q.focus(); },
    opt: function (el) {
      var f = el.getAttribute('data-f'), v = el.getAttribute('data-v');
      if (S.type === 'settings') {
        var k = {mode: 'מצב', special: 'ספיישל השבוע'}[f];
        if (f === 'special' && v === 'בלי ספיישל') v = '';
        S.v[k] = v; S.changed[k] = 1; S.dirty = true;
      } else if (S.type === 'cust') { if (f === 'how') S.edit['מסירה'] = v; else S.edit['שמירה קבועה'] = v === 'לא' ? '' : v; S.dirty = true; }
      else if (S.type === 'gift') S.gtype = v;
      else if (S.type === 'direct') S.paid = v;
      else if (S.type === 'give') { if (f === 'gbread') { S.bread = v; var ga = asideOrder(); if (ga && ga.items[v]) S.from = v; } else S.from = v; }
      else if (S.type === 'comp') { if (f === 'ctype') S.ctype = v; else if (f === 'cbread') S.cbread = v; }
      else if (S.type === 'plan') {
        var old = S.p.special; S.p.special = v === 'בלי ספיישל' ? '' : v;
        if (old && old !== S.p.special) { delete S.p.stock[old]; delete S.p.aside[old]; }
        if (S.p.special && S.p.stock[S.p.special] === undefined) { var mm = menuBy(S.p.special); S.p.stock[S.p.special] = mm && mm.stock || 8; }
      }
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
      var gift = {}; Object.keys(s.gift).forEach(function (k) { var g = Math.min(s.gift[k], s.items[k] || 0); if (g) gift[k] = g; });
      var total = s.total !== '' ? Number(String(s.total).replace(/[^\d.]/g, '')) || 0 : orderTotal(s.items, gift);
      var key = s.key || phone9(s.phone) || ('שם:' + norm(s.name));
      var o = {id: id, time: isNew ? ymdhm(new Date()) + ':00' : null, name: s.name, phone: s.phone, delivery: s.delivery, slice: s.slice, pay: s.pay, notes: s.notes,
        total: total, items: s.items, units: units(s.items), src: 'ידני', key: key, gift: gift, giftType: Object.keys(gift).length ? s.giftType : ''};
      if (isNew) D.orders.push(o);
      else D.orders.forEach(function (x, i) { if (x.id === id) { o.time = x.time; o.src = x.src; D.orders[i] = o; } });
      ensureCust(key, s.name, s.phone);
      send({act: 'order', order: {id: id, name: s.name, phone: s.phone, delivery: s.delivery, slice: s.slice, pay: s.pay, notes: s.notes, items: s.items, total: s.total === '' ? '' : total, gift: gift, giftType: s.giftType}});
      logGifts(o);
      closeSheet(); render(); toast(isNew ? 'ההזמנה נשמרה' : 'ההזמנה עודכנה');
    },
    delOrder: function () {
      if (!S.sure) { S.sure = true; return renderSheet(); }
      var id = S.id, gone = D.orders.filter(function (x) { return x.id === id; })[0];
      D.orders = D.orders.filter(function (x) { return x.id !== id; });
      D.gifts = (D.gifts || []).filter(function (g) { return g.order !== 'order:' + id; });
      send({act: 'removeOrder', id: id});
      closeSheet(); render(); toast('ההזמנה נמחקה (נשמרה בלשונית "הזמנות שנמחקו")');
      void gone;
    },

    // set aside
    aside: function (el) {
      var n = el.getAttribute('data-n'), d = Number(el.getAttribute('data-d')), a = asideOrder();
      if (!a) { a = {id: nid('s'), time: ymdhm(new Date()) + ':00', name: ASIDE, phone: '', delivery: '', slice: '', pay: '', notes: '', total: 0, items: {}, units: 0, src: ASIDE, key: '', gift: {}}; D.orders.push(a); }
      a.items[n] = Math.max(0, (a.items[n] || 0) + d); if (!a.items[n]) delete a.items[n];
      a.units = units(a.items);
      render();
      debounce('aside', syncAside);
    },
    give: function (el) {
      var a = asideOrder(), first = a ? Object.keys(a.items).filter(function (b) { return a.items[b] > 0; })[0] : '', b = el.getAttribute('data-n') || first;
      if (!b) return;
      openSheet({type: 'give', bread: b, from: a && a.items[b] ? b : first || 'כלום, מהמלאי', q: ''});
    },
    givePick: function (el) {
      var k = el.getAttribute('data-k'), b = S.bread, from = S.from, a = asideOrder();
      if (a && a.items[from]) { a.items[from]--; if (!a.items[from]) delete a.items[from]; a.units = units(a.items); }
      var o = sales().filter(function (x) { return keyOf(x) === k; })[0];
      if (o) { o.items[b] = (o.items[b] || 0) + 1; o.units = units(o.items); o.total = orderTotal(o.items, o.gift); sendOrder(o); }
      else {
        var c = custBy(k) || {key: k, 'שם': custName(k)}, last = c.last || {};
        o = {id: nid('m'), time: ymdhm(new Date()) + ':00', name: c['שם'], phone: c['טלפון'] || '', delivery: last.delivery || c['איסוף או חלוקה'] || '', slice: last.slice || c['פרוסה'] || '',
          pay: validPay(c['תשלום מועדף']) || '', notes: '', items: {}, units: 1, src: 'ידני', key: k, gift: {}};
        o.items[b] = 1; o.total = orderTotal(o.items);
        D.orders.push(o); sendOrder(o);
      }
      if (a && from !== 'כלום, מהמלאי') syncAside();
      closeSheet(); render(); toast(b + ' עבר ל' + custName(k) + (from !== b && from !== 'כלום, מהמלאי' ? ', ו' + from + ' חזר למכירה' : ''));
    },
    comp: function (el) { var p = onPrev(); openSheet({type: 'comp', key: el.getAttribute('data-k'), ctype: p ? DISCOUNT : 'לחם חינם כפיצוי', cbread: '', amount: '', note: '', bake: payBake(), only: p}); },
    saveComp: function () {
      var s = S;
      if (s.ctype === DISCOUNT) {
        var v = Number(String(s.amount).replace(/[^\d.]/g, '')); if (!v) return;
        var c = custBy(s.key), gid = nid('g');
        D.gifts = D.gifts || [];
        D.gifts.push({day: ymd(new Date()), who: c && c['טלפון'] || custName(s.key), key: s.key, type: DISCOUNT, value: v, note: s.note, bake: s.bake || D.bake, gid: gid});
        send({act: 'gift', phone: c && c['טלפון'] || '', name: custName(s.key), type: DISCOUNT, value: v, note: s.note, bake: s.bake || D.bake, gid: gid});
        closeSheet(); render(); toast('ירד ' + nis(v) + ' מהחוב של ' + custName(s.key));
        return;
      }
      var b = s.cbread, o = sales().filter(function (x) { return keyOf(x) === s.key; })[0];
      if (!o) {
        var cu = custBy(s.key) || {key: s.key, 'שם': custName(s.key)}, last = cu.last || {};
        o = {id: nid('m'), time: ymdhm(new Date()) + ':00', name: cu['שם'], phone: cu['טלפון'] || '', delivery: last.delivery || cu['איסוף או חלוקה'] || '', slice: last.slice || cu['פרוסה'] || '',
          pay: validPay(cu['תשלום מועדף']) || '', notes: '', items: {}, units: 0, src: 'ידני', key: s.key, gift: {}};
        D.orders.push(o);
      }
      o.gift = o.gift || {};
      if ((o.gift[b] || 0) >= (o.items[b] || 0)) o.items[b] = (o.items[b] || 0) + 1; // every loaf of it is already free: add one more
      o.gift[b] = (o.gift[b] || 0) + 1;
      o.giftType = s.ctype; o.units = units(o.items); o.total = orderTotal(o.items, o.gift);
      if (s.note) o.notes = [o.notes, s.note].filter(Boolean).join(' · ');
      sendOrder(o); logGifts(o);
      closeSheet(); render(); toast(b + ' בחינם ל' + custName(s.key));
    },
    ungift: function (el) {
      var g = el.getAttribute('data-g');
      D.gifts = (D.gifts || []).filter(function (x) { return (x.gid || x.order) !== g; });
      send({act: 'ungift', gid: g}); render(); toast('הפיצוי בוטל');
    },

    // payments
    payNow: function (el) {
      var k = el.getAttribute('data-k'), b = TAB === 'pay' ? dueOf(k) : balance(k);
      if (b <= 0.004) return;
      addPay(k, b, el.getAttribute('data-m'), '');
      if (TAB === 'pay' && !S) return flash(k);
      toast(custName(k) + ' שילם ' + nis(b) + ' ב' + el.getAttribute('data-m'), function () { A.unpay({getAttribute: function () { return LASTPAY; }}); });
    },
    payOther: function (el) { var k = el.getAttribute('data-k'), b = TAB === 'pay' && !S ? dueOf(k) : balance(k); openSheet({type: 'amount', key: k, due: b, amount: b > 0 ? String(b) : '', method: 'מזומן', note: '', back: S}); },
    saveAmount: function () {
      var s = S, a = Number(String(s.amount).replace(/[^\d.]/g, ''));
      if (!a) return;
      addPay(s.key, a, s.method, s.note);
      if (s.back) { S = s.back; renderSheet(); } else closeSheet();
      if (TAB === 'pay' && !S) return flash(s.key);
      toast('נרשם ' + nis(a) + ' ב' + s.method);
    },
    cancelOrd: function (el) {
      var k = el.getAttribute('data-k'), os = payList().filter(function (o) { return keyOf(o) === k; });
      openSheet({type: 'cancel', key: k, id: os.length === 1 ? os[0].id : '', reason: ''});
    },
    saveCancel: function () {
      var s = S, why = String(s.reason || '').trim();
      if (!s.id || !why) return;
      var drop = function (l) { return l.filter(function (x) { return x.id !== s.id; }); };
      D.orders = drop(D.orders); if (D.prev) D.prev.orders = drop(D.prev.orders);
      D.gifts = (D.gifts || []).filter(function (g) { return g.order !== 'order:' + s.id; });
      send({act: 'removeOrder', id: s.id});
      var c = custBy(s.key), line = 'ביטל הזמנה ' + dm(payBake()) + ': ' + why;
      var notes = (c && c['הערות'] ? c['הערות'] + '\n' : '') + line;
      if (c) c['הערות'] = notes; else D.customers.push({key: s.key, 'שם': custName(s.key), 'הערות': notes});
      send({act: 'customer', key: s.key, fields: {'הערות': notes}});
      closeSheet(); render(); toast('ההזמנה בוטלה והסיבה נשמרה בהערות');
    },
    adjust: function (el) { var k = el.getAttribute('data-k'); openSheet({type: 'adj', key: k, dir: 'add', amount: '', note: '', back: S}); },
    saveAdj: function () {
      var s = S, a = Number(String(s.amount).replace(/[^\d.]/g, ''));
      if (!a) return;
      addPay(s.key, s.dir === 'add' ? -a : a, ADJ, s.note);
      if (s.back) { S = s.back; renderSheet(); } else closeSheet();
      toast((s.dir === 'add' ? 'נוסף לחוב ' : 'ירד מהחוב ') + nis(a));
    },
    unpay: function (el) {
      var pid = el.getAttribute('data-p');
      D.payments = D.payments.filter(function (p) { return p.pid !== pid; });
      send({act: 'unpay', pid: pid}); render(); toast('התשלום בוטל');
    },

    // customers
    histAll: function () { S.histAll = true; renderSheet(); },
    histRetry: function (el) { delete HIST[el.getAttribute('data-k')]; loadHist(el.getAttribute('data-k')); renderSheet(); },
    newCust: function (el) {
      var q = el.getAttribute('data-q') || '', isPh = /^[\d\s+-]{9,}$/.test(q);
      openSheet({type: 'newcust', name: isPh ? '' : q, phone: isPh ? q : '', addr: '', notes: '', back: S && S.type === 'direct' ? S : null});
    },
    saveNewCust: function () {
      var s = S, name = String(s.name).trim(), p9 = phone9(s.phone);
      if (!name || (s.phone && !p9)) return;
      var key = p9 || ('שם:' + norm(name));
      if (custBy(key)) { toast('הלקוח כבר קיים'); return A.cust({getAttribute: function () { return key; }}); }
      var phone = p9 ? '0' + p9.slice(0, 2) + '-' + p9.slice(2) : '';
      var f = {'שם': name, 'נוסף ידנית': ymd(new Date())};
      if (s.addr) f['יישוב / כתובת'] = s.addr;
      if (s.notes) f['הערות'] = s.notes;
      if (phone) f['טלפון'] = phone;
      var c = {key: key, 'שם': name, 'טלפון': phone, 'סטטוס': 'חדש', 'יישוב / כתובת': s.addr, 'הערות': s.notes, 'נוסף ידנית': f['נוסף ידנית']};
      D.customers.push(c);
      send({act: 'customer', key: key, fields: f});
      HIST[key] = {orders: [], breads: {}};
      if (s.back) { S = s.back; S.key = key; S.q = ''; renderSheet(); }
      else A.cust({getAttribute: function () { return key; }});
      render(); toast('הלקוח נוסף');
    },
    directFor: function (el) { var k = el.getAttribute('data-k') || ''; var f = directForm(null, k); f.fixed = !!k; openSheet(f); },
    dpick: function (el) { S.key = el.getAttribute('data-k'); S.q = ''; renderSheet(); },
    dunpick: function () { S.key = ''; S.q = ''; renderSheet(); var q = document.getElementById('dq'); if (q) q.focus(); },
    dqty: function (el) { var n = el.getAttribute('data-n'); S.items[n] = Math.max(0, (S.items[n] || 0) + Number(el.getAttribute('data-d'))); if (!S.items[n]) delete S.items[n]; renderSheet(); },
    editDirect: function (el) { var x = (D.direct || []).filter(function (d) { return d.id === el.getAttribute('data-id'); })[0]; if (x) openSheet(directForm(x)); },
    saveDirect: function () {
      var s = S, from = D.track || set('מעקב תשלומים מתאריך') || D.bake;
      if (!s.key || !units(s.items) || !s.day) return;
      var total = s.total !== '' ? Number(String(s.total).replace(/[^\d.]/g, '')) || 0 : orderTotal(s.items);
      var list = D.direct = D.direct || [], old = list.filter(function (d) { return d.id === s.id; })[0];
      var x = old || {id: nid('d'), fresh: true};
      var charge = function (d, sign) { if (d && d.day >= from) D.charged[d.key] = r2((D.charged[d.key] || 0) + sign * d.total); };
      charge(old, -1);
      x.day = s.day; x.key = s.key; x.name = custName(s.key); x.items = JSON.parse(JSON.stringify(s.items)); x.total = r2(total); x.note = s.note;
      if (!old) list.push(x);
      charge(x, 1);
      if (!old && total > 0 && s.day >= from && s.paid) { // paid on the spot: a payment row of its own
        x.pid = nid('p');
        D.payments.push({time: ymdhm(new Date()), bake: s.day, key: s.key, name: x.name, amount: x.total, method: s.paid, note: DIRECT, pid: x.pid});
        send({act: 'pay', pid: x.pid, key: s.key, name: x.name, amount: x.total, method: s.paid, note: DIRECT, bake: s.day});
      }
      send({act: 'direct', sale: {id: x.id, day: x.day, key: x.key, name: x.name, items: x.items, total: x.total, note: x.note, pid: x.pid || ''}});
      var back = s.back; S = back && back.type === 'cust' ? back : null;
      if (S) renderSheet(); else closeSheet();
      render(); toast(old ? 'המכירה עודכנה' : 'נרשם: ' + itemsText(x.items) + ' ל' + x.name);
    },
    delDirect: function () {
      if (!S.sure) { S.sure = true; return renderSheet(); }
      var s = S, from = D.track || set('מעקב תשלומים מתאריך') || D.bake, x = (D.direct || []).filter(function (d) { return d.id === s.id; })[0];
      if (!x) return closeSheet();
      D.direct = D.direct.filter(function (d) { return d !== x; });
      if (x.day >= from) D.charged[x.key] = r2((D.charged[x.key] || 0) - x.total);
      if (x.pid) { D.payments = D.payments.filter(function (p) { return p.pid !== x.pid; }); send({act: 'unpay', pid: x.pid}); }
      send({act: 'undirect', id: x.id});
      S = s.back && s.back.type === 'cust' ? s.back : null;
      if (S) renderSheet(); else closeSheet();
      render(); toast('המכירה נמחקה' + (x.pid ? ' וגם התשלום שלה' : ''));
    },
    cust: function (el) {
      var c = custBy(el.getAttribute('data-k')) || {};
      loadHist(el.getAttribute('data-k'));
      openSheet({type: 'cust', key: el.getAttribute('data-k'), dirty: false, edit: {'שם': c['שם'] || '', 'טלפון': c['טלפון'] || '', 'יישוב / כתובת': c['יישוב / כתובת'] || '', 'הערת מסירה': c['הערת מסירה'] || '', 'הערות': c['הערות'] || '',
        'שמירה קבועה': c['שמירה קבועה'] || '', 'לחם קבוע': c['לחם קבוע'] || '', 'יום הולדת': c['יום הולדת'] || '', 'מסירה': c['מסירה'] || ''}});
    },
    std: function (el) {
      var parts = String(S.edit['לחם קבוע'] || '').split(';'), it = parseItems(parts[0]), n = el.getAttribute('data-n');
      it[n] = Math.max(0, (it[n] || 0) + Number(el.getAttribute('data-d'))); if (!it[n]) delete it[n];
      parts[0] = itemsText(it, ', '); S.edit['לחם קבוע'] = parts[0] ? parts.join(';') : ''; S.dirty = true; renderSheet();
    },
    saveCust: function () {
      var c = custBy(S.key), f = {};
      Object.keys(S.edit).forEach(function (k) { if (!c || String(c[k] || '') !== String(S.edit[k])) f[k] = S.edit[k]; });
      if (f['טלפון']) {
        var p9 = phone9(f['טלפון']);
        if (!p9) { toast('הטלפון לא נראה כמו מספר נייד'); return; }
        f['טלפון'] = S.edit['טלפון'] = '0' + p9.slice(0, 2) + '-' + p9.slice(2);
        if (c && phone9(c['טלפון']) === p9) delete f['טלפון'];
      }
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
    newPlan: function () { openSheet(planForm(null)); },
    editPlan: function (el) { var p = (D.plans || []).filter(function (x) { return x.id === el.getAttribute('data-id'); })[0]; if (p) openSheet(planForm(p)); },
    pq: function (el) {
      var f = el.getAttribute('data-f'), n = el.getAttribute('data-n'), d = Number(el.getAttribute('data-d')), p = S.p;
      p[f][n] = Math.max(0, (p[f][n] || 0) + d);
      if (f === 'aside' && p.aside[n] > (p.stock[n] || 0)) p.stock[n] = p.aside[n]; // what is set aside is baked too
      if (f === 'stock' && (p.aside[n] || 0) > p.stock[n]) p.aside[n] = p.stock[n];
      if (!p.aside[n]) delete p.aside[n];
      renderSheet();
    },
    savePlan: function () {
      var p = S.p, back = S.back;
      Object.keys(p.stock).forEach(function (b) { if (!planBreads(p).some(function (m) { return m.name === b; })) delete p.stock[b]; });
      Object.keys(p.aside).forEach(function (b) { if (!p.stock[b]) delete p.aside[b]; });
      D.plans = (D.plans || []).filter(function (x) { return x.id !== p.id; }).concat([p]);
      send({act: 'plan', plan: p});
      S = back; if (S) renderSheet(); else closeSheet();
      toast('האפייה של ' + dayLabel(p.bake) + ' נשמרה');
    },
    delPlan: function () {
      if (!S.sure) { S.sure = true; return renderSheet(); }
      var id = S.p.id;
      D.plans = (D.plans || []).filter(function (x) { return x.id !== id; });
      send({act: 'unplan', id: id});
      S = S.back; if (S) renderSheet(); else closeSheet();
      toast('האפייה המתוכננת נמחקה');
    },
    advNo: function () { S.advSure = false; renderSheet(); },
    advance: function () {
      if (!S.advSure) { S.advSure = true; return renderSheet(); }
      var next = plans().filter(function (p) { return p.bake > D.bake; })[0];
      if (!next) return;
      if (Q.length && !DEMO) return toast('יש שינויים שעוד לא נשלחו. רגע, ונסה שוב');
      syncState('busy');
      call({act: 'advance'}).then(function (res) {
        if (!res || !res.ok) throw new Error(res && res.message || 'שגיאה');
        if (res.load && res.load.ok) { D = res.load; ls(LS.data, JSON.stringify(D)); } else advanceLocal(next);
        PAST = {}; sub.day = ''; sub.pd = '';
        closeSheet(); render(); toast('עברת לאפייה של ' + dayLabel(D.bake));
      }).catch(function (e) { syncState(); toast(navigator.onLine ? 'לא הצליח: ' + e.message : 'אין קליטה. המעבר צריך חיבור, נסה שוב'); });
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
      D.payments.filter(function (p) { return String(p.time).slice(0, 7) === k && !isAdj(p); }).forEach(function (p) {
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
  // a payment from the payments tab: just a small green check for a moment, on its own
  function flash() {
    render();
    var old = document.querySelector('.okm'); if (old) old.remove();
    var m = document.createElement('div'); m.className = 'okm'; m.setAttribute('role', 'status'); m.setAttribute('aria-label', 'נרשם'); m.innerHTML = I.ok;
    document.body.appendChild(m); setTimeout(function () { m.remove(); }, 1100);
  }
  function addPay(key, amount, method, note) {
    var pid = nid('p'); LASTPAY = pid;
    var c = custBy(key);
    var day = TAB === 'pay' ? payBake() : D.bake;
    D.payments.push({time: ymdhm(new Date()), bake: day, key: key, name: custName(key), amount: r2(amount), method: method, note: note, pid: pid});
    send({act: 'pay', pid: pid, key: key, name: c && c['שם'] || custName(key), amount: r2(amount), method: method, note: note, bake: day});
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
  function syncAside() {
    clearTimeout(timers.aside);
    var a = asideOrder();
    if (!a) return;
    if (!units(a.items)) { D.orders = D.orders.filter(function (x) { return x !== a; }); if (a.sent) send({act: 'removeOrder', id: a.id}); render(); return; }
    a.sent = true; sendOrder(a);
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
    if (t.id === 'pq') { sub.pq = t.value; patch(document.getElementById('view'), vPay()); return; }
    if (t.id === 'q') {
      sub.q = t.value;
      var v = document.getElementById('view'), keep = t.selectionStart;
      patch(v, vPeople()); void keep;
      return;
    }
    if (!S) return;
    if (t.id === 'oq' || t.id === 'gq' || t.id === 'pinq' || t.id === 'dq') { S.q = t.value; renderSheet(); return; }
    if (t.hasAttribute('data-f')) { S[t.getAttribute('data-f')] = t.value; if (S.type === 'amount' || S.type === 'adj' || S.type === 'cancel' || S.type === 'comp' || S.type === 'direct' || S.type === 'newcust' || t.getAttribute('data-f') === 'total') renderSheet(); return; }
    if (t.hasAttribute('data-p') && S.type === 'plan') {
      var pv = t.value; if (t.type === 'datetime-local') pv = pv.replace('T', ' ');
      S.p[t.getAttribute('data-p')] = pv;
      if (t.type === 'date') renderSheet();
      return;
    }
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
  document.addEventListener('change', function (e) {
    if (e.target.id === 'rdep') { if (/^\d{1,2}:\d{2}$/.test(e.target.value)) setSettings({'שעת יציאה לחלוקה': e.target.value}); return; }
    if (e.target.id !== 'daysel') return;
    sub.day = e.target.value; render();
    if (sub.day && !pastOf(sub.day)) {
      var d = sub.day;
      call({act: 'day', bake: d}).then(function (res) { PAST[d] = res && res.ok ? res.orders : []; render(); })
        .catch(function () { toast('אין חיבור. נסה שוב'); sub.day = ''; render(); });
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

  start(); // last, so every var above is set before the first render
})();
