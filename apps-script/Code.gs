/**
 * הלחם של השכן: שרת ההזמנות.
 * מודבק בגיליון "הזמנות - הלחם של השכן" (הרחבות > Apps Script),
 * ונפרס כ־Web app (Execute as: Me, Who has access: Anyone).
 *
 * מה הוא עושה:
 *  - GET  ?action=menu   -> התפריט של השבוע, כמה נשארו מכל לחם, והאם ההזמנות פתוחות.
 *  - POST {order}        -> בודק מלאי בתוך נעילה, ורק אז רושם שורה בלשונית "הזמנות".
 *  - POST {type:'draft'} -> סל שהתחיל ולא נשלח, נרשם בלשונית "לא הושלמו" (לא נוגע במלאי).
 * הוא לא מחזיר אף פעם שמות, טלפונים או הזמנות של אחרים.
 *
 * אחרי הדבקה של גרסה חדשה: מריצים פעם אחת את setup (בוחרים setup למעלה ולוחצים Run),
 * ואז Deploy > Manage deployments > עיפרון > New version > Deploy.
 */
var TZ = 'Asia/Jerusalem';
var SH = {settings: 'הגדרות', menu: 'תפריט', orders: 'הזמנות', drafts: 'לא הושלמו', byBread: 'לפי לחם', week: 'השבוע'};
var DELIVERY = ['איסוף ממכמורת', 'חלוקה במכמורת', 'חלוקה בגוש ויתקין'];
var SLICE = ['לפרוס', 'לא לפרוס'];
var PAY = ['מזומן', 'ביט', 'פייבוקס', 'טרם החלטתי'];
var DEVICES = ['טלפון', 'מחשב', 'טאבלט'];
var DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
var CACHE_KEY = 'state-v4';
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
  if (body.website) return json_({ok: true}); // honeypot: bots fill hidden fields
  if (body.type === 'draft') return json_(saveDraft_(body));
  return json_(placeOrder_(body));
}

// ---------- orders ----------
function placeOrder_(body) {
  var o = validate_(body);
  if (o.error) return {ok: false, error: 'invalid', message: o.error};
  var lock = LockService.getScriptLock();
  // Every order waits its turn here, so two people can never buy the same last loaf.
  if (!lock.tryLock(45000)) return {ok: false, error: 'busy'};
  try {
    var st = state_();
    if (!st.open) return {ok: false, error: 'closed', state: publicState_(st)};
    var byName = {};
    st.breads.forEach(function (b) { byName[b.name] = b; });
    var short = [], total = 0;
    Object.keys(o.items).forEach(function (name) {
      var b = byName[name];
      if (!b || o.items[name] > b.left) { short.push(name); return; }
      total += o.items[name] * b.price;
    });
    if (short.length) {
      saveDraft_({sid: o.sid, name: o.name, phone: o.phone, device: o.device, items: o.items, reason: 'אזל בזמן ההזמנה: ' + short.join(', ')}, true);
      return {ok: false, error: 'stock', short: short, state: publicState_(st)};
    }
    var sh = ss_().getSheetByName(SH.orders);
    var header = ensureColumns_(sh, Object.keys(o.items).concat(['מכשיר', 'מזהה']));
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
        default: return o.items[h] || '';
      }
    });
    sh.appendRow(row);
    SpreadsheetApp.flush();
    CacheService.getScriptCache().remove(CACHE_KEY);
    removeDraft_(o.sid);
    return {ok: true, total: total, state: publicState_(state_())};
  } catch (err) {
    return {ok: false, error: 'server', message: String(err)};
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
}

function validate_(b) {
  var o = {
    name: clean_(b.name, 60),
    phone: clean_(b.phone, 20).replace(/[^\d+]/g, ''),
    delivery: clean_(b.delivery, 40),
    slice: clean_(b.slice, 20),
    pay: clean_(b.pay, 20),
    notes: clean_(b.notes, 300),
    device: DEVICES.indexOf(b.device) >= 0 ? b.device : '',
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
function saveDraft_(b, insideLock) {
  var sid = clean_(b.sid, 40);
  var items = items_(b.items);
  if (!sid || !Object.keys(items).length) return {ok: true};
  var lock = insideLock ? null : LockService.getDocumentLock();
  if (lock && !lock.tryLock(5000)) return {ok: false, error: 'busy'};
  try {
    var sh = ss_().getSheetByName(SH.drafts) || makeDraftsSheet_();
    var lines = Object.keys(items).map(function (k) { return items[k] + ' ' + k; }).join(', ');
    var row = [Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'), bakeDate_(), safe_(clean_(b.name, 60)),
      clean_(b.phone, 20).replace(/[^\d+]/g, ''), DEVICES.indexOf(b.device) >= 0 ? b.device : '', lines,
      clean_(b.reason, 80) || 'יצא מהדף לפני ששלח', sid];
    var r = findSid_(sh, sid);
    if (r) sh.getRange(r, 1, 1, row.length).setValues([row]); else sh.appendRow(row);
    return {ok: true};
  } catch (err) {
    return {ok: false, error: 'server'};
  } finally {
    if (lock) try { lock.releaseLock(); } catch (e2) {}
  }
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
  var st = publicState_();
  var ttl = 20;
  if (!st.open && st.opensAt && st.opensAt > Date.now()) ttl = Math.max(1, Math.min(ttl, Math.floor((st.opensAt - Date.now()) / 1000)));
  try { cache.put(CACHE_KEY, JSON.stringify(st), ttl); } catch (e) {}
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
    breads: breads,
    bit: set['מספר ביט'] || '', bitLink: set['קישור ביט'] || '', paybox: set['קישור פייבוקס'] || '',
    whatsapp: set['וואטסאפ'] || '', notice: set['הודעה בדף'] || '',
    msgBefore: set[MSGS[0][0]] || '', msgClosed: set[MSGS[1][0]] || '', msgSoldOut: set[MSGS[2][0]] || ''
  };
}

function publicState_(st) {
  st = st || state_();
  return {ok: true, open: st.open, soldOut: st.soldOut, bakeDate: st.bakeDate, bakeLabel: st.bakeLabel,
    opensAt: st.opensAt, opensLabel: st.opensLabel, closesAt: st.closesAt, breads: st.breads,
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
  ensureColumns_(ss.getSheetByName(SH.orders), ['מכשיר', 'מזהה']);

  // "הגדרות": rows for the closed-page popup texts, added once with a default text
  var st = ss.getSheetByName(SH.settings);
  var have = st.getRange(1, 1, Math.max(st.getLastRow(), 1), 1).getDisplayValues().map(function (r) { return r[0].trim(); });
  MSGS.forEach(function (m) {
    if (have.indexOf(m[0]) >= 0) return;
    var r = st.getLastRow() + 1;
    st.getRange(r, 1, 1, 2).setValues([[m[0], m[1]]]);
    st.getRange(r, 2).setWrap(true).setNote('השורה הראשונה היא הכותרת בפופאפ. אפשר לכתוב {פתיחה} או {אפייה}. Alt+Enter לשורה חדשה.');
  });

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
