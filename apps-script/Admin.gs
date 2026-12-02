/**
 * הלחם של השכן: השרת של אפליקציית הניהול (hashachen.pages.dev/admin).
 * קובץ שני באותו פרויקט Apps Script, ליד Code.gs.
 *
 * כל בקשה מהאפליקציה מגיעה ל־doPost עם {admin: <מפתח>, act: ...}.
 * המפתח נשמר ב־Script Properties ורק מי שמחזיק אותו יכול לקרוא או לשנות.
 * כדי לראות את המפתח ואת הקישור לטלפון: בוחרים adminKey למעלה ולוחצים Run, ואז View > Logs.
 */
var ADM = {pay: 'תשלומים', removed: 'הזמנות שנמחקו', site: 'https://hashachen.pages.dev/admin/'};
var PAY_METHODS = ['מזומן', 'ביט', 'פייבוקס', 'העברה'];
var PAY_HEAD = ['זמן', 'תאריך אפייה', 'לקוח', 'שם', 'סכום ₪', 'אמצעי', 'הערה', 'מזהה'];
// settings rows the app uses, added once by setup with these defaults
var ADMIN_SETTINGS = [
  ['מע״מ %', '18', 'אחוז המע״מ. המחירים בתפריט כוללים אותו.'],
  ['עמלת ביט %', '0.8', 'כמה ביט לוקח מכל העברה.'],
  ['עמלת פייבוקס %', '0', 'חשבון פרטי, בלי עמלה. אם תעבור לעסקי, לשנות כאן.'],
  ['מעקב תשלומים מתאריך', '', 'מאיזה תאריך אפייה האפליקציה סופרת חובות. הזמנות לפני כן לא נחשבות.']
];
// ingredients + bag per loaf, before VAT (from the profit report). Editable in "תפריט" > "עלות לכיכר".
var BREAD_COST = {'כוסמין': 3.27, 'זיתים': 6.01, 'כפרי': 2.61, 'זרעים': 3.19, 'צימוקים אגוזים': 5.9,
  'פולנטה פלפל שחור': 2.98, 'אגוזי מלך עטוף בפרג': 4.2, 'איטלקי': 6.17};

function admin_(body) {
  if (!adminOk_(body.admin)) return {ok: false, error: 'key'};
  try {
    if (body.act === 'load') return adminLoad_();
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
}

// ---------------- load: everything the app shows, in one call ----------------
function adminLoad_() {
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
  var orders = [];
  od.slice(1).forEach(function (r, i) {
    var b = ymd_(r[1]).day || String(r[1]).trim();
    var items = {}, units = 0, calc = 0;
    oh.forEach(function (h, j) {
      if (!h || ORDER_COLS.indexOf(h) >= 0) return;
      var q = Number(r[j]) || 0;
      if (q > 0) { items[h] = q; units += q; calc += q * (price[h] || price[breadName_(h)] || 0); }
    });
    var t = String(r[oc('סה״כ ₪')]).trim();
    var total = t !== '' ? num(t) : calc;
    var id = r[idc], key = keyOf[id] || keyOf['#' + (i + 2)] || '';
    if (b === bake) {
      var g = function (n) { return oc(n) >= 0 ? r[oc(n)] : ''; };
      orders.push({id: id, time: g('זמן'), name: g('שם'), phone: g('טלפון'), delivery: g('איסוף או חלוקה'),
        slice: g('פרוסה'), pay: g('תשלום'), notes: g('הערה'), total: total, items: items, units: units,
        src: g('מקור'), device: g('מכשיר'), visit: g('ביקור'), from: g('הגיע מ'), key: key});
    } else if (track && b >= track && b < bake && key) {
      charged[key] = (charged[key] || 0) + total;
    }
  });

  // customers: the calculated columns plus your own
  var cs = ss.getSheetByName(SH.customers);
  var cd = cs ? cs.getDataRange().getDisplayValues() : [[]];
  var ch = cd[0].map(function (h) { return String(h).trim(); });
  var customers = cd.slice(1).filter(function (r) { return r[ch.indexOf('מזהה')]; }).map(function (r) {
    var o = {};
    ch.forEach(function (h, j) { if (h && r[j] !== '') o[h] = r[j]; });
    o.key = r[ch.indexOf('מזהה')];
    o.last = LAST_ITEMS_[o.key] || null;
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
    gs.getRange(2, 1, gs.getLastRow() - 1, 5).getDisplayValues().forEach(function (r) {
      if (r[1]) gifts.push({day: ymd_(r[0]).day || r[0], who: r[1], key: keyFor_(r[1], r[1]), type: r[2], value: r[3], note: r[4]});
    });
  }

  return {ok: true, now: Date.now(), bake: bake, bakeLabel: label_(bake), settings: set, settingsRows: settingsRows,
    menu: menu, orders: orders, customers: customers, charged: charged, payments: payments, drafts: drafts,
    gifts: gifts, stats: adminStats_(), payMethods: PAY_METHODS, giftTypes: GIFT_TYPES, delivery: DELIVERY};
}

// numbers per bake day for the stats screen (weeks and months): the old forms and the order page. Cached 10 minutes.
function adminStats_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('admin-stats-v2');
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
  var price = {};
  ss.getSheetByName(SH.menu).getDataRange().getDisplayValues().slice(1).forEach(function (r) { price[String(r[0]).trim()] = Number(String(r[4]).replace(/[^\d.]/g, '')) || 0; });
  var od = ss.getSheetByName(SH.orders).getDataRange().getDisplayValues();
  var oh = od[0].map(function (h) { return String(h).trim(); });
  var tc = oh.indexOf('סה״כ ₪');
  od.slice(1).forEach(function (r) {
    var items = {}, calc = 0;
    oh.forEach(function (h, j) {
      if (!h || ORDER_COLS.indexOf(h) >= 0) return;
      var q = Number(r[j]) || 0;
      if (q > 0) { var b = breadName_(h); items[b] = (items[b] || 0) + q; calc += q * (price[h] || 0); }
    });
    var t = tc >= 0 ? String(r[tc]).trim() : '';
    add(ymd_(r[1]).day, items, t !== '' ? Number(t.replace(/[^\d.]/g, '')) || 0 : calc);
  });
  var list = Object.keys(days).sort().map(function (k) { var d = days[k]; d.total = Math.round(d.total); d.units = r1_(d.units); return d; });
  var out = {days: list.slice(-80)};
  try { cache.put('admin-stats-v2', JSON.stringify(out), 600); } catch (e) {}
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
  var header = ensureColumns_(sh, Object.keys(items).concat(['מזהה']));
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
      case 'סה״כ ₪': return o.total === '' || o.total == null ? '' : Math.max(0, Number(o.total) || 0);
      case 'מקור': return cur ? cur[j] : 'ידני';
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
  return {ok: true, id: row[idc]};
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
    safe_(clean_(b.name, 60)), amount, PAY_METHODS.indexOf(b.method) >= 0 ? b.method : 'מזומן', safe_(clean_(b.note, 200)), pid]);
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
    if (k === 'שם' || CRM_MANUAL.indexOf(k) < 0) return;
    sh.getRange(r, head.indexOf(k) + 1).setValue(safe_(clean_(f[k], 500)));
  });
  return {ok: true};
}

function admGift_(b) {
  var gs = ss_().getSheetByName(SH.gifts);
  var who = clean_(b.phone, 20) || clean_(b.name, 60);
  if (!who) return {ok: false, error: 'invalid'};
  gs.appendRow([Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), safe_(who), clean_(b.type, 40),
    b.value === '' || b.value == null ? '' : Number(b.value) || 0, safe_(clean_(b.note, 200))]);
  return {ok: true};
}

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
