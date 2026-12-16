/**
 * הלחם של השכן: שרת ההזמנות.
 * מודבק בגיליון "הזמנות - הלחם של השכן" (הרחבות > Apps Script),
 * ונפרס כ־Web app (Execute as: Me, Who has access: Anyone).
 *
 * מה הוא עושה:
 *  - GET  ?action=menu   -> התפריט של השבוע, כמה נשארו מכל לחם, והאם ההזמנות פתוחות.
 *  - POST {order}        -> בודק מלאי בתוך נעילה, ורק אז רושם שורה בלשונית "הזמנות".
 *  - POST {type:'draft'} -> סל שהתחיל ולא נשלח, נרשם בלשונית "לא הושלמו" (לא נוגע במלאי).
 *  - לשונית "לקוחות" (CRM): מתעדכנת לבד כל 10 דקות מ"הזמנות" ומ"היסטוריה", ואפשר לרענן מהתפריט 🍞.
 * הוא לא מחזיר אף פעם שמות, טלפונים או הזמנות של אחרים.
 * אפליקציית הניהול (hashachen.pages.dev/admin) מדברת עם Admin.gs, רק עם המפתח הסודי (adminKey).
 *
 * אחרי הדבקה של גרסה חדשה: מריצים פעם אחת את setup (בוחרים setup למעלה ולוחצים Run),
 * ואז Deploy > Manage deployments > עיפרון > New version > Deploy.
 */
var TZ = 'Asia/Jerusalem';
var SH = {settings: 'הגדרות', menu: 'תפריט', orders: 'הזמנות', drafts: 'לא הושלמו', byBread: 'לפי לחם', week: 'השבוע',
  customers: 'לקוחות', history: 'היסטוריה', aliases: 'איחוד לקוחות', gifts: 'פינוקים', names: 'שמות שבחרת', direct: 'מכירות ישירות'};
// gifts and compensations, typed by hand in "פינוקים". The number is the default ₪ value when the cell is left empty.
var GIFT_TYPES = [['לחם מתנה', 24], ['חצי לחם מתנה', 12], ['לחם חינם כפיצוי', 24], ['הנחה כפיצוי', 0]];
var DELIVERY = ['איסוף ממכמורת', 'חלוקה במכמורת', 'חלוקה בגוש ויתקין'];
var SLICE = ['לפרוס', 'לא לפרוס'];
var PAY = ['מזומן', 'ביט', 'פייבוקס', 'טרם החלטתי'];
var DEVICES = ['טלפון', 'מחשב'];
var VISITS = ['ראשון', 'חוזר'];
var DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
var CACHE_KEY = 'state-v5';
// customers can order at most this many of each bread in one order (the manager app is not limited).
// Editable in "הגדרות"; an empty cell means no limit, a missing row means the default.
var MAX_EACH_KEY = 'מקסימום מכל לחם בהזמנה', MAX_EACH_DEFAULT = 3;
// the popup texts when the page is closed, editable in "הגדרות". First line is the title.
// {פתיחה} becomes the opening time, {אפייה} the bake day.
var MSGS = [
  ['הודעה לפני פתיחה', 'ההזמנות נפתחות {פתיחה}\nלאפייה של {אפייה}. הדף ייפתח לבד, אפשר להשאיר אותו פתוח.'],
  ['הודעה אחרי סגירה', 'ההזמנות לשבוע הזה נסגרו\nתודה לכל מי שהזמין! נתראה בשבוע הבא 🍞'],
  ['הודעה כשהכול נמכר', 'כל הלחמים של השבוע נחטפו\nתודה 🙏 ההזמנות לשבוע הבא ייפתחו בקרוב.']
];

function doGet(e) {
  try {
    return json_(cachedState_());
  } catch (err) {
    return json_({ok: false, error: 'server', message: String(err)});
  }
}

function doPost(e) {
  var body;
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return json_({ok: false, error: 'invalid'}); }
  if (body.admin !== undefined) return json_(admin_(body)); // the manager app (Admin.gs), only with the secret key
  if (body.website) return json_({ok: true}); // honeypot: bots fill hidden fields
  if (body.type === 'draft') return json_(saveDraft_(body));
  return json_(placeOrder_(body));
}

// ---------- orders ----------
function placeOrder_(body) {
  var o = validate_(body);
  if (o.error) return {ok: false, error: 'invalid', message: o.error};
  // Quick answer without waiting in the queue: if the menu we already know says a bread is gone, say so right away.
  // (The cached menu can only show MORE bread than is really left, never less, so this never turns away a good order.
  // The real check is still the one inside the lock below.)
  var pre = quickCheck_(o);
  if (pre) return pre;
  var lock = LockService.getScriptLock();
  // Every order waits its turn here, so two people can never buy the same last loaf.
  // Inside the lock we only read, check and write one row; everything else happens after the lock is released.
  if (!lock.tryLock(45000)) return {ok: false, error: 'busy'};
  var st, total = 0, short = [], dup = null;
  try {
    st = state_();
    if (!st.open) return {ok: false, error: 'closed', state: publicState_(st)};
    // the same order sent twice (the answer got lost on the way back and the page tried again): don't write it again
    dup = findOrderSid_(st, o.sid);
    if (dup) return {ok: true, total: dup.total, dup: true, state: publicState_(st)};
    var byName = {}, over = [];
    st.breads.forEach(function (b) { byName[b.name] = b; });
    Object.keys(o.items).forEach(function (name) {
      var b = byName[name];
      if (st.maxEach && o.items[name] > st.maxEach) { over.push(name); return; }
      if (!b || o.items[name] > b.left) { short.push(name); return; }
      total += o.items[name] * b.price;
    });
    if (over.length) return {ok: false, error: 'max', max: st.maxEach, state: publicState_(st)};
    if (!short.length) {
      var sh = ss_().getSheetByName(SH.orders);
      var header = st.ordersHeader.slice();
      while (header.length && !header[header.length - 1]) header.pop();
      var need = Object.keys(o.items).concat(['מכשיר', 'מזהה', 'ביקור', 'הגיע מ']).filter(function (n) { return header.indexOf(n) < 0; });
      if (need.length) header = ensureColumns_(sh, need);
      var row = header.map(function (h) {
        switch (h) {
          case 'זמן': return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss');
          case 'תאריך אפייה': return st.bakeDate;
          case 'שם': return o.name;
          case 'טלפון': return o.phone;
          case 'איסוף או חלוקה': return o.delivery;
          case 'פרוסה': return o.slice;
          case 'תשלום': return o.pay;
          case 'הערה': return o.notes;
          case 'סה״כ ₪': return total;
          case 'מקור': return 'אתר';
          case 'מכשיר': return o.device;
          case 'מזהה': return o.sid;
          case 'ביקור': return o.visit;
          case 'הגיע מ': return o.src;
          default: return o.items[h] || '';
        }
      });
      sh.appendRow(row);
      SpreadsheetApp.flush();
      // what is left now = what we just read minus this order (no need to read the whole sheet again)
      st.breads.forEach(function (b) { if (o.items[b.name]) b.left = Math.max(0, b.left - o.items[b.name]); });
      if (st.breads.length && st.breads.every(function (b) { return b.left <= 0; })) { st.soldOut = st.open; st.open = false; }
      putState_(publicState_(st));
    }
  } catch (err) {
    return {ok: false, error: 'server', message: String(err)};
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
  // after the queue: tidy up the unfinished-carts tab
  if (short.length) {
    saveDraft_({sid: o.sid, name: o.name, phone: o.phone, device: o.device, items: o.items, reason: 'אזל בזמן ההזמנה: ' + short.join(', ')});
    return {ok: false, error: 'stock', short: short, state: publicState_(st)};
  }
  try { removeDraftLocked_(o.sid); } catch (e3) {}
  return {ok: true, total: total, state: publicState_(st)};
}

// the cached menu says one of the breads is already gone (or ordering is closed): answer at once, no queue
function quickCheck_(o) {
  var s;
  try { s = cachedState_(); } catch (e) { return null; }
  if (!s || !s.ok) return null;
  if (!s.open) return null; // let the real check decide (it may have just opened)
  var byName = {}, short = [];
  s.breads.forEach(function (b) { byName[b.name] = b; });
  Object.keys(o.items).forEach(function (name) { var b = byName[name]; if (b && o.items[name] > b.left) short.push(name); });
  if (!short.length) return null;
  saveDraft_({sid: o.sid, name: o.name, phone: o.phone, device: o.device, items: o.items, reason: 'אזל בזמן ההזמנה: ' + short.join(', ')});
  return {ok: false, error: 'stock', short: short, state: s};
}

// an order with this page id for this bake date is already in the sheet
function findOrderSid_(st, sid) {
  if (!sid) return null;
  var h = st.ordersHeader, c = h.indexOf('מזהה'), t = h.indexOf('סה״כ ₪'), rows = st.ordersData;
  if (c < 0) return null;
  for (var i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i][c]) === sid && String(rows[i][1]).trim() === st.bakeDate) return {total: t >= 0 ? Number(String(rows[i][t]).replace(/[^\d.]/g, '')) || 0 : 0};
  }
  return null;
}

function validate_(b) {
  var o = {
    name: clean_(b.name, 60),
    phone: clean_(b.phone, 20).replace(/[^\d+]/g, ''),
    delivery: clean_(b.delivery, 40),
    slice: clean_(b.slice, 20),
    pay: clean_(b.pay, 20),
    notes: clean_(b.notes, 300),
    device: device_(b.device),
    visit: VISITS.indexOf(b.visit) >= 0 ? b.visit : '',
    src: safe_(clean_(b.src, 30)),
    sid: clean_(b.sid, 40),
    items: items_(b.items)
  };
  if (!o.name) return {error: 'חסר שם'};
  if (o.phone.replace(/\D/g, '').length < 9) return {error: 'מספר טלפון לא תקין'};
  if (DELIVERY.indexOf(o.delivery) < 0) return {error: 'חסרה בחירת איסוף או חלוקה'};
  if (SLICE.indexOf(o.slice) < 0) o.slice = SLICE[0];
  if (PAY.indexOf(o.pay) < 0) return {error: 'חסרה בחירת אמצעי תשלום'};
  if (!Object.keys(o.items).length) return {error: 'לא נבחרו לחמים'};
  o.name = safe_(o.name); o.notes = safe_(o.notes);
  return o;
}

// ---------- unfinished carts ----------
function saveDraft_(b) {
  var sid = clean_(b.sid, 40);
  var items = items_(b.items);
  if (!sid || !Object.keys(items).length) return {ok: true};
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(5000)) return {ok: false, error: 'busy'};
  try {
    var sh = ss_().getSheetByName(SH.drafts) || makeDraftsSheet_();
    var lines = Object.keys(items).map(function (k) { return items[k] + ' ' + k; }).join(', ');
    var row = [Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'), bakeDate_(), safe_(clean_(b.name, 60)),
      clean_(b.phone, 20).replace(/[^\d+]/g, ''), device_(b.device), lines,
      clean_(b.reason, 80) || 'יצא מהדף לפני ששלח', sid];
    var r = findSid_(sh, sid);
    if (r) sh.getRange(r, 1, 1, row.length).setValues([row]); else sh.appendRow(row);
    return {ok: true};
  } catch (err) {
    return {ok: false, error: 'server'};
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
}

function removeDraftLocked_(sid) {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(5000)) return;
  try { removeDraft_(sid); } finally { lock.releaseLock(); }
}

function removeDraft_(sid) {
  if (!sid) return;
  var sh = ss_().getSheetByName(SH.drafts);
  if (!sh) return;
  var r = findSid_(sh, sid);
  if (r) sh.deleteRow(r);
}

function findSid_(sh, sid) {
  var n = sh.getLastRow();
  if (n < 2) return 0;
  var ids = sh.getRange(2, 8, n - 1, 1).getDisplayValues();
  for (var i = ids.length - 1; i >= 0; i--) if (ids[i][0] === sid) return i + 2;
  return 0;
}

// ---------- state ----------
function cachedState_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get(CACHE_KEY);
  if (hit) {
    var s = JSON.parse(hit);
    var now = Date.now();
    var stale = (!s.open && s.opensAt && s.opensAt <= now && (!s.closesAt || now < s.closesAt)) ||
      (s.open && s.closesAt && now >= s.closesAt);
    if (!stale) { s.now = now; return s; }
  }
  return putState_(publicState_());
}

// keep the public menu in the cache for a few seconds, so the many pages asking "what's left?" don't each read the sheet
function putState_(st) {
  var ttl = 20;
  if (!st.open && st.opensAt && st.opensAt > Date.now()) ttl = Math.max(1, Math.min(ttl, Math.floor((st.opensAt - Date.now()) / 1000)));
  try { CacheService.getScriptCache().put(CACHE_KEY, JSON.stringify(st), ttl); } catch (e) {}
  return st;
}

function state_() {
  var ss = ss_();
  var set = settings_();
  var bakeDate = set['תאריך אפייה'];
  var now = new Date();
  var opens = parse_(set['פתיחה']);
  var closes = parse_(set['סגירה']);
  var mode = set['מצב'] || 'אוטומטי';
  var open = mode === 'פתוח' ? true : mode === 'סגור' ? false :
    (!!opens && now >= opens && (!closes || now < closes));

  // menu: the permanent breads (unless "בתפריט" says לא) and then the one special picked in settings
  var special = String(set['ספיישל השבוע'] || '').trim();
  var menu = [], specials = [];
  var menuData = ss.getSheetByName(SH.menu).getDataRange().getDisplayValues();
  var typeCol = (menuData[0] || []).map(function (h) { return String(h).trim(); }).indexOf('סוג');
  var isSpecial = function (r) { return typeCol >= 0 && String(r[typeCol]).trim() === 'ספיישל'; };
  var popCol = (menuData[0] || []).map(function (h) { return String(h).trim(); }).indexOf('פופולרי');
  menuData.slice(1).forEach(function (r) {
    if (!r[0]) return;
    if (isSpecial(r)) {
      if (special && r[0].trim() === special) specials.push(r);
    } else if (String(r[7]).trim() !== 'לא') {
      menu.push(r);
    }
  });
  menu = menu.concat(specials);
  // sold so far for this bake date, per bread column (columns are found by their header name)
  var data = ss.getSheetByName(SH.orders).getDataRange().getDisplayValues();
  var header = data[0] || [];
  var sold = {};
  menu.forEach(function (r) {
    var name = r[0].trim(), c = header.indexOf(name);
    if (c < 0) return;
    var s = 0;
    for (var i = 1; i < data.length; i++) if (String(data[i][1]).trim() === bakeDate) s += Number(data[i][c]) || 0;
    sold[name] = s;
  });
  var breads = menu.map(function (r) {
    var name = r[0].trim();
    return {
      name: name, spec: r[1], full: r[2] || name, desc: r[3],
      price: Number(String(r[4]).replace(/[^\d.]/g, '')) || 0,
      left: Math.max(0, (Number(r[5]) || 0) - (sold[name] || 0)),
      img: String(r[6] || '').trim(),
      special: isSpecial(r),
      popular: popCol >= 0 && String(r[popCol]).trim() === 'כן'
    };
  });
  var soldOut = breads.length > 0 && breads.every(function (b) { return b.left <= 0; });
  return {
    open: open && !soldOut, soldOut: open && soldOut,
    bakeDate: bakeDate, bakeLabel: label_(bakeDate),
    opensAt: opens ? opens.getTime() : null, opensLabel: opens ? whenLabel_(opens) : '',
    closesAt: closes ? closes.getTime() : null,
    breads: breads, maxEach: maxEach_(set), ordersData: data, ordersHeader: header,
    bit: set['מספר ביט'] || '', bitLink: set['קישור ביט'] || '', paybox: set['קישור פייבוקס'] || '',
    whatsapp: set['וואטסאפ'] || '', notice: set['הודעה בדף'] || '',
    msgBefore: set[MSGS[0][0]] || '', msgClosed: set[MSGS[1][0]] || '', msgSoldOut: set[MSGS[2][0]] || ''
  };
}

function publicState_(st) {
  st = st || state_();
  return {ok: true, open: st.open, soldOut: st.soldOut, bakeDate: st.bakeDate, bakeLabel: st.bakeLabel,
    opensAt: st.opensAt, opensLabel: st.opensLabel, closesAt: st.closesAt, breads: st.breads, maxEach: st.maxEach,
    bit: st.bit, bitLink: st.bitLink, paybox: st.paybox, whatsapp: st.whatsapp, notice: st.notice,
    msgBefore: st.msgBefore, msgClosed: st.msgClosed, msgSoldOut: st.msgSoldOut, now: Date.now()};
}

function settings_() {
  var set = {};
  ss_().getSheetByName(SH.settings).getDataRange().getDisplayValues().slice(1).forEach(function (r) {
    if (r[0]) set[r[0].trim()] = String(r[1]).trim();
  });
  return set;
}
function maxEach_(set) {
  if (!(MAX_EACH_KEY in set)) return MAX_EACH_DEFAULT;
  var n = Math.floor(Number(set[MAX_EACH_KEY]));
  return n > 0 ? n : 0; // 0 = no limit
}
function bakeDate_() { return settings_()['תאריך אפייה'] || ''; }

function ensureColumns_(sh, names) {
  var lastCol = Math.max(sh.getLastColumn(), 1);
  var header = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  while (header.length && !header[header.length - 1]) header.pop();
  names.forEach(function (n) {
    if (header.indexOf(n) < 0) {
      header.push(n);
      sh.getRange(1, header.length).setValue(n);
    }
  });
  return header;
}

// ---------- helpers ----------
function device_(d) { return d === 'טאבלט' ? 'טלפון' : DEVICES.indexOf(d) >= 0 ? d : ''; } // older pages still send טאבלט
function clean_(s, max) { return String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max); }
function safe_(s) { return /^[=+\-@]/.test(s) ? "'" + s : s; } // a leading = + - @ would make the cell a formula
function items_(raw) {
  var out = {};
  raw = raw || {};
  Object.keys(raw).forEach(function (k) {
    var q = Math.floor(Number(raw[k]));
    if (q > 0 && q <= 20) out[clean_(k, 40)] = q;
  });
  return out;
}
function parse_(s) {
  if (!s) return null;
  var m = String(s).match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  var p = function (x) { return ('0' + x).slice(-2); };
  return Utilities.parseDate(m[1] + '-' + p(m[2]) + '-' + p(m[3]) + ' ' + p(m[4] || 0) + ':' + (m[5] || '00'), TZ, 'yyyy-MM-dd HH:mm');
}
function label_(ymd) {
  var d = parse_(ymd);
  if (!d) return ymd || '';
  var dow = Number(Utilities.formatDate(d, TZ, 'u')) % 7; // 1=Mon..7=Sun
  return 'יום ' + DAYS[dow] + ' ' + Utilities.formatDate(d, TZ, 'd.M');
}
function whenLabel_(d) {
  var dow = Number(Utilities.formatDate(d, TZ, 'u')) % 7;
  return 'ביום ' + DAYS[dow] + ' ' + Utilities.formatDate(d, TZ, 'd.M') + ' ב־' + Utilities.formatDate(d, TZ, 'H:mm');
}
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// ---------- one-time setup (Run from the editor) ----------
function setup() {
  var ss = ss_();
  makeDraftsSheet_();
  var T = setupWeeklyMenu_();
  ensureColumns_(ss.getSheetByName(SH.orders), ['מכשיר', 'מזהה', 'ביקור', 'הגיע מ']);
  setupCustomers_();
  setupAdmin_();

  // "הגדרות": rows for the closed-page popup texts, added once with a default text
  var st = ss.getSheetByName(SH.settings);
  var have = st.getRange(1, 1, Math.max(st.getLastRow(), 1), 1).getDisplayValues().map(function (r) { return r[0].trim(); });
  MSGS.forEach(function (m) {
    if (have.indexOf(m[0]) >= 0) return;
    var r = st.getLastRow() + 1;
    st.getRange(r, 1, 1, 2).setValues([[m[0], m[1]]]);
    st.getRange(r, 2).setWrap(true).setNote('השורה הראשונה היא הכותרת בפופאפ. אפשר לכתוב {פתיחה} או {אפייה}. Alt+Enter לשורה חדשה.');
  });
  if (have.indexOf(MAX_EACH_KEY) < 0) {
    var mr = st.getLastRow() + 1;
    st.getRange(mr, 1, 1, 2).setValues([[MAX_EACH_KEY, MAX_EACH_DEFAULT]]);
    st.getRange(mr, 2).setNote('כמה לחמים מכל סוג לקוח יכול להזמין בהזמנה אחת בדף ההזמנות. תא ריק = בלי הגבלה. אפליקציית הניהול לא מוגבלת.');
  }

  // "לפי לחם": per bread, how many were planned, ordered on the site, reserved by hand, and what is left
  var sh = ss.getSheetByName(SH.byBread) || ss.insertSheet(SH.byBread, 1);
  sh.clear();
  sh.setRightToLeft(true);
  sh.getRange(1, 1, 1, 6).setValues([['לחם', 'כמות השבוע', 'הוזמן באתר', 'שמירות ידניות', 'סה״כ הוזמן', 'נשארו']]);
  sh.getRange('A2').setValue('סה״כ');
  ['B', 'C', 'D', 'E', 'F'].forEach(function (c) { sh.getRange(c + '2').setFormula('=SUM(' + c + '3:' + c + '20)'); });
  sh.getRange('A3').setFormula("=IFERROR(FILTER('תפריט'!A2:A,'תפריט'!A2:A<>\"\",(('תפריט'!" + T + "2:" + T + "<>\"ספיישל\")*('תפריט'!H2:H<>\"לא\"))+('תפריט'!A2:A=IFERROR(VLOOKUP(\"ספיישל השבוע\",'הגדרות'!A:B,2,0),\"\"))),\"\")");
  // Sheets turns the bake date in "הזמנות" into a real date, while the settings cell may be text,
  // so the settings value is turned into a date before comparing.
  var col = "INDEX('הזמנות'!$A$2:$Z,0,MATCH($A{r},'הזמנות'!$1:$1,0))";
  var day = "IF(ISNUMBER('הגדרות'!$B$2),'הגדרות'!$B$2,DATEVALUE('הגדרות'!$B$2))";
  for (var r = 3; r <= 20; r++) {
    var c2 = col.replace('{r}', r);
    sh.getRange(r, 2, 1, 5).setFormulas([[
      '=IF($A' + r + '="","",IFERROR(INDEX(\'תפריט\'!$F$2:$F,MATCH($A' + r + ',\'תפריט\'!$A$2:$A,0)),0))',
      '=IF($A' + r + '="","",IFERROR(SUMIFS(' + c2 + ",'הזמנות'!$B$2:$B," + day + ",'הזמנות'!$J$2:$J,\"אתר\"),0))",
      '=IF($A' + r + '="","",IFERROR(SUMIFS(' + c2 + ",'הזמנות'!$B$2:$B," + day + ",'הזמנות'!$J$2:$J,\"<>אתר\"),0))",
      '=IF($A' + r + '="","",C' + r + '+D' + r + ')',
      '=IF($A' + r + '="","",B' + r + '-E' + r + ')'
    ]]);
  }
  sh.getRange('H1').setFormula("=\"לאפייה של \"&'הגדרות'!B2");
  styleHeader_(sh, 6);
  sh.getRange(2, 1, 1, 6).setFontWeight('bold');
  sh.setFrozenRows(2);
  sh.setColumnWidth(1, 160);

  // "השבוע": totals row sums only money and bread columns
  var wk = ss.getSheetByName(SH.week);
  if (wk) {
    wk.getRange('A3').setFormula("=IFERROR(FILTER('הזמנות'!A2:Z,TO_TEXT('הזמנות'!B2:B)=TO_TEXT('הגדרות'!B2)),\"עוד אין הזמנות לתאריך הזה\")");
    wk.getRange('A3:A').setNumberFormat('yyyy-mm-dd hh:mm');
    wk.getRange('B3:B').setNumberFormat('yyyy-mm-dd');
  }
  if (wk) wk.getRange('A2').setFormula("=ARRAYFORMULA(IF(COLUMN('הזמנות'!A1:Z1)=1,\"סה״כ ל\"&'הגדרות'!B2,IF('הזמנות'!A1:Z1=\"מקור\",COUNTA(C3:C)&\" הזמנות\",IF(ISNUMBER(MATCH('הזמנות'!A1:Z1,{'תפריט'!A2:A;\"סה״כ ₪\"},0)),MMULT(SEQUENCE(1,ROWS(A3:A300),1,0),N(+A3:Z300)),\"\"))))");
  CacheService.getScriptCache().remove(CACHE_KEY);
}

// "תפריט": a "סוג" column (קבוע / ספיישל), dropdowns for "בתפריט" and "סוג",
// and in "הגדרות" a "ספיישל השבוע" row whose dropdown lists only the specials.
function setupWeeklyMenu_() {
  var ss = ss_();
  var menu = ss.getSheetByName(SH.menu);
  var header = ensureColumns_(menu, ['סוג', 'רשימת הספיישלים', 'פופולרי']);
  var tc = header.indexOf('סוג') + 1, lc = header.indexOf('רשימת הספיישלים') + 1;
  var T = col_(tc);
  menu.getRange(2, lc).setFormula('=IFERROR(FILTER(A2:A,' + T + '2:' + T + '="ספיישל"),"")');
  menu.getRange(1, tc).setFontWeight('bold').setBackground('#f3e4c4');
  menu.getRange(1, lc).setFontWeight('bold').setBackground('#f3e4c4');
  var n = 60;
  var names = menu.getRange(2, 1, n, 1).getDisplayValues();
  var types = menu.getRange(2, tc, n, 1).getDisplayValues();
  menu.getRange(2, tc, n, 1).setValues(types.map(function (t, i) { return [names[i][0] && !t[0] ? 'קבוע' : t[0]]; }));
  menu.getRange(2, tc, n, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['קבוע', 'ספיישל'], true).setAllowInvalid(false).build());
  var pc = header.indexOf('פופולרי') + 1;
  menu.getRange(1, pc).setFontWeight('bold').setBackground('#f3e4c4');
  menu.getRange(2, pc, n, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['כן', 'לא'], true).setAllowInvalid(true).build());
  menu.getRange(2, 8, n, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['כן', 'לא'], true).setAllowInvalid(true).build());

  var set = ss.getSheetByName(SH.settings);
  var keys = set.getRange(1, 1, Math.max(set.getLastRow(), 1), 1).getDisplayValues().map(function (r) { return r[0].trim(); });
  var row = keys.indexOf('ספיישל השבוע') + 1;
  if (!row) { row = set.getLastRow() + 1; set.getRange(row, 1).setValue('ספיישל השבוע'); }
  set.getRange(row, 2).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInRange(menu.getRange(2, lc, n, 1), true).setAllowInvalid(false)
    .setHelpText('בוחרים את הספיישל של השבוע. משאירים ריק כשאין ספיישל.').build());
  return T;
}
function col_(n) { var s = ''; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = (n - m - 1) / 26; } return s; }

function makeDraftsSheet_() {
  var ss = ss_();
  var sh = ss.getSheetByName(SH.drafts);
  if (sh) return sh;
  sh = ss.insertSheet(SH.drafts);
  sh.setRightToLeft(true);
  sh.getRange(1, 1, 1, 8).setValues([['עדכון אחרון', 'תאריך אפייה', 'שם', 'טלפון', 'מכשיר', 'בסל', 'מה קרה', 'מזהה']]);
  sh.getRange('A:D').setNumberFormat('@');
  styleHeader_(sh, 8);
  sh.setFrozenRows(1);
  return sh;
}

function styleHeader_(sh, n) {
  sh.getRange(1, 1, 1, n).setFontWeight('bold').setBackground('#f3e4c4');
}

/** להרצה ידנית מתוך העורך: בודק שהכול מחובר ומראה מה הדף יקבל. */
function test() {
  Logger.log(JSON.stringify(publicState_(), null, 2));
}

// ======================= לקוחות (CRM) =======================
// "היסטוריה": כל ההזמנות מהטפסים הישנים, שורה להזמנה (נבנית פעם אחת ב־importHistory).
// "איחוד לקוחות": שם או טלפון -> הלקוח שאליו הוא שייך. אפשר להוסיף שורות ואז לרענן.
// "לקוחות": שורה לכל לקוח. העמודות המחושבות נכתבות מחדש בכל רענון,
// העמודות הידניות (הערות, תגיות...) לא נדרסות אף פעם. אפשר למיין ולסנן בחופשיות.
var HISTORY_FILES = [
  ['1CBTu36AqD3l4h24-DZMkzHDclmhRR1GeI6pUjd7t5qk', '2023'],
  ['1wq5DTcLiIncB-_ELc9kb9ABkD0ptCuaQLOBT6MmXmp0', 'מאפי שמרים'],
  ['1-Gg2yw7nKC-QptknMe3vWkZ93o7AqjIdLw0OHBNHbsU', 'ראשי'],
  ['1_lEAgQPOBwz48i9Stmg-cDzq9Xjy8Ad3cRf8iuDfSmg', 'יום אפייה נוסף']
];
var HIST_HEAD = ['תאריך', 'שם', 'טלפון', 'לחמים', 'יחידות', 'סה״כ ₪', 'איסוף או חלוקה', 'פרוסה', 'תשלום', 'הערה', 'קובץ'];
var CRM_CALC = ['טלפון', 'שם', 'שמות נוספים', 'סטטוס', 'הזמנות', 'לחמים', 'סה״כ ₪', 'ממוצע להזמנה', 'לקוח מאז',
  'הזמנה אחרונה', 'שעת הזמנה אחרונה', 'ימים מאז', 'כל כמה שבועות', 'מועדף 1', 'מועדף 2', 'מועדף 3',
  'איסוף או חלוקה', 'פרוסה', 'תשלום מועדף', 'מכשיר', 'הגיע מ', 'פינוקים', 'שווי פינוקים ₪', 'פינוק אחרון',
  'שילם ₪', 'יתרה ₪', 'מכירות ישירות', 'הזמנות אחרונות', 'מזהה'];
var CRM_MANUAL = ['הערות', 'יישוב / כתובת', 'יום הולדת', 'איך הגיע אלינו', 'הערת מסירה', 'שמירה קבועה', 'לחם קבוע', 'טלפון עדכני', 'מיקום', 'סדר חלוקה', 'מסירה', 'נוסף ידנית'];
// bread sold outside the order page (handed over directly), added from the manager app. Counts for the customer and in the stats,
// never touches the stock of the order page. "מזהה תשלום" = the payment recorded with it, when it was paid on the spot.
var DIRECT_HEAD = ['תאריך', 'לקוח', 'שם', 'לחמים', 'יחידות', 'סה״כ ₪', 'הערה', 'נרשם ב', 'מזהה', 'מזהה תשלום'];
var SRC_LABEL = {'אתר': 'דף ההזמנות', 'ידני': 'ידני', 'ישירה': 'מכירה ישירה', 'היסטוריה': 'טופס ישן'};
var NOT_CUSTOMER = 'לא לקוח';
// the starting rules, from the merge we agreed on in the analysis. Added once, editable in "איחוד לקוחות".
var DEFAULT_ALIASES = [
  ['0509400456', NOT_CUSTOMER, 'הזמנות בדיקה'],
  ['טסט', NOT_CUSTOMER, 'הזמנות בדיקה'], ['test', NOT_CUSTOMER, 'הזמנות בדיקה'], ['q', NOT_CUSTOMER, 'הזמנות בדיקה'], ['דגד', NOT_CUSTOMER, 'הזמנות בדיקה'],
  ['0502146670', '0523662377', 'יהונתן מלכה: משק בית אחד עם כרמל ברבר'],
  ['0542373384', '0549169328', 'משפחת דורון (ניר, שחר, עילם)'],
  ['שוקי', '0549169328', 'משפחת דורון'], ['שוקיהו', '0549169328', 'משפחת דורון'], ['ניר', '0549169328', 'משפחת דורון'],
  ['0549140415', '0546663009', 'אייר ולאה ליפקס חמו'],
  ['0544986905', '0504334548', 'נעם: משק בית אחד עם ארגמן ונושי'],
  ['נעם', '0504334548', 'כל "נעם" הוא נעם וארגמן'], ['נושי', '0504334548', 'ארגמן ונושי'],
  ['0542498829', '0524400105', 'יותם: משק בית אחד עם קאי'],
  ['נטע', '0524294362', 'נטע בלי שם משפחה = נטע גל'],
  ['נטע מפתח', '0502505595', 'נטע אלחנני'], ['נטע המפתח', '0502505595', 'נטע אלחנני'],
  ['דנה', '0522498340', 'דנה בלי שם משפחה = דנה ליפמן'],
  ['כרמל', '0524650133', 'כרמל בלי שם משפחה = כרמל בנצור'],
  ['נועם', '0546869386', 'נועם בלי שם משפחה = נועם דהן'],
  ['פצ׳יץ׳', NOT_CUSTOMER, 'הזמנות בדיקה'],
  // what Ori sorted out on 2.12.2026
  ['נויצ', '0525888690', 'נוי גלבוע'],
  ['שומר מבואות ים', 'סאלח', 'סאלח'],
  ['תיקי זיתים', 'תיקי', 'אותה תיקי'],
  ['0527395073', '0528739803', 'ברק, בעלה של מירב קופרברג'],
  ['ברק', '0528739803', 'ברק, בעלה של מירב קופרברג'],
  ['דוריתדורית', '0544260526', 'דורית ווקנין'], ['דורחת', '0544260526', 'דורית ווקנין'],
  ['טלי זרעים', '0544541015', 'טלי לביא'],
  ['ספיישל וכוסמין לליה', '0524258989', 'ליה ועומי'],
  ['צימוקים מאיה', '0542107744', 'מאיה מתתיהו'],
  ['שוקיהן', '0549169328', 'משפחת דורון'], ['שוקייהו', '0549169328', 'משפחת דורון'],
  // obvious typos
  ['נוצה', '0527995888', 'ניצה חדידה'], ['גרולה', '0505317992', 'גאולה'], ['גאולנ', '0505317992', 'גאולה'],
  ['זהית', '0544519746', 'זהבית'], ['הבית', '0544519746', 'זהבית'], ['אעות', '0523411006', 'רעות'],
  ['ורדית', '0503509950', 'ורדית שריד'], ['ואדית', '0503509950', 'ורדית שריד'], ['ןורדית', '0503509950', 'ורדית שריד'],
  ['תפ לב', '0507811986', 'תם לב'], ['צלם לב', '0507811986', 'תם לב'], ['נאע גצ', '0524294362', 'נטע גל'],
  ['למי', '0505892153', 'מלי'], ['כנת', '0528828689', 'ענת ברמן'], ['קטי', '0524400105', 'קאי'],
  ['ג׳וני', '0523662377', 'יהונתן מלכה'], ['גוני', '0523662377', 'יהונתן מלכה'], ['רוצי', '0544501158', 'רותי ליפמן'],
  ['לקוחה', '0546869386', 'נועם, "לקוחה מספר 1"'], ['אורחי', '0506464395', 'אורלי'],
  // Ori's answers, 2.12.2026
  ['טלי', '0544541015', 'טלי לביא'],
  ['מיכל', '0547040765', 'מיכל רוטשילד'], ['יכל', '0547040765', 'מיכל רוטשילד'], ['nhfk', '0547040765', 'מיכל רוטשילד (מקלדת באנגלית)'],
  ['כפרי מיכל', '0547040765', 'מיכל רוטשילד'], ['מלימומיכל', '0505892153 + 0547040765', 'מלי ומיכל, מתחלק ביניהן'],
  ['0526645448', '0502788028', 'אריאל ועדן (לא אריאל עמרני)'], ['עדן', '0502788028', 'אריאל ועדן'],
  ['אריאל ועדן', '0502788028', 'אריאל ועדן'], ['eden', '0502788028', 'אריאל ועדן'],
  ['אריאל', '0528134504', 'אריאל עמרני (הזמנה גדולה עוברת לאריאל ועדן)'],
  ['אורי כוסמין', '0525405691', 'אורי פולק'], ['אורי', '0525405691', 'אורי פולק'],
  ['יעל', '0506271029', 'יעל מורג'], ['עינת', '0544444539', 'עינת צור'], ['יובל', '0523465526', 'יובל באומהורן'],
  ['בצד', NOT_CUSTOMER, 'לחמים ששמת בצד באפליקציה'], ['שכן', NOT_CUSTOMER, 'למחוק'], ['נחמן זיתים', NOT_CUSTOMER, 'למחוק'], ['עירית זרעים', NOT_CUSTOMER, 'למחוק'],
  ['דוכס', '0549169328', 'משפחת דורון'], ['בומבס', '0504334548', 'נושי ונעם'], ['אוריס', '0507994615', 'אורי סלוטקי'],
  ['עופר', '0542107744', 'מאיה מתתיהו'], ['מלמל', '0523662377', 'כרמל ויהונתן'], ['לחם איטלקי מלמל', '0523662377', 'כרמל ויהונתן']
];
// orders without a phone that land on the first customer but have more breads than this go to the second
var BY_SIZE = [['0528134504', 2, '0502788028']]; // אריאל עמרני orders 1-2, more is אריאל ועדן
// short bread names; the first match wins, so "תאנים ופרג" is checked before "פרג"
var BREAD_KEYS = [['תאנים', 'תאנים ופרג'], ['פרג', 'אגוזי מלך עטוף בפרג'], ['כפרי עם אגוזי', 'כפרי אגוזים'],
  ['מייפל', 'מלא אגוזים ומייפל'], ['כוסמין', 'כוסמין'], ['זרעים', 'זרעים'], ['זיתים', 'זיתים'], ['כפרי', 'כפרי'],
  ['איטלקי', 'איטלקי'], ['חלפיניו', 'חלפיניו גאודה'], ['חצי חצי', 'צימוקים אגוזים'], ['צימוקים', 'צימוקים אגוזים'],
  ['בצל', 'בצל מקורמל'], ['פולנטה', 'פולנטה פלפל שחור'], ['באגט', 'באגט'], ['בייגל', 'בייגל'], ['פרעצל', 'פרעצל'],
  ['100% מלא', 'מלא']];
var ROW_KEYS_ = {}, LAST_ITEMS_ = {}, RECENT_ITEMS_ = {}, NAME_KEYS_ = {}, HIST_ = {}, BREADS_ = {}; // filled by computeCustomers_
var ORDER_COLS = ['זמן', 'תאריך אפייה', 'שם', 'טלפון', 'איסוף או חלוקה', 'פרוסה', 'תשלום', 'הערה', 'סה״כ ₪', 'מקור', 'מכשיר', 'מזהה', 'ביקור', 'הגיע מ', 'פינוק'];

// a name you type in "לקוחות" is kept: it is saved here (by customer) and wins over the calculated name.
// Clearing the cell goes back to the calculated name.
function onEdit(e) {
  try {
    var r = e && e.range;
    if (!r || r.getSheet().getName() !== SH.customers || r.getRow() < 2) return;
    var sh = r.getSheet();
    var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
    var nc = head.indexOf('שם') + 1, ic = head.indexOf('מזהה') + 1;
    if (!nc || !ic || nc < r.getColumn() || nc > r.getLastColumn()) return;
    var names = sh.getRange(r.getRow(), nc, r.getNumRows(), 1).getDisplayValues();
    var ids = sh.getRange(r.getRow(), ic, r.getNumRows(), 1).getDisplayValues();
    var ov = nameOverrides_();
    ids.forEach(function (id, i) {
      id = String(id[0]); var n = String(names[i][0]).trim();
      if (!id) return;
      if (n) ov[id] = n; else delete ov[id];
    });
    saveNameOverrides_(ov);
  } catch (err) {}
}
function nameOverrides_() {
  var sh = ss_().getSheetByName(SH.names), ov = {};
  if (sh && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 2).getDisplayValues().forEach(function (r) { if (r[0] && r[1]) ov[r[0]] = r[1]; });
  return ov;
}
function saveNameOverrides_(ov) {
  var ss = ss_(), sh = ss.getSheetByName(SH.names);
  if (!sh) { sh = ss.insertSheet(SH.names); sh.setRightToLeft(true); sh.getRange('A:A').setNumberFormat('@'); sh.hideSheet(); }
  sh.clearContents();
  var rows = [['מזהה', 'השם שבחרת']].concat(Object.keys(ov).map(function (k) { return [k, ov[k]]; }));
  sh.getRange(1, 1, rows.length, 2).setValues(rows);
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('🍞 לקוחות')
    .addItem('רענון הלקוחות עכשיו', 'rebuildCustomers')
    .addItem('ייבוא ההיסטוריה מחדש', 'importHistory')
    .addToUi();
}

function setupCustomers_() {
  var ss = ss_();
  var al = ss.getSheetByName(SH.aliases);
  if (!al) {
    al = ss.insertSheet(SH.aliases);
    al.setRightToLeft(true);
    al.getRange('A:B').setNumberFormat('@');
    al.getRange(1, 1, 1, 3).setValues([['שם או טלפון כפי שנרשם', 'שייך ללקוח (טלפון, או "' + NOT_CUSTOMER + '")', 'למה']]);
    al.getRange(2, 1, DEFAULT_ALIASES.length, 3).setValues(DEFAULT_ALIASES);
    styleHeader_(al, 3);
    al.setFrozenRows(1);
    al.setColumnWidths(1, 2, 220);
    al.setColumnWidth(3, 320);
  }
  // rules added in later versions are appended once, your own rows stay as they are
  var haveA = al.getRange(1, 1, al.getLastRow(), 1).getDisplayValues().map(function (r) { return norm_(r[0]); });
  var missing = DEFAULT_ALIASES.filter(function (d) { return haveA.indexOf(norm_(d[0])) < 0; });
  if (missing.length) al.getRange(al.getLastRow() + 1, 1, missing.length, 3).setValues(missing);
  var sh = ss.getSheetByName(SH.customers);
  if (sh) ensureColumns_(sh, CRM_MANUAL); // your own columns added in later versions go at the end
  if (sh) { // columns that changed name or were dropped
    var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(function (x) { return String(x).trim(); });
    if (h.indexOf('תשלום') >= 0 && h.indexOf('תשלום מועדף') < 0) sh.getRange(1, h.indexOf('תשלום') + 1).setValue('תשלום מועדף');
    if (h.indexOf('סלים שלא הושלמו') >= 0) sh.deleteColumn(h.indexOf('סלים שלא הושלמו') + 1);
    // "תגיות" was dropped; removed only while nothing was written in it
    // calculated columns added in later versions go in just before "מזהה"
    CRM_CALC.forEach(function (name) {
      var hh = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(function (x) { return String(x).trim(); });
      if (hh.indexOf(name) >= 0) return;
      var at = hh.indexOf('מזהה') + 1 || hh.length + 1;
      sh.insertColumnBefore(at);
      sh.getRange(1, at).setValue(name).setFontWeight('bold').setBackground('#f3e4c4');
    });
    h = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(function (x) { return String(x).trim(); });
    var tg = h.indexOf('תגיות') + 1;
    if (tg && sh.getLastRow() > 1 && !sh.getRange(2, tg, sh.getLastRow() - 1, 1).getDisplayValues().some(function (r) { return r[0]; })) sh.deleteColumn(tg);
  }
  if (!sh) {
    sh = ss.insertSheet(SH.customers, 0);
    sh.setRightToLeft(true);
    var head = CRM_CALC.concat(CRM_MANUAL);
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#f3e4c4');
    sh.getRange(1, CRM_CALC.length + 1, 1, CRM_MANUAL.length).setBackground('#d9ead3');
    sh.getRange(1, CRM_CALC.length + 1).setNote('מכאן והלאה העמודות שלך. הן לא נדרסות ברענון.');
    sh.getRange('A:A').setNumberFormat('@');
    sh.getRange(1, CRM_CALC.indexOf('מזהה') + 1, sh.getMaxRows(), 1).setNumberFormat('@');
    sh.setFrozenRows(1);
    sh.setFrozenColumns(2);
    sh.setColumnWidth(2, 150);
    sh.setColumnWidth(CRM_CALC.length + 1, 280);
  }
  var gs = ss.getSheetByName(SH.gifts);
  if (!gs) {
    gs = ss.insertSheet(SH.gifts, 1);
    gs.setRightToLeft(true);
    gs.getRange(1, 1, 1, 5).setValues([['תאריך', 'לקוח', 'סוג', 'שווי ₪', 'הערה']]);
    styleHeader_(gs, 5);
    gs.setFrozenRows(1);
    gs.getRange('A2:A').setNumberFormat('yyyy-mm-dd');
    gs.getRange('B2:B').setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInRange(sh.getRange('B2:B'), true).setAllowInvalid(true).build());
    gs.getRange('C2:C').setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(GIFT_TYPES.map(function (t) { return t[0]; }), true).setAllowInvalid(true).build());
    gs.getRange('D1').setNote('כמה שקלים ויתרת. הנחה של 3 ש״ח = 3. אם משאירים ריק: לחם = 24, חצי לחם = 12.');
    gs.setColumnWidth(2, 160); gs.setColumnWidth(3, 150); gs.setColumnWidth(5, 300);
  }
  directSheet_();
  // refresh every 10 minutes, so new orders show up without doing anything
  var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'rebuildCustomers'; });
  if (!has) ScriptApp.newTrigger('rebuildCustomers').timeBased().everyMinutes(10).create();
  if (!ss.getSheetByName(SH.history)) {
    try { importHistory(); } catch (err) { Logger.log('ייבוא ההיסטוריה נכשל: ' + err); }
  }
  rebuildCustomers();
}

function directSheet_() {
  var ss = ss_(), ds = ss.getSheetByName(SH.direct);
  if (ds) return ds;
  ds = ss.insertSheet(SH.direct);
  ds.setRightToLeft(true);
  ds.getRange(1, 1, 1, DIRECT_HEAD.length).setValues([DIRECT_HEAD]);
  styleHeader_(ds, DIRECT_HEAD.length);
  ds.setFrozenRows(1);
  ds.getRange('A:C').setNumberFormat('@');
  ds.getRange('H:J').setNumberFormat('@');
  ds.getRange('A1').setNote('לחמים שמכרת מחוץ לדף ההזמנות. נרשם מכרטיס הלקוח באפליקציה ("מכרתי לו לחם"). נספר בלקוחות ובנתונים, לא במלאי.');
  ds.getRange('B1').setNote('הלקוח: טלפון (9 ספרות בלי 0) או שם:...');
  ds.setColumnWidth(4, 220); ds.setColumnWidth(7, 220);
  return ds;
}

/** קורא את 4 קבצי ההזמנות הישנים ובונה מחדש את הלשונית "היסטוריה". אפשר להריץ שוב בכל עת. */
function importHistory() {
  var rows = [];
  HISTORY_FILES.forEach(function (f) {
    var file = SpreadsheetApp.openById(f[0]);
    var sum = file.getSheetByName('Order Summary').getDataRange().getDisplayValues();
    var li = file.getSheetByName('Line Items').getDataRange().getDisplayValues();
    var H = sum[0].map(function (h) { return String(h).trim(); });
    var L = li[0].map(function (h) { return String(h).trim(); });
    // some forms have the same question twice; take the first answered one
    var get = function (r, test) {
      for (var i = 0; i < H.length; i++) if (test(H[i]) && String(r[i]).trim()) return String(r[i]).trim();
      return '';
    };
    var lc = function (n) { return L.indexOf(n); };
    var dead = /trash|cancel|refund|delete/i;
    var lines = {};
    li.slice(1).forEach(function (r) {
      if (!r[lc('Id')] || dead.test(r[lc('Status')])) return;
      var id = String(r[lc('Id')]).split('.')[0];
      var q = Number(r[lc('Quantity')]) || 0;
      if (!q) return;
      var o = lines[id] || (lines[id] = {items: {}, amount: 0, units: 0});
      var b = breadName_(r[lc('Product')]);
      o.items[b] = (o.items[b] || 0) + q;
      o.units += q;
      o.amount += Number(String(r[lc('Amount')]).replace(/[^\d.]/g, '')) || 0;
    });
    sum.slice(1).forEach(function (r) {
      var id = r[H.indexOf('Id')];
      if (!id || dead.test(r[H.indexOf('Status')])) return;
      var o = lines[id];
      if (!o) return;
      var total = o.amount || Number(String(get(r, function (h) { return h.indexOf('עלות') >= 0; })).replace(/[^\d.]/g, '')) || 0;
      rows.push([
        ymd_(r[H.indexOf('Date')]).day,
        get(r, function (h) { return h === 'שם'; }),
        get(r, function (h) { return h === 'טלפון'; }),
        itemsText_(o.items), o.units, total,
        get(r, function (h) { return h.indexOf('איסוף') >= 0; }).replace(/\s*בשעות.*$/, ''),
        get(r, function (h) { return h.indexOf('פרוס') >= 0; }),
        get(r, function (h) { return h.indexOf('תשלום') >= 0; }),
        get(r, function (h) { return h.indexOf('הערות') >= 0; }),
        f[1]
      ].map(function (v) { return typeof v === 'string' ? safe_(v) : v; }));
    });
  });
  rows.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
  var ss = ss_();
  var sh = ss.getSheetByName(SH.history) || ss.insertSheet(SH.history);
  sh.clear();
  sh.setRightToLeft(true);
  sh.getRange('A:D').setNumberFormat('@');
  sh.getRange(1, 1, 1, HIST_HEAD.length).setValues([HIST_HEAD]);
  if (rows.length) sh.getRange(2, 1, rows.length, HIST_HEAD.length).setValues(rows);
  styleHeader_(sh, HIST_HEAD.length);
  sh.setFrozenRows(1);
  Logger.log('יובאו ' + rows.length + ' הזמנות');
  return rows.length;
}

/** בונה מחדש את הלשונית "לקוחות": קבועים, חדשים, מזדמנים ורדומים, ובכל קבוצה לפי א׳-ת׳. רץ לבד כל 10 דקות. */
function rebuildCustomers() {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(20000)) return;
  try {
    var sh = ss_().getSheetByName(SH.customers);
    if (!sh) return;
    var custs = computeCustomers_();
    var lastCol = Math.max(sh.getLastColumn(), 1);
    var head = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
    var idCol = head.indexOf('מזהה');
    if (idCol < 0) throw new Error('חסרה העמודה "מזהה" בלשונית לקוחות');
    var calcAt = CRM_CALC.map(function (n) { return head.indexOf(n); });
    var isCalc = head.map(function (h) { return CRM_CALC.indexOf(h) >= 0; });
    // what you typed yourself (every column that is not calculated), by customer
    var n = Math.max(sh.getLastRow() - 1, 0);
    var old = n ? sh.getRange(2, 1, n, lastCol).getValues() : [];
    var mine = {};
    old.forEach(function (r) {
      var id = String(r[idCol]);
      if (!id) return;
      var any = r.some(function (v, j) { return !isCalc[j] && v !== '' && v !== null; });
      if (any) mine[id] = r;
    });
    var rows = [];
    var add = function (id, calc) {
      var r = head.map(function (h, j) { return isCalc[j] ? '' : (mine[id] ? mine[id][j] : ''); });
      CRM_CALC.forEach(function (name, i) { if (calcAt[i] >= 0) r[calcAt[i]] = calc[i]; });
      rows.push(r);
    };
    Object.keys(custs).forEach(function (id) { add(id, custs[id].row); });
    // a customer that was merged away but has your notes stays, so nothing you wrote is lost
    Object.keys(mine).forEach(function (id) {
      if (custs[id]) return;
      var calc = CRM_CALC.map(function () { return ''; });
      calc[CRM_CALC.indexOf('מזהה')] = id;
      calc[CRM_CALC.indexOf('שם')] = old.filter(function (r) { return String(r[idCol]) === id; })[0][head.indexOf('שם')] || '';
      var r0 = old.filter(function (r) { return String(r[idCol]) === id; })[0];
      var manual = head.indexOf('נוסף ידנית') >= 0 && r0[head.indexOf('נוסף ידנית')] !== '';
      // a customer you added by hand stays a customer until the first order
      calc[CRM_CALC.indexOf('סטטוס')] = manual ? 'חדש' : 'אוחד או נמחק';
      if (manual && /^\d{9}$/.test(id)) calc[CRM_CALC.indexOf('טלפון')] = '0' + id.slice(0, 2) + '-' + id.slice(2);
      add(id, calc);
    });
    var rank = {'קבוע': 1, 'חדש': 2, 'מזדמן': 3, 'רדום': 4};
    var st = head.indexOf('סטטוס'), nm = head.indexOf('שם');
    rows.sort(function (x, y) {
      return (rank[x[st]] || 9) - (rank[y[st]] || 9) || String(x[nm]).localeCompare(String(y[nm]), 'he');
    });
    if (n) sh.getRange(2, 1, n, lastCol).clearContent();
    if (rows.length) sh.getRange(2, 1, rows.length, lastCol).setValues(rows);
  } finally {
    lock.releaseLock();
  }
}

function computeCustomers_() {
  var ss = ss_();
  var recs = [];
  // old forms
  var hs = ss.getSheetByName(SH.history);
  if (hs && hs.getLastRow() > 1) {
    hs.getRange(2, 1, hs.getLastRow() - 1, HIST_HEAD.length).getDisplayValues().forEach(function (r) {
      if (!r[1] && !r[2]) return;
      var d = ymd_(r[0]);
      recs.push({day: d.day, when: d.day, time: '', name: r[1], phone: r[2], items: parseItems_(r[3]),
        total: Number(String(r[5]).replace(/[^\d.]/g, '')) || 0, delivery: r[6], slice: r[7], pay: r[8], device: '', src: '', kind: 'היסטוריה'});
    });
  }
  // the order page (and reservations added by hand)
  var od = ss.getSheetByName(SH.orders).getDataRange().getDisplayValues();
  var oh = (od[0] || []).map(function (h) { return String(h).trim(); });
  var oc = function (n) { return oh.indexOf(n); };
  od.slice(1).forEach(function (r, i) {
    var name = r[oc('שם')], phone = r[oc('טלפון')];
    if (!name && !phone) return;
    var t = ymd_(r[oc('זמן')]), bake = ymd_(r[oc('תאריך אפייה')]);
    var items = {};
    oh.forEach(function (h, i) {
      if (!h || ORDER_COLS.indexOf(h) >= 0) return;
      var q = Number(r[i]) || 0;
      if (q > 0) { var b = breadName_(h); items[b] = (items[b] || 0) + q; }
    });
    var pick = function (n) { return oc(n) >= 0 ? r[oc(n)] : ''; };
    recs.push({id: pick('מזהה'), row: i + 2, day: bake.day || t.day, when: t.day || bake.day, time: t.time, name: name, phone: phone, items: items,
      total: Number(String(pick('סה״כ ₪')).replace(/[^\d.]/g, '')) || 0, delivery: pick('איסוף או חלוקה'),
      slice: pick('פרוסה'), pay: pick('תשלום'), device: device_(pick('מכשיר')), src: pick('הגיע מ'), kind: pick('מקור')});
  });

  // gifts typed by hand: the customer is picked from the list (or a phone is typed)
  var gs = ss.getSheetByName(SH.gifts);
  if (gs && gs.getLastRow() > 1) {
    gs.getRange(2, 1, gs.getLastRow() - 1, Math.max(6, Math.min(gs.getLastColumn(), 7))).getDisplayValues().forEach(function (r) {
      if (!r[1]) return;
      var type = String(r[2]).trim(), val = String(r[3]).replace(/[^\d.]/g, '');
      var def = GIFT_TYPES.filter(function (t) { return t[0] === type; })[0];
      recs.push({gift: true, giftDay: ymd_(r[0]).day, giftBake: ymd_(r[5]).day || '', giftType: type, giftValue: val ? Number(val) : (def ? def[1] : 0),
        day: '', when: '', time: '', name: r[1], phone: phone9_(r[1]) ? r[1] : '', items: {}, total: 0});
    });
  }

  // ----- who is who -----
  var A = aliases_();
  var follow = function (k) { // phone -> household phone, a few hops at most
    for (var i = 0; i < 4 && A.phone[k]; i++) k = A.phone[k];
    return k;
  };
  var first = function (n) { return norm_(n).split(/[\s,]+/)[0] || ''; };
  recs.forEach(function (o) { var p = phone9_(o.phone); o.key = p ? follow(p) : ''; o.byPhone = !!p; });
  // typos: a phone one or two digits off a more common phone with the same first name
  var cnt = {}, firsts = {};
  recs.forEach(function (o) {
    if (!o.key || o.key === NOT_CUSTOMER) return;
    cnt[o.key] = (cnt[o.key] || 0) + 1;
    (firsts[o.key] = firsts[o.key] || {})[first(o.name)] = 1;
  });
  var keys = Object.keys(cnt), fix = {};
  keys.forEach(function (k) {
    var best = '';
    keys.forEach(function (q) {
      if (q === k || cnt[q] < cnt[k] || (cnt[q] === cnt[k] && q > k) || digitDiff_(k, q) > 2) return;
      var same = Object.keys(firsts[k]).some(function (w) { return w && firsts[q][w]; });
      if (same && (!best || cnt[q] > cnt[best])) best = q;
    });
    if (best) fix[k] = best;
  });
  var top = function (k) { for (var i = 0; i < 5 && fix[k]; i++) k = fix[k]; return k; };
  recs.forEach(function (o) { if (o.key && o.key !== NOT_CUSTOMER) o.key = follow(top(o.key)); });
  // orders without a usable phone: by the name
  var full = {}, byFirst = {};
  recs.forEach(function (o) {
    if (!o.key || o.key === NOT_CUSTOMER) return;
    var n = norm_(o.name);
    if (n) full[n] = o.key;
    var w = first(o.name);
    if (w) (byFirst[w] = byFirst[w] || {})[o.key] = 1;
  });
  var NAMES = nameOverrides_(); // names you typed in "לקוחות" find their customer too (e.g. in "פינוקים")
  Object.keys(NAMES).forEach(function (id) { full[norm_(NAMES[id])] = id; });
  var junk = /שמור|שמוור|שייר|לשיור|shamur|לבדוק|^שמו$|^שחור$|^מור$/i;
  // a bread name is never a person ("זרעים" with "טלי" in the phone field is טלי's order)
  var isBread = function (w) { return BREAD_KEYS.some(function (k) { return k[0] === w || k[1] === w; }); };
  // one-word names that only ever appear without a phone (סאלח, לני...) are customers too
  var nameKeys = {};
  recs.forEach(function (o) {
    var n = norm_(o.name);
    if (o.key || !n || /[\d\s,]/.test(n) || junk.test(n) || byFirst[n] || A.name[n] || full[n] || isBread(n)) return;
    nameKeys[n] = 'שם:' + n;
  });
  var word = function (w) {
    if (!w) return '';
    if (A.name[w]) return A.name[w] instanceof Array ? '' : A.name[w];
    if (byFirst[w] && Object.keys(byFirst[w]).length === 1) return Object.keys(byFirst[w])[0];
    return nameKeys[w] || '';
  };
  // everyone named in a free-text name, e.g. "ניצה, אורלי ואניק" or "רעות כוסמין, ניצה זיתים"
  var people = function (text) {
    var found = [];
    text.split(/[\s,+\/\-–]+/).forEach(function (w) {
      var k = word(w) || (w.length > 2 && w.charAt(0) === 'ו' ? word(w.slice(1)) : '');
      if (k && k !== NOT_CUSTOMER) { k = follow(k); if (found.indexOf(k) < 0) found.push(k); }
    });
    return found;
  };
  var extraRecs = [];
  recs.forEach(function (o) {
    if (o.key) return;
    var n = norm_(o.name), extra = norm_(o.phone);
    var both = extra && !/\d/.test(extra) && extra !== n ? n + ' ' + extra : '';
    var k = (both && (A.name[both] || full[both])) || A.name[n] || full[n] || '';
    var ppl;
    if (k instanceof Array) ppl = k.map(follow);
    else if (k) { o.key = k === NOT_CUSTOMER ? k : follow(k); return; }
    else ppl = people(both || n);
    if (ppl.length === 1) { o.key = ppl[0]; return; }
    if (ppl.length > 1) { // one order for a few people: the breads and the money are split evenly
      var share = 1 / ppl.length;
      o.key = ppl[0]; o.share = share;
      ppl.slice(1).forEach(function (pk) {
        var c = {}; for (var f in o) c[f] = o[f];
        c.key = pk; extraRecs.push(c);
      });
      return;
    }
    if (n && !/\d/.test(n) && n.indexOf(',') < 0 && !junk.test(n)) o.key = 'שם:' + n;
  });
  recs = recs.concat(extraRecs);
  // a big order under a name that is usually small belongs to someone else (אריאל: 1-2 breads, more = אריאל ועדן)
  BY_SIZE.forEach(function (r) {
    var from = phone9_(r[0]), to = phone9_(r[2]);
    recs.forEach(function (o) {
      if (o.byPhone || o.share || o.key !== from) return;
      var u = 0; Object.keys(o.items).forEach(function (b) { u += o.items[b]; });
      if (u > r[1]) o.key = follow(to);
    });
  });

  // bread sold directly: the customer was picked in the app, so the key is already known
  var ds = ss.getSheetByName(SH.direct);
  if (ds && ds.getLastRow() > 1) {
    ds.getRange(2, 1, ds.getLastRow() - 1, DIRECT_HEAD.length).getDisplayValues().forEach(function (r) {
      var k = String(r[1]).trim();
      if (!k) return;
      k = /^\d{9}$/.test(k) ? follow(top(k)) : k;
      var d = ymd_(r[0]).day;
      recs.push({id: r[8], day: d, when: d, time: '', name: r[2], phone: '', items: parseItems_(r[3]), byPhone: true, direct: true,
        total: Number(String(r[5]).replace(/[^\d.]/g, '')) || 0, kind: 'ישירה', key: k});
    });
  }

  // for the manager app: the customer of each order, the last order of each customer, and known names
  ROW_KEYS_ = {}; LAST_ITEMS_ = {}; RECENT_ITEMS_ = {}; NAME_KEYS_ = full; HIST_ = {}; BREADS_ = {};
  var lastWhen = {};
  recs.forEach(function (o) {
    if (!o.key || o.key === NOT_CUSTOMER || o.gift) return;
    if (o.id && !ROW_KEYS_[o.id]) ROW_KEYS_[o.id] = o.key;
    if (o.row && !ROW_KEYS_['#' + o.row]) ROW_KEYS_['#' + o.row] = o.key;
    if (Object.keys(o.items).length) (HIST_[o.key] = HIST_[o.key] || []).push([o.day || o.when, itemsText_(o.items), Math.round(o.total * (o.share || 1) * 10) / 10,
      SRC_LABEL[o.kind] || (o.kind ? o.kind : 'דף ההזמנות'), o.id || '', o.share ? 1 : 0, o.time || '']);
    if (o.direct || o.share || !Object.keys(o.items).length) return;
    var w = (o.when || '') + ' ' + (o.time || '');
    (RECENT_ITEMS_[o.key] = RECENT_ITEMS_[o.key] || []).push({w: w, items: o.items});
    if (!lastWhen[o.key] || w >= lastWhen[o.key]) {
      lastWhen[o.key] = w;
      LAST_ITEMS_[o.key] = {day: o.day, items: o.items, delivery: o.delivery || '', slice: o.slice || '', pay: o.pay || ''};
    }
  });

  // the last 6 orders of each customer, newest first (the app suggests what a regular usually takes)
  Object.keys(RECENT_ITEMS_).forEach(function (k) {
    RECENT_ITEMS_[k] = RECENT_ITEMS_[k].sort(function (a, b) { return a.w < b.w ? 1 : a.w > b.w ? -1 : 0; }).slice(0, 6).map(function (x) { return x.items; });
  });

  Object.keys(HIST_).forEach(function (k) {
    HIST_[k].sort(function (a, b) { var x = a[0] + ' ' + a[6], y = b[0] + ' ' + b[6]; return x < y ? 1 : x > y ? -1 : 0; });
  });

  // ----- money: what was charged since payments are tracked, and what was paid -----
  var track = settings_()['מעקב תשלומים מתאריך'] || bakeDate_();
  var charged = {}, paid = {};
  recs.forEach(function (o) {
    if (!o.key || o.key === NOT_CUSTOMER) return;
    if (o.gift) { if (o.giftType === 'הנחה כפיצוי' && o.giftBake && o.giftBake >= track) paid[o.key] = (paid[o.key] || 0) + (o.giftValue || 0); return; }
    if (o.day && o.day >= track) charged[o.key] = (charged[o.key] || 0) + o.total * (o.share || 1);
  });
  var ps = ss.getSheetByName('תשלומים'); // the payments of the manager app
  if (ps && ps.getLastRow() > 1) {
    ps.getRange(2, 1, ps.getLastRow() - 1, 5).getDisplayValues().forEach(function (r) {
      var k = String(r[2]).trim() || (r[3] ? (NAME_KEYS_[norm_(r[3])] || 'שם:' + norm_(r[3])) : '');
      if (!k) return;
      if (/^\d{9}$/.test(k)) k = follow(top(k));
      paid[k] = (paid[k] || 0) + (Number(String(r[4]).replace(/[^\d.\-]/g, '')) || 0);
    });
  }

  // ----- add it up -----
  var C = {};
  recs.forEach(function (o) {
    if (!o.key || o.key === NOT_CUSTOMER) return;
    var c = C[o.key] || (C[o.key] = {names: {}, sure: {}, days: {}, units: 0, total: 0, items: {}, del: {}, slice: {}, pay: {},
      first: '', last: '', time: '', device: '', src: '', gifts: 0, giftSum: 0, giftLast: ''});
    if (o.gift) {
      c.gifts++; c.giftSum += (o.giftValue || 0) * (o.share || 1);
      var gl = (o.giftDay ? o.giftDay + ' ' : '') + o.giftType;
      if (!c.giftLast || gl > c.giftLast) c.giftLast = gl;
      return;
    }
    // the name shown: names written with a phone count most, an order split between people not at all
    var nm = String(o.name).trim().replace(/\s+/g, ' ');
    if (nm && !o.share) {
      c.names[nm] = (c.names[nm] || 0) + 1;
      if (o.byPhone || 'שם:' + norm_(nm) === o.key) c.sure[nm] = 1;
    }
    if (o.day) c.days[o.day] = 1;
    var sh = o.share || 1;
    c.total += o.total * sh;
    Object.keys(o.items).forEach(function (b) { c.items[b] = (c.items[b] || 0) + o.items[b] * sh; c.units += o.items[b] * sh; });
    tally_(c.del, o.delivery); tally_(c.slice, o.slice); tally_(c.pay, o.pay === 'טרם החלטתי' ? '' : o.pay);
    if (o.when && (!c.first || o.when < c.first)) c.first = o.when;
    if (o.when && (!c.last || o.when >= c.last)) {
      c.last = o.when;
      if (o.time) c.time = o.time;
      if (o.device) c.device = o.device;
      if (o.src) c.src = o.src;
    }
  });
  var today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  var out = {};
  Object.keys(C).forEach(function (k) {
    var c = C[k];
    // the name shown: written with the phone first, then a full name (first + last), then the most common
    var words = function (x) { return x.split(' ').length > 1 ? 1 : 0; };
    var sure = function (x) { return c.sure[x] ? 1 : 0; };
    var heb = function (x) { return /[\u05d0-\u05ea]/.test(x) ? 1 : 0; };
    var names = Object.keys(c.names).sort(function (a, b) {
      return sure(b) - sure(a) || words(b) - words(a) || heb(b) - heb(a) || c.names[b] - c.names[a] || b.length - a.length;
    });
    var orders = Object.keys(c.days).length || 1;
    var since = c.last ? daysBetween_(c.last, today) : '';
    var span = c.first && c.last ? daysBetween_(c.first, c.last) : 0;
    var fav = Object.keys(c.items).sort(function (a, b) { return c.items[b] - c.items[a]; })
      .slice(0, 3).map(function (b) { return b + ' (' + r1_(c.items[b]) + ')'; });
    var status = since !== '' && since > 42 ? 'רדום' :
      orders === 1 && since !== '' && since <= 60 ? 'חדש' : orders >= 5 ? 'קבוע' : 'מזדמן';
    var v = {
      'טלפון': /^\d{9}$/.test(k) ? '0' + k.slice(0, 2) + '-' + k.slice(2) : '',
      'שם': names[0] || '',
      'שמות נוספים': names.slice(1, 4).join(', '),
      'סטטוס': status,
      'הזמנות': orders,
      'לחמים': r1_(c.units),
      'סה״כ ₪': Math.round(c.total),
      'ממוצע להזמנה': Math.round(c.total / orders),
      'לקוח מאז': c.first,
      'הזמנה אחרונה': c.last,
      'שעת הזמנה אחרונה': c.time,
      'ימים מאז': since,
      'כל כמה שבועות': orders > 1 ? Math.round(span / 7 / (orders - 1) * 10) / 10 : '',
      'מועדף 1': fav[0] || '', 'מועדף 2': fav[1] || '', 'מועדף 3': fav[2] || '',
      'איסוף או חלוקה': most_(c.del), 'פרוסה': most_(c.slice), 'תשלום מועדף': most_(c.pay),
      'מכשיר': c.device, 'הגיע מ': c.src,
      'פינוקים': c.gifts || '', 'שווי פינוקים ₪': c.gifts ? Math.round(c.giftSum) : '', 'פינוק אחרון': c.giftLast.trim(),
      // before payments were tracked everything counts as paid
      'שילם ₪': Math.round(c.total - (charged[k] || 0) + (paid[k] || 0)),
      'יתרה ₪': Math.round(((charged[k] || 0) - (paid[k] || 0)) * 100) / 100,
      'מכירות ישירות': (HIST_[k] || []).filter(function (h) { return h[3] === SRC_LABEL['ישירה']; }).length || '',
      'הזמנות אחרונות': (HIST_[k] || []).slice(0, 3).map(function (h) { return dmy_(h[0]) + ': ' + h[1]; }).join(' · '),
      'מזהה': k
    };
    if (NAMES[k]) { v['שמות נוספים'] = [v['שם']].concat(names.slice(1, 3)).filter(function (x) { return x && x !== NAMES[k]; }).join(', '); v['שם'] = NAMES[k]; }
    BREADS_[k] = c.items;
    out[k] = {total: c.total, row: CRM_CALC.map(function (h) { return v[h] === undefined ? '' : v[h]; })};
  });
  return out;
}

function aliases_() {
  var A = {name: {}, phone: {}};
  var sh = ss_().getSheetByName(SH.aliases);
  if (!sh || sh.getLastRow() < 2) return A;
  sh.getRange(2, 1, sh.getLastRow() - 1, 2).getDisplayValues().forEach(function (r) {
    var from = String(r[0]).trim(), to = String(r[1]).trim();
    if (!from || !to) return;
    var one = function (x) { x = x.trim(); return x === NOT_CUSTOMER ? NOT_CUSTOMER : (phone9_(x) || 'שם:' + norm_(x)); };
    // "0501234567 + 0527654321": an order that belongs to two customers, split between them
    var t = to.indexOf('+') > 0 ? to.split('+').map(one) : one(to);
    var p = phone9_(from);
    if (p && from.replace(/[^\d]/g, '').length >= 9) A.phone[p] = t; else A.name[norm_(from)] = t;
  });
  return A;
}

function breadName_(s) {
  s = String(s || '').trim();
  for (var i = 0; i < BREAD_KEYS.length; i++) if (s.indexOf(BREAD_KEYS[i][0]) >= 0) return BREAD_KEYS[i][1];
  return s.replace(/^(ספיישל[!\s-]*)?(לחם\s+)?(שאור\s+)?/, '').trim() || s;
}
function itemsText_(items) { return Object.keys(items).map(function (k) { return items[k] + ' ' + k; }).join(', '); }
function parseItems_(t) {
  var out = {};
  String(t || '').split(',').forEach(function (p) {
    var m = p.trim().match(/^(\d+)\s+(.+)$/);
    if (m) out[m[2]] = (out[m[2]] || 0) + Number(m[1]);
  });
  return out;
}
// 0501234567 / 972501234567 / 050-123-4567 -> 501234567. Anything else is not a phone.
function phone9_(s) {
  var d = String(s || '').replace(/\D/g, '');
  if (d.indexOf('972') === 0) d = d.slice(3);
  d = d.replace(/^0+/, '');
  return /^5\d{8}$/.test(d) ? d : '';
}
function norm_(s) { return String(s || '').toLowerCase().replace(/[‎‏⁦-⁩.!?:"״()]/g, ' ').replace(/\s+/g, ' ').trim(); }
function digitDiff_(a, b) {
  if (a.length !== b.length) return 99;
  var n = 0;
  for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}
function dmy_(d) { var m = /^(\d{4})-(\d\d)-(\d\d)/.exec(d || ''); return m ? +m[3] + '.' + +m[2] : String(d || ''); }
function r1_(x) { return Math.round(x * 10) / 10; }
function tally_(t, v) { v = String(v || '').trim(); if (v) t[v] = (t[v] || 0) + 1; }
function most_(t) { return Object.keys(t).sort(function (a, b) { return t[b] - t[a]; })[0] || ''; }
// a date in any of the formats the sheets show -> {day: 'yyyy-MM-dd', time: 'HH:mm'}
function ymd_(s) {
  s = String(s || '').trim();
  var p = function (x) { return ('0' + x).slice(-2); };
  var m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (m) return {day: m[1] + '-' + p(m[2]) + '-' + p(m[3]), time: m[4] ? p(m[4]) + ':' + m[5] : ''};
  m = s.match(/(\d{1,2})[./](\d{1,2})[./](\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (m) return {day: m[3] + '-' + p(m[2]) + '-' + p(m[1]), time: m[4] ? p(m[4]) + ':' + m[5] : ''};
  return {day: '', time: ''};
}
function daysBetween_(a, b) {
  var t = function (s) { var x = s.split('-'); return Date.UTC(+x[0], +x[1] - 1, +x[2]); };
  return Math.round((t(b) - t(a)) / 86400000);
}
