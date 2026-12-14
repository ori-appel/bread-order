/**
 * הלחם של השכן: השרת של אפליקציית הניהול (hashachen.pages.dev/admin).
 * קובץ שני באותו פרויקט Apps Script, ליד Code.gs.
 *
 * כל בקשה מהאפליקציה מגיעה ל־doPost עם {admin: <מפתח>, act: ...}.
 * המפתח נשמר ב־Script Properties ורק מי שמחזיק אותו יכול לקרוא או לשנות.
 * כדי לראות את המפתח ואת הקישור לטלפון: בוחרים adminKey למעלה ולוחצים Run, ואז View > Logs.
 */
var ASIDE = 'בצד'; // bread put aside by Ori: a row in "הזמנות" with this name and source, never a customer or a sale
var ADM = {pay: 'תשלומים', removed: 'הזמנות שנמחקו', plans: 'אפיות הבאות', site: 'https://hashachen.pages.dev/admin/'};
// a bake planned ahead. The day after the current bake (from 00:00) the nearest one becomes the current bake.
var PLAN_HEAD = ['תאריך אפייה', 'פתיחה', 'סגירה', 'ספיישל', 'מלאי', 'בצד', 'מזהה'];
var PAY_METHODS = ['מזומן', 'ביט', 'פייבוקס', 'העברה'];
// a manual balance fix from the customer card: negative adds to the debt, positive takes off. Not income.
var PAY_ADJ = 'תיקון יתרה';
var PAY_HEAD = ['זמן', 'תאריך אפייה', 'לקוח', 'שם', 'סכום ₪', 'אמצעי', 'הערה', 'מזהה'];
// settings rows the app uses, added once by setup with these defaults
var ADMIN_SETTINGS = [
  ['מע״מ %', '18', 'אחוז המע״מ. המחירים בתפריט כוללים אותו.'],
  ['עמלת ביט %', '0.8', 'כמה ביט לוקח מכל העברה.'],
  ['עמלת פייבוקס %', '0', 'חשבון פרטי, בלי עמלה. אם תעבור לעסקי, לשנות כאן.'],
  ['מעקב תשלומים מתאריך', '', 'מאיזה תאריך אפייה האפליקציה סופרת חובות. הזמנות לפני כן לא נחשבות.'],
  ['מורידים מהם כשחסר', 'זרעים, כוסמין, ספיישל', 'כשלחם נגמר ומוסיפים אותו להזמנה, האפליקציה מציעה לאפות עוד אחד במקום אחד מאלה.']
];
// ingredients + bag per loaf, before VAT (from the profit report). Editable in "תפריט" > "עלות לכיכר".
var BREAD_COST = {'כוסמין': 3.27, 'זיתים': 6.01, 'כפרי': 2.61, 'זרעים': 3.19, 'צימוקים אגוזים': 5.9,
  'פולנטה פלפל שחור': 2.98, 'אגוזי מלך עטוף בפרג': 4.2, 'איטלקי': 6.17};

function admin_(body) {
  if (!adminOk_(body.admin)) return {ok: false, error: 'key'};
  try {
    if (body.act === 'load') return adminLoad_();
    if (body.act === 'day') return adminDay_(String(body.bake || ''));
    if (body.act === 'hist') return admHist_(String(body.key || ''));
    if (body.act === 'advance') { var adv = advanceBake_(true); if (adv.ok) adv.load = adminLoad_(); return adv; }
    var lock = LockService.getDocumentLock();
    if (!lock.tryLock(30000)) return {ok: false, error: 'busy'};
    try {
      var res;
      switch (body.act) {
        case 'settings': res = admSettings_(body.values || {}); break;
        case 'menu': res = admMenu_(body); break;
        case 'order': res = admOrder_(body.order || {}); break;
        case 'removeOrder': res = admRemoveOrder_(body.id); break;
        case 'pay': res = admPay_(body); break;
        case 'unpay': res = admUnpay_(body.pid); break;
        case 'customer': res = admCustomer_(body); break;
        case 'gift': res = admGift_(body); break;
        case 'ungift': res = admUngift_(body.gid); break;
        case 'plan': res = admPlan_(body.plan || {}); break;
        case 'unplan': res = admUnplan_(body.id); break;
        case 'route': res = admRoute_(body.ev || {}); break;
        case 'routeOrder': res = admRouteOrder_(body.keys || []); break;
        case 'direct': res = admDirect_(body.sale || {}); break;
        case 'undirect': res = admUndirect_(body.id); break;
        default: return {ok: false, error: 'act'};
      }
      SpreadsheetApp.flush();
      CacheService.getScriptCache().remove(CACHE_KEY);
      return res || {ok: true};
    } finally {
      try { lock.releaseLock(); } catch (e) {}
    }
  } catch (err) {
    return {ok: false, error: 'server', message: String(err && err.message || err)};
  }
}

function adminOk_(k) {
  var s = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  return !!s && typeof k === 'string' && k === s;
}

/** מריצים מהעורך: יוצר מפתח (אם אין) ומדפיס את הקישור שפותחים פעם אחת בטלפון ובמחשב. */
function adminKey() {
  var p = PropertiesService.getScriptProperties();
  var k = p.getProperty('ADMIN_KEY');
  if (!k) { k = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8); p.setProperty('ADMIN_KEY', k); }
  Logger.log('הקישור לאפליקציה (לפתוח פעם אחת בכל מכשיר, לא לשלוח לאף אחד):\n' + ADM.site + '#k=' + k);
  return k;
}
/** אם הקישור דלף: מריצים פעם אחת, והמפתח הישן מפסיק לעבוד. */
function adminNewKey() {
  PropertiesService.getScriptProperties().deleteProperty('ADMIN_KEY');
  return adminKey();
}

function setupAdmin_() {
  var ss = ss_();
  adminKey();
  // settings rows
  var st = ss.getSheetByName(SH.settings);
  var keys = st.getRange(1, 1, Math.max(st.getLastRow(), 1), 1).getDisplayValues().map(function (r) { return r[0].trim(); });
  ADMIN_SETTINGS.forEach(function (s) {
    if (keys.indexOf(s[0]) >= 0) return;
    var r = st.getLastRow() + 1;
    var v = s[0] === 'מעקב תשלומים מתאריך' ? bakeDate_() : s[1];
    st.getRange(r, 2).setNumberFormat('@');
    st.getRange(r, 1, 1, 3).setValues([[s[0], v, s[2]]]);
  });
  // menu: cost per loaf
  var menu = ss.getSheetByName(SH.menu);
  var mh = ensureColumns_(menu, ['עלות לכיכר']);
  var cc = mh.indexOf('עלות לכיכר') + 1;
  menu.getRange(1, cc).setFontWeight('bold').setBackground('#f3e4c4').setNote('חומרי גלם ושקית לכיכר, בלי מע״מ. מהדוח, אפשר לעדכן.');
  var n = Math.max(menu.getLastRow() - 1, 1);
  var names = menu.getRange(2, 1, n, 1).getDisplayValues();
  var costs = menu.getRange(2, cc, n, 1).getDisplayValues();
  menu.getRange(2, cc, n, 1).setValues(costs.map(function (c, i) {
    var nm = String(names[i][0]).trim();
    return [c[0] !== '' ? c[0] : (BREAD_COST[nm] !== undefined ? BREAD_COST[nm] : '')];
  }));
  // payments
  var ps = ss.getSheetByName(ADM.pay);
  if (!ps) {
    ps = ss.insertSheet(ADM.pay);
    ps.setRightToLeft(true);
    ps.getRange('A:D').setNumberFormat('@');
    ps.getRange('H:H').setNumberFormat('@');
    ps.getRange(1, 1, 1, PAY_HEAD.length).setValues([PAY_HEAD]);
    styleHeader_(ps, PAY_HEAD.length);
    ps.setFrozenRows(1);
    ps.getRange('A1').setNote('נרשם מהאפליקציה בכל לחיצה על "שילם". אפשר גם לתקן ידנית.');
    ps.getRange('F2:F').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(PAY_METHODS, true).setAllowInvalid(true).build());
  }
  plansSheet_();
  if (!ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'nextBakeTick'; })) {
    ScriptApp.newTrigger('nextBakeTick').timeBased().everyHours(1).create();
  }
}

// one row of "הזמנות" -> what the app needs. Gift breads (column "פינוק") are baked and counted in stock,
// but are not charged: the calculated total leaves them out.
function orderRow_(r, oh, price) {
  var c = function (n) { var i = oh.indexOf(n); return i >= 0 ? r[i] : ''; };
  var num = function (v) { return Number(String(v).replace(/[^\d.\-]/g, '')) || 0; };
  var items = {}, units = 0, calc = 0;
  oh.forEach(function (h, j) {
    if (!h || ORDER_COLS.indexOf(h) >= 0) return;
    var q = Number(r[j]) || 0;
    if (q > 0) { items[h] = q; units += q; calc += q * (price[h] || price[breadName_(h)] || 0); }
  });
  var gp = String(c('פינוק')).split(' · '), gift = parseItems_(gp[0]), giftType = (gp[1] || '').trim() === 'פיצוי' ? 'לחם חינם כפיצוי' : 'לחם מתנה';
  Object.keys(gift).forEach(function (b) { calc -= Math.min(gift[b], items[b] || 0) * (price[b] || price[breadName_(b)] || 0); });
  var t = String(c('סה״כ ₪')).trim();
  return {bake: ymd_(r[1]).day || String(r[1]).trim(), id: c('מזהה'), time: c('זמן'), name: c('שם'), phone: c('טלפון'),
    delivery: c('איסוף או חלוקה'), slice: c('פרוסה'), pay: c('תשלום'), notes: c('הערה'), total: t !== '' ? num(t) : Math.max(0, calc),
    items: items, units: units, gift: gift, giftType: Object.keys(gift).length ? giftType : '', src: c('מקור'),
    device: c('מכשיר'), visit: c('ביקור'), from: c('הגיע מ')};
}
function priceMap_() {
  var price = {};
  ss_().getSheetByName(SH.menu).getDataRange().getDisplayValues().slice(1).forEach(function (r) { price[String(r[0]).trim()] = Number(String(r[4]).replace(/[^\d.]/g, '')) || 0; });
  return price;
}

// a past bake day, read only: from the order page, or from the old forms
function adminDay_(day) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) return {ok: false, error: 'invalid'};
  var ss = ss_(), price = priceMap_();
  var od = ss.getSheetByName(SH.orders).getDataRange().getDisplayValues();
  var oh = od[0].map(function (h) { return String(h).trim(); });
  var orders = [];
  od.slice(1).forEach(function (r) { var o = orderRow_(r, oh, price); if (o.bake === day && (o.name || o.phone)) orders.push(o); });
  if (!orders.length) {
    var hs = ss.getSheetByName(SH.history);
    if (hs && hs.getLastRow() > 1) hs.getRange(2, 1, hs.getLastRow() - 1, HIST_HEAD.length).getDisplayValues().forEach(function (r, i) {
      if (ymd_(r[0]).day !== day) return;
      var items = parseItems_(r[3]), u = 0; Object.keys(items).forEach(function (b) { u += items[b]; });
      orders.push({bake: day, id: 'h' + i, time: '', name: r[1], phone: r[2], delivery: r[6], slice: r[7], pay: r[8], notes: r[9],
        total: Number(String(r[5]).replace(/[^\d.]/g, '')) || 0, items: items, units: u, gift: {}, src: 'היסטוריה'});
    });
  }
  return {ok: true, day: day, orders: orders};
}

// ---------------- load: everything the app shows, in one call ----------------
function adminLoad_() {
  advanceBake_(false); // in case the hourly check has not run yet
  var ss = ss_();
  var set = settings_();
  var bake = set['תאריך אפייה'] || '';
  var settingsRows = ss.getSheetByName(SH.settings).getDataRange().getDisplayValues().slice(1)
    .filter(function (r) { return r[0]; }).map(function (r) { return [r[0].trim(), r[1], r[2] || '']; });

  // menu, every row
  var md = ss.getSheetByName(SH.menu).getDataRange().getDisplayValues();
  var mh = md[0].map(function (h) { return String(h).trim(); });
  var mc = function (n) { return mh.indexOf(n); };
  var num = function (v) { return Number(String(v).replace(/[^\d.\-]/g, '')) || 0; };
  var menu = md.slice(1).filter(function (r) { return r[0]; }).map(function (r) {
    return {name: r[0].trim(), spec: r[1], full: r[2], price: num(r[4]), stock: num(r[5]), img: r[6],
      inMenu: String(r[7]).trim() !== 'לא', type: mc('סוג') >= 0 ? r[mc('סוג')] : 'קבוע',
      popular: mc('פופולרי') >= 0 && String(r[mc('פופולרי')]).trim() === 'כן',
      cost: mc('עלות לכיכר') >= 0 ? num(r[mc('עלות לכיכר')]) : (BREAD_COST[r[0].trim()] || 0)};
  });
  var price = {};
  menu.forEach(function (m) { price[m.name] = m.price; });

  // orders: give every row of this bake date an id the app can point at
  var osh = ss.getSheetByName(SH.orders);
  var oh = ensureColumns_(osh, ['מזהה']);
  var od = osh.getDataRange().getDisplayValues();
  var oc = function (n) { return oh.indexOf(n); };
  var idc = oc('מזהה');
  od.forEach(function (r, i) {
    if (i === 0 || String(r[1]).trim() !== bake || r[idc] || !(r[oc('שם')] || r[oc('טלפון')])) return;
    r[idc] = newId_('a');
    osh.getRange(i + 1, idc + 1).setNumberFormat('@').setValue(r[idc]);
  });

  // who is who (the same matching as the customers tab)
  var custs = computeCustomers_();
  var keyOf = ROW_KEYS_;
  var track = set['מעקב תשלומים מתאריך'] || bake;
  var charged = {}; // earlier tracked weeks, per customer
  var orders = [], before = [];
  od.slice(1).forEach(function (r, i) {
    var o = orderRow_(r, oh, price);
    o.key = o.src === ASIDE ? '' : keyOf[o.id] || keyOf['#' + (i + 2)] || '';
    if (o.bake === bake) orders.push(o);
    else if (o.bake < bake && /^\d{4}-/.test(o.bake) && (o.name || o.phone)) {
      before.push(o);
      if (track && o.bake >= track && o.key) charged[o.key] = (charged[o.key] || 0) + o.total;
    }
  });
  // bread sold directly: every sale since payments are tracked is charged (the payment, if any, is its own row)
  var direct = directList_();
  direct.forEach(function (d) { if (track && d.day >= track && d.key) charged[d.key] = (charged[d.key] || 0) + d.total; });
  // the bake before this one stays at hand (who ordered, what, who paid) until the next switch
  var prevDay = before.reduce(function (m, o) { return o.src !== ASIDE && o.bake > m ? o.bake : m; }, '');
  var prev = prevDay ? {day: prevDay, label: label_(prevDay), orders: before.filter(function (o) { return o.bake === prevDay; })} : null;

  // customers: the calculated columns plus your own
  var cs = ss.getSheetByName(SH.customers);
  var cd = cs ? cs.getDataRange().getDisplayValues() : [[]];
  var ch = cd[0].map(function (h) { return String(h).trim(); });
  var customers = cd.slice(1).filter(function (r) { return r[ch.indexOf('מזהה')]; }).map(function (r) {
    var o = {};
    ch.forEach(function (h, j) { if (h && r[j] !== '') o[h] = r[j]; });
    o.key = r[ch.indexOf('מזהה')];
    if (o['טלפון עדכני']) o['טלפון'] = o['טלפון עדכני'];
    o.last = LAST_ITEMS_[o.key] || null;
    if (o['שמירה קבועה']) o.recent = RECENT_ITEMS_[o.key] || [];
    return o;
  });

  // payments
  var payments = [];
  var ps = ss.getSheetByName(ADM.pay);
  if (ps && ps.getLastRow() > 1) {
    ps.getRange(2, 1, ps.getLastRow() - 1, PAY_HEAD.length).getDisplayValues().forEach(function (r) {
      if (!r[2] && !r[3]) return;
      payments.push({time: r[0], bake: ymd_(r[1]).day || r[1], key: r[2] || keyFor_('', r[3]), name: r[3],
        amount: num(r[4]), method: r[5], note: r[6], pid: r[7]});
    });
  }

  // unfinished carts of this bake date
  var drafts = [];
  var ds = ss.getSheetByName(SH.drafts);
  if (ds && ds.getLastRow() > 1) {
    ds.getRange(2, 1, ds.getLastRow() - 1, 8).getDisplayValues().forEach(function (r) {
      if (String(r[1]).trim() === bake) drafts.push({time: r[0], name: r[2], phone: r[3], device: r[4], cart: r[5], why: r[6]});
    });
  }

  // gifts
  var gifts = [];
  var gs = ss.getSheetByName(SH.gifts);
  if (gs && gs.getLastRow() > 1) {
    gs.getRange(2, 1, gs.getLastRow() - 1, 7).getDisplayValues().forEach(function (r) {
      if (r[1]) gifts.push({day: ymd_(r[0]).day || r[0], who: r[1], key: keyFor_(r[1], r[1]), type: r[2], value: r[3], note: r[4],
        bake: ymd_(r[5]).day || '', order: r[6]});
    });
  }

  return {ok: true, now: Date.now(), bake: bake, bakeLabel: label_(bake), settings: set, settingsRows: settingsRows,
    menu: menu, orders: orders, customers: customers, charged: charged, payments: payments, drafts: drafts,
    gifts: gifts, track: track, prev: prev, direct: direct, plans: plans_(), stats: adminStats_(), payMethods: PAY_METHODS, giftTypes: GIFT_TYPES, delivery: DELIVERY,
    route: routeLog_()};
}

// numbers per bake day for the stats screen (weeks and months): the old forms and the order page. Cached 10 minutes.
function adminStats_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('admin-stats-v4');
  if (hit) return JSON.parse(hit);
  var ss = ss_();
  var days = {};
  var add = function (day, items, total) {
    if (!day) return;
    var d = days[day] || (days[day] = {day: day, total: 0, units: 0, orders: 0, items: {}});
    d.orders++; d.total += total;
    Object.keys(items).forEach(function (b) { var k = breadName_(b); d.units += items[b]; d.items[k] = (d.items[k] || 0) + items[b]; });
  };
  var hs = ss.getSheetByName(SH.history);
  if (hs && hs.getLastRow() > 1) {
    hs.getRange(2, 1, hs.getLastRow() - 1, HIST_HEAD.length).getDisplayValues().forEach(function (r) {
      add(ymd_(r[0]).day, parseItems_(r[3]), Number(String(r[5]).replace(/[^\d.]/g, '')) || 0);
    });
  }
  var price = priceMap_();
  var od = ss.getSheetByName(SH.orders).getDataRange().getDisplayValues();
  var oh = od[0].map(function (h) { return String(h).trim(); });
  od.slice(1).forEach(function (r) {
    var o = orderRow_(r, oh, price);
    if (o.src === ASIDE || !(o.name || o.phone)) return; // bread set aside is not a sale
    add(o.bake, o.items, o.total);
  });
  // a direct sale counts in the bake day it was sold after (the week it belongs to), not as a bake day of its own
  var bakes = Object.keys(days).sort();
  directList_().forEach(function (s) {
    var at = '';
    for (var i = bakes.length - 1; i >= 0; i--) if (bakes[i] <= s.day) { at = bakes[i]; break; }
    if (!at) return;
    var d = days[at];
    d.total += s.total;
    Object.keys(s.items).forEach(function (b) { var k = breadName_(b); d.units += s.items[b]; d.items[k] = (d.items[k] || 0) + s.items[b]; });
  });
  var list = Object.keys(days).sort().map(function (k) { var d = days[k]; d.total = Math.round(d.total); d.units = r1_(d.units); return d; });
  var out = {days: list.slice(-80)};
  try { cache.put('admin-stats-v4', JSON.stringify(out), 600); } catch (e) {}
  return out;
}

// ---------------- writes ----------------
function admSettings_(values) {
  var sh = ss_().getSheetByName(SH.settings);
  var data = sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), 1).getDisplayValues().map(function (r) { return r[0].trim(); });
  Object.keys(values).forEach(function (k) {
    var v = clean_(values[k], 2000).replace(/\\n/g, '\n');
    if (k.indexOf('הודעה') === 0) v = String(values[k] == null ? '' : values[k]).slice(0, 2000);
    var r = data.indexOf(k) + 1;
    if (!r) { r = sh.getLastRow() + 1; data[r - 1] = k; sh.getRange(r, 1).setValue(k); }
    // dates stay text, so they keep looking like 2026-12-07 20:00
    sh.getRange(r, 2).setNumberFormat('@').setValue(safe_(v));
  });
  return {ok: true};
}

function admMenu_(b) {
  var fields = {stock: 'כמות השבוע', inMenu: 'בתפריט', price: 'מחיר', cost: 'עלות לכיכר', popular: 'פופולרי'};
  var col = fields[b.field];
  if (!col) return {ok: false, error: 'field'};
  var sh = ss_().getSheetByName(SH.menu);
  var head = ensureColumns_(sh, [col]);
  var names = sh.getRange(1, 1, sh.getLastRow(), 1).getDisplayValues().map(function (r) { return String(r[0]).trim(); });
  var r = names.indexOf(String(b.name).trim()) + 1;
  if (r < 2) return {ok: false, error: 'bread'};
  var v = b.value;
  if (b.field === 'inMenu' || b.field === 'popular') v = v ? 'כן' : 'לא';
  else v = Math.max(0, Number(v) || 0);
  sh.getRange(r, head.indexOf(col) + 1).setValue(v);
  return {ok: true};
}

// add or change an order. New orders go to the current bake date with מקור = ידני.
function admOrder_(o) {
  var sh = ss_().getSheetByName(SH.orders);
  var items = items_(o.items);
  var header = ensureColumns_(sh, Object.keys(items).concat(['מזהה', 'פינוק']));
  var gift = items_(o.gift);
  Object.keys(gift).forEach(function (b) { gift[b] = Math.min(gift[b], items[b] || 0); if (!gift[b]) delete gift[b]; });
  var giftText = Object.keys(gift).length ? itemsText_(gift) + (o.giftType === 'לחם חינם כפיצוי' ? ' · פיצוי' : '') : '';
  var idc = header.indexOf('מזהה');
  var r = o.id ? findOrder_(sh, idc, o.id) : 0;
  var name = safe_(clean_(o.name, 60)), phone = clean_(o.phone, 20).replace(/[^\d+]/g, '');
  if (!name && !phone) return {ok: false, error: 'invalid', message: 'חסר שם'};
  if (!Object.keys(items).length) return {ok: false, error: 'invalid', message: 'לא נבחרו לחמים'};
  var cur = r ? sh.getRange(r, 1, 1, header.length).getValues()[0] : null;
  var row = header.map(function (h, j) {
    switch (h) {
      case 'זמן': return cur ? cur[j] : Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss');
      case 'תאריך אפייה': return cur ? cur[j] : (clean_(o.bake, 10) || bakeDate_());
      case 'שם': return name;
      case 'טלפון': return phone;
      case 'איסוף או חלוקה': return clean_(o.delivery, 40);
      case 'פרוסה': return clean_(o.slice, 20);
      case 'תשלום': return clean_(o.pay, 20);
      case 'הערה': return safe_(clean_(o.notes, 300));
      case 'סה״כ ₪': // written as a number, so the customers tab and the stats see the money of manual orders too
        if (o.aside) return 0;
        if (o.total !== '' && o.total != null) return Math.max(0, Number(o.total) || 0);
        var pm = priceMap_(), t = 0;
        Object.keys(items).forEach(function (b) { t += (items[b] - (gift[b] || 0)) * (pm[b] || 0); });
        return t;
      case 'מקור': return o.aside ? ASIDE : cur ? cur[j] : 'ידני';
      case 'פינוק': return giftText;
      case 'מזהה': return cur ? cur[j] : (clean_(o.id, 40) || newId_('m'));
      default:
        if (ORDER_COLS.indexOf(h) >= 0) return cur ? cur[j] : '';
        return items[h] || '';
    }
  });
  if (r) sh.getRange(r, 1, 1, row.length).setValues([row]);
  else {
    sh.appendRow(row);
    r = sh.getLastRow();
  }
  sh.getRange(r, idc + 1).setNumberFormat('@');
  if (!o.aside) logOrderGifts_(row[idc], phone || name, gift, o.giftType, row[header.indexOf('תאריך אפייה')]);
  return {ok: true, id: row[idc]};
}

// ---------- bread sold outside the order page ----------
function directList_() {
  var ds = ss_().getSheetByName(SH.direct), out = [];
  if (!ds || ds.getLastRow() < 2) return out;
  ds.getRange(2, 1, ds.getLastRow() - 1, DIRECT_HEAD.length).getDisplayValues().forEach(function (r) {
    if (!r[1] || !r[8]) return;
    out.push({day: ymd_(r[0]).day || String(r[0]).trim(), key: String(r[1]).trim(), name: r[2], items: parseItems_(r[3]),
      total: Number(String(r[5]).replace(/[^\d.]/g, '')) || 0, note: r[6], id: r[8], pid: r[9]});
  });
  return out;
}
// add or change a direct sale (the same id = the same row)
function admDirect_(b) {
  var ds = directSheet_();
  var id = clean_(b.id, 40) || newId_('d'), key = clean_(b.key, 60), items = items_(b.items);
  var day = /^\d{4}-\d\d-\d\d$/.test(b.day) ? b.day : Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  if (!key) return {ok: false, error: 'invalid', message: 'חסר לקוח'};
  if (!Object.keys(items).length) return {ok: false, error: 'invalid', message: 'לא נבחרו לחמים'};
  var u = 0; Object.keys(items).forEach(function (k) { u += items[k]; });
  var total = Math.max(0, Math.round((Number(b.total) || 0) * 100) / 100);
  var r = findCol_(ds, 9, id);
  var row = [day, key, safe_(clean_(b.name, 60)), itemsText_(items), u, total, safe_(clean_(b.note, 200)),
    r ? ds.getRange(r, 8).getDisplayValue() : Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'), id, clean_(b.pid, 40)];
  if (!r) r = ds.getLastRow() + 1;
  ds.getRange(r, 1, 1, row.length).setNumberFormat('@').setValues([row.map(String)]);
  ds.getRange(r, 5, 1, 2).setNumberFormat('0.##').setValues([[u, total]]);
  CacheService.getScriptCache().remove('admin-stats-v4');
  return {ok: true, id: id};
}
function admUndirect_(id) {
  var ds = directSheet_(), r = id ? findCol_(ds, 9, id) : 0;
  if (r) ds.deleteRow(r);
  CacheService.getScriptCache().remove('admin-stats-v4');
  return {ok: true};
}
// every order of one customer, newest first, and how many of each bread (for the customer card)
function admHist_(key) {
  if (!key) return {ok: false, error: 'invalid'};
  computeCustomers_();
  var h = (HIST_[key] || []).map(function (x) { return {day: x[0], items: x[1], total: x[2], src: x[3], id: x[4], shared: !!x[5]}; });
  var br = BREADS_[key] || {}, breads = {};
  Object.keys(br).forEach(function (b) { breads[b] = Math.round(br[b] * 10) / 10; });
  return {ok: true, key: key, orders: h, breads: breads};
}

// a removed order is kept in "הזמנות שנמחקו", so nothing is lost
function admRemoveOrder_(id) {
  var ss = ss_(), sh = ss.getSheetByName(SH.orders);
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  var r = findOrder_(sh, head.indexOf('מזהה'), id);
  if (!r) return {ok: true};
  var bin = ss.getSheetByName(ADM.removed);
  if (!bin) {
    bin = ss.insertSheet(ADM.removed);
    bin.setRightToLeft(true);
    bin.getRange(1, 1, 1, head.length + 1).setValues([['נמחק ב'].concat(head)]);
    styleHeader_(bin, head.length + 1);
    bin.setFrozenRows(1);
  }
  var bh = bin.getRange(1, 1, 1, bin.getLastColumn()).getDisplayValues()[0];
  var vals = sh.getRange(r, 1, 1, head.length).getDisplayValues()[0];
  var out = bh.map(function (h, j) { return j === 0 ? Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm') : (head.indexOf(h) >= 0 ? vals[head.indexOf(h)] : ''); });
  head.forEach(function (h, j) { if (bh.indexOf(h) < 0) { bh.push(h); bin.getRange(1, bh.length).setValue(h); out.push(vals[j]); } });
  bin.appendRow(out);
  sh.deleteRow(r);
  logOrderGifts_(id, '', {}, '', '');
  return {ok: true};
}

function admPay_(b) {
  var sh = ss_().getSheetByName(ADM.pay);
  if (!sh) { setupAdmin_(); sh = ss_().getSheetByName(ADM.pay); }
  var pid = clean_(b.pid, 40) || newId_('p');
  if (findCol_(sh, 8, pid)) return {ok: true, pid: pid}; // sent twice from a weak connection
  var amount = Math.round((Number(b.amount) || 0) * 100) / 100;
  if (!amount) return {ok: false, error: 'invalid', message: 'סכום חסר'};
  sh.appendRow([Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'), clean_(b.bake, 10) || bakeDate_(), clean_(b.key, 40),
    safe_(clean_(b.name, 60)), amount, PAY_METHODS.indexOf(b.method) >= 0 || b.method === PAY_ADJ ? b.method : 'מזומן', safe_(clean_(b.note, 200)), pid]);
  return {ok: true, pid: pid};
}

function admUnpay_(pid) {
  var sh = ss_().getSheetByName(ADM.pay);
  var r = sh ? findCol_(sh, 8, pid) : 0;
  if (r) sh.deleteRow(r);
  return {ok: true};
}

// your own columns in "לקוחות" (notes, address...). A name goes to the saved names, like typing it in the sheet.
function admCustomer_(b) {
  var key = clean_(b.key, 40), f = b.fields || {};
  if (!key) return {ok: false, error: 'invalid'};
  var sh = ss_().getSheetByName(SH.customers);
  var head = ensureColumns_(sh, CRM_MANUAL);
  var idc = head.indexOf('מזהה');
  var r = findCol_(sh, idc + 1, key);
  if (f['שם'] !== undefined) {
    var ov = nameOverrides_(), n = clean_(f['שם'], 60);
    if (n) ov[key] = n; else delete ov[key];
    saveNameOverrides_(ov);
    if (r && n) sh.getRange(r, head.indexOf('שם') + 1).setValue(safe_(n));
  }
  if (!r) { // a customer the sheet does not have yet (new today): a row with the id, filled on the next refresh
    r = sh.getLastRow() + 1;
    sh.getRange(r, idc + 1).setNumberFormat('@').setValue(key);
    if (f['שם']) sh.getRange(r, head.indexOf('שם') + 1).setValue(safe_(clean_(f['שם'], 60)));
  }
  Object.keys(f).forEach(function (k) {
    if (k === 'שם' || k === 'טלפון' || CRM_MANUAL.indexOf(k) < 0) return;
    sh.getRange(r, head.indexOf(k) + 1).setValue(safe_(clean_(f[k], 500)));
  });
  if (f['טלפון'] !== undefined) setPhone_(sh, head, r, key, clean_(f['טלפון'], 20));
  return {ok: true};
}

// a new or added phone: kept in "טלפון עדכני" (the calculated "טלפון" is rebuilt from orders),
// and a row in "איחוד לקוחות" so orders from that number join this customer
function setPhone_(sh, head, r, key, ph) {
  var p9 = phone9_(ph);
  if (ph && !p9) return;
  var show = p9 ? '0' + p9.slice(0, 2) + '-' + p9.slice(2) : '';
  sh.getRange(r, head.indexOf('טלפון עדכני') + 1).setNumberFormat('@').setValue(p9 === key ? '' : show);
  if (!p9 || p9 === key) return;
  var to = /^\d{9}$/.test(key) ? '0' + key : key.replace(/^שם:/, '');
  var as = ss_().getSheetByName(SH.aliases), from = '0' + p9;
  var at = findCol_(as, 1, from) || as.getLastRow() + 1;
  as.getRange(at, 1, 1, 3).setNumberFormat('@').setValues([[from, to, 'טלפון שעודכן באפליקציה ' + Utilities.formatDate(new Date(), TZ, 'd.M')]]);
}

function admGift_(b) {
  var gs = giftsSheet_();
  var who = clean_(b.phone, 20) || clean_(b.name, 60);
  if (!who) return {ok: false, error: 'invalid'};
  gs.appendRow([Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), safe_(who), clean_(b.type, 40),
    b.value === '' || b.value == null ? '' : Number(b.value) || 0, safe_(clean_(b.note, 200)), clean_(b.bake, 10) || bakeDate_(), clean_(b.gid, 40)]);
  return {ok: true};
}
function admUngift_(gid) {
  var gs = giftsSheet_(), r = findCol_(gs, 7, gid);
  if (r) gs.deleteRow(r);
  return {ok: true};
}
// "פינוקים" gets two more columns: which bake day, and which order (or id) the row came from
function giftsSheet_() {
  var gs = ss_().getSheetByName(SH.gifts);
  if (String(gs.getRange(1, 6).getDisplayValues()[0][0]).trim() !== 'לאפיית') {
    gs.getRange(1, 6, 1, 2).setValues([['לאפיית', 'מזהה']]).setFontWeight('bold').setBackground('#f3e4c4');
    gs.getRange('F:G').setNumberFormat('@');
  }
  return gs;
}
// the gift breads of an order are written to "פינוקים" (and rewritten when the order changes)
function logOrderGifts_(id, who, gift, type, bake) {
  var gs = giftsSheet_();
  for (var r = gs.getLastRow(); r >= 2; r--) if (String(gs.getRange(r, 7).getDisplayValues()[0][0]) === 'order:' + id) gs.deleteRow(r);
  var price = priceMap_();
  type = type === 'לחם חינם כפיצוי' ? type : 'לחם מתנה';
  Object.keys(gift).forEach(function (b) {
    gs.appendRow([Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), safe_(who), type, gift[b] * (price[b] || 24), gift[b] + ' ' + b,
      ymd_(bake).day || String(bake), 'order:' + id]);
  });
}

// ---------------- bakes planned ahead ----------------
function plansSheet_() {
  var ss = ss_(), sh = ss.getSheetByName(ADM.plans);
  if (!sh) {
    sh = ss.insertSheet(ADM.plans);
    sh.setRightToLeft(true);
    sh.getRange('A:G').setNumberFormat('@');
    sh.getRange(1, 1, 1, PLAN_HEAD.length).setValues([PLAN_HEAD]);
    styleHeader_(sh, PLAN_HEAD.length);
    sh.setFrozenRows(1);
    sh.getRange('A1').setNote('אפיות שתכננת מראש באפליקציה. ביום שאחרי האפייה הנוכחית (מחצות) הקרובה עוברת להגדרות ולתפריט ונמחקת מכאן.');
  }
  return sh;
}
function plans_() {
  var sh = plansSheet_();
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, PLAN_HEAD.length).getDisplayValues()
    .filter(function (r) { return /^\d{4}-\d\d-\d\d$/.test(String(r[0]).trim()); })
    .map(function (r) { return {bake: String(r[0]).trim(), opens: r[1], closes: r[2], special: r[3], stock: parseItems_(r[4]), aside: parseItems_(r[5]), id: r[6]}; })
    .sort(function (a, b) { return a.bake < b.bake ? -1 : a.bake > b.bake ? 1 : 0; });
}
function admPlan_(p) {
  var bake = clean_(p.bake, 10);
  if (!/^\d{4}-\d\d-\d\d$/.test(bake)) return {ok: false, error: 'invalid', message: 'תאריך אפייה חסר'};
  var sh = plansSheet_(), id = clean_(p.id, 40) || newId_('n');
  var row = [bake, clean_(p.opens, 16), clean_(p.closes, 16), clean_(p.special, 60), itemsText_(counts_(p.stock, true)), itemsText_(counts_(p.aside, false)), id];
  var r = findCol_(sh, 7, id) || sh.getLastRow() + 1;
  sh.getRange(r, 1, 1, row.length).setNumberFormat('@').setValues([row.map(safe_)]);
  return {ok: true, id: id};
}
// {bread: n} from the app; stock may be 0 (that bread is not baked that week)
function counts_(raw, zero) {
  var out = {};
  Object.keys(raw || {}).forEach(function (k) {
    var q = Math.floor(Number(raw[k])), n = clean_(k, 40);
    if (n && q >= (zero ? 0 : 1) && q <= 500) out[n] = q;
  });
  return out;
}
function admUnplan_(id) {
  var sh = plansSheet_(), r = findCol_(sh, 7, id);
  if (r) sh.deleteRow(r);
  return {ok: true};
}
// the nearest planned bake becomes the current one: settings, stock, and the bread you always set aside.
// On its own it happens only from the day after the current bake; force = the "switch now" button.
function advanceBake_(force) {
  var cur = bakeDate_(), today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  if (!force && (!cur || today <= cur)) return {ok: false, error: 'early'};
  var sh = ss_().getSheetByName(ADM.plans);
  if (!sh || sh.getLastRow() < 2) return {ok: false, error: 'noplan', message: 'אין אפייה מתוכננת'};
  var next = plans_().filter(function (p) { return p.bake > cur; })[0];
  if (!next) return {ok: false, error: 'noplan', message: 'אין אפייה מתוכננת'};
  var lock = LockService.getDocumentLock();
  if (lock && !lock.tryLock(30000)) return {ok: false, error: 'busy'};
  try {
    if (bakeDate_() !== cur) return {ok: true}; // someone else switched meanwhile
    var v = {'תאריך אפייה': next.bake, 'פתיחה': next.opens, 'סגירה': next.closes, 'מצב': 'אוטומטי'};
    if (next.special || settings_()['ספיישל השבוע'] !== undefined) v['ספיישל השבוע'] = next.special;
    admSettings_(v);
    Object.keys(next.stock).forEach(function (b) { admMenu_({field: 'stock', name: b, value: next.stock[b]}); });
    if (Object.keys(next.aside).length) admOrder_({aside: true, name: ASIDE, items: next.aside, bake: next.bake});
    var r = findCol_(sh, 7, next.id);
    if (r) sh.deleteRow(r);
    SpreadsheetApp.flush();
    var c = CacheService.getScriptCache();
    c.remove(CACHE_KEY); c.remove('admin-stats-v3');
    return {ok: true, bake: next.bake};
  } finally {
    if (lock) try { lock.releaseLock(); } catch (e) {}
  }
}
/** רץ כל שעה (setup מתקין): מעביר לאפייה המתוכננת הבאה ביום שאחרי האפייה. */
function nextBakeTick() { advanceBake_(false); }

// ---------------- helpers ----------------
function newId_(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function findOrder_(sh, idc, id) { return idc < 0 || !id ? 0 : findCol_(sh, idc + 1, id); }
function findCol_(sh, col, v) {
  var n = sh.getLastRow();
  if (n < 2 || !v) return 0;
  var vals = sh.getRange(2, col, n - 1, 1).getDisplayValues();
  for (var i = vals.length - 1; i >= 0; i--) if (String(vals[i][0]) === String(v)) return i + 2;
  return 0;
}
// a customer key for a row the matching did not see (a payment typed by hand, a gift): phone first, then a known name
var ALIASES_ = null;
function keyFor_(phone, name) {
  var p = phone9_(phone);
  if (p) { var A = ALIASES_ || (ALIASES_ = aliases_()); for (var i = 0; i < 4 && A.phone[p] && !(A.phone[p] instanceof Array); i++) p = A.phone[p]; return p; }
  var n = norm_(name);
  if (!n) return '';
  var ov = nameOverrides_();
  for (var k in ov) if (norm_(ov[k]) === n) return k;
  return NAME_KEYS_[n] || 'שם:' + n;
}

// ---------- delivery route ----------
// "יומן חלוקה": every tap in the delivery screen is a row (delivered, late, not delivered...), never changed afterwards.
// The app reads the last row of each customer per bake day; a change of mind is just a newer row.
var ROUTE_SHEET = 'יומן חלוקה';
var ROUTE_HEAD = ['זמן', 'תאריך אפייה', 'לקוח', 'שם', 'סטטוס', 'סיבה', 'הערה', 'מזהה'];
function routeSheet_() {
  var ss = ss_(), sh = ss.getSheetByName(ROUTE_SHEET);
  if (sh) return sh;
  sh = ss.insertSheet(ROUTE_SHEET);
  sh.setRightToLeft(true);
  sh.getRange('A:D').setNumberFormat('@');
  sh.getRange('H:H').setNumberFormat('@');
  sh.getRange(1, 1, 1, ROUTE_HEAD.length).setValues([ROUTE_HEAD]);
  styleHeader_(sh, ROUTE_HEAD.length);
  sh.setFrozenRows(1);
  sh.getRange('A1').setNote('נרשם מהאפליקציה, מסך החלוקה. כל שינוי סטטוס הוא שורה חדשה; האחרונה קובעת. "בוטל" מבטל את השורה שהמזהה שלה בהערה.');
  return sh;
}
function admRoute_(e) {
  var id = clean_(e.id, 40);
  if (!id || !e.status) return {ok: false, error: 'invalid'};
  var sh = routeSheet_();
  if (findCol_(sh, 8, id)) return {ok: true}; // already saved (sent twice)
  sh.appendRow([clean_(e.time, 25), clean_(e.bake, 12), clean_(e.key, 40), safe_(clean_(e.name, 60)), clean_(e.status, 20),
    safe_(clean_(e.reason, 60)), safe_(clean_(e.note, 200)), id]);
  return {ok: true};
}
function routeLog_() {
  var sh = ss_().getSheetByName(ROUTE_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, ROUTE_HEAD.length).getDisplayValues().filter(function (r) { return r[4]; }).map(function (r) {
    return {time: r[0], bake: ymd_(r[1]).day || r[1], key: r[2], name: r[3], status: r[4], reason: r[5], note: r[6], id: r[7]};
  });
}
// the fixed route: keys in driving order -> "סדר חלוקה" 1, 2, 3... Customers left out lose their number.
function admRouteOrder_(keys) {
  var sh = ss_().getSheetByName(SH.customers);
  var head = ensureColumns_(sh, CRM_MANUAL);
  var idc = head.indexOf('מזהה'), oc = head.indexOf('סדר חלוקה') + 1, n = sh.getLastRow() - 1;
  if (n < 1) return {ok: true};
  var pos = {};
  keys.forEach(function (k, i) { pos[String(k)] = i + 1; });
  var ids = sh.getRange(2, idc + 1, n, 1).getDisplayValues();
  sh.getRange(2, oc, n, 1).setValues(ids.map(function (r) { return [pos[r[0]] || '']; }));
  return {ok: true};
}
