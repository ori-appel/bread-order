/**
 * הלחם של השכן: שרת ההזמנות.
 * מודבק פעם אחת בגיליון "הזמנות - הלחם של השכן" (הרחבות > Apps Script),
 * ונפרס כ־Web app (Execute as: Me, Who has access: Anyone).
 *
 * מה הוא עושה:
 *  - GET  ?action=menu  -> התפריט של השבוע, כמה נשארו מכל לחם, והאם ההזמנות פתוחות.
 *  - POST {order}       -> בודק מלאי בתוך נעילה, ורק אז רושם שורה בלשונית "הזמנות".
 * הוא לא מחזיר אף פעם שמות, טלפונים או הזמנות של אחרים.
 */
var TZ = 'Asia/Jerusalem';
var SH = {settings: 'הגדרות', menu: 'תפריט', orders: 'הזמנות'};
var FIXED = ['זמן', 'תאריך אפייה', 'שם', 'טלפון', 'איסוף או חלוקה', 'פרוסה', 'תשלום', 'הערה', 'סה״כ ₪', 'מקור'];
var DELIVERY = ['איסוף ממכמורת', 'חלוקה במכמורת', 'חלוקה בגוש ויתקין'];
var SLICE = ['לפרוס', 'לא לפרוס'];
var PAY = ['מזומן', 'ביט', 'פייבוקס', 'טרם החלטתי'];
var DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

function doGet(e) {
  try {
    return json_(publicState_());
  } catch (err) {
    return json_({ok: false, error: 'server', message: String(err)});
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (body.website) return json_({ok: true}); // honeypot: bots fill hidden fields
    var o = validate_(body);
    if (o.error) return json_({ok: false, error: 'invalid', message: o.error});

    if (!lock.tryLock(30000)) return json_({ok: false, error: 'busy'});
    var st = state_();
    if (!st.open) return json_({ok: false, error: 'closed', state: publicState_(st)});

    var byName = {};
    st.breads.forEach(function (b) { byName[b.name] = b; });
    var short = [];
    var total = 0;
    Object.keys(o.items).forEach(function (name) {
      var b = byName[name];
      if (!b) { short.push(name); return; }
      if (o.items[name] > b.left) short.push(name);
      total += o.items[name] * b.price;
    });
    if (short.length) return json_({ok: false, error: 'stock', short: short, state: publicState_(st)});

    var sh = ss_().getSheetByName(SH.orders);
    var header = ensureColumns_(sh, Object.keys(o.items));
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
        default: return o.items[h] || '';
      }
    });
    sh.appendRow(row);
    SpreadsheetApp.flush();
    return json_({ok: true, total: total, state: publicState_(state_())});
  } catch (err) {
    return json_({ok: false, error: 'server', message: String(err)});
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
}

function validate_(b) {
  var clean = function (s, max) { return String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max); };
  var o = {
    name: clean(b.name, 60),
    phone: clean(b.phone, 20).replace(/[^\d+]/g, ''),
    delivery: clean(b.delivery, 40),
    slice: clean(b.slice, 20),
    pay: clean(b.pay, 20),
    notes: clean(b.notes, 300),
    items: {}
  };
  if (!o.name) return {error: 'חסר שם'};
  if (o.phone.replace(/\D/g, '').length < 9) return {error: 'מספר טלפון לא תקין'};
  if (DELIVERY.indexOf(o.delivery) < 0) return {error: 'חסרה בחירת איסוף או חלוקה'};
  if (SLICE.indexOf(o.slice) < 0) o.slice = SLICE[0];
  if (PAY.indexOf(o.pay) < 0) return {error: 'חסרה בחירת אמצעי תשלום'};
  // a leading = + - @ would turn the cell into a formula
  ['name', 'notes'].forEach(function (k) { if (/^[=+\-@]/.test(o[k])) o[k] = "'" + o[k]; });
  var n = 0;
  var items = b.items || {};
  Object.keys(items).forEach(function (k) {
    var q = Math.floor(Number(items[k]));
    if (q > 0 && q <= 20) { o.items[clean(k, 40)] = q; n += q; }
  });
  if (!n) return {error: 'לא נבחרו לחמים'};
  return o;
}

function state_() {
  var ss = ss_();
  var set = {};
  ss.getSheetByName(SH.settings).getDataRange().getDisplayValues().slice(1).forEach(function (r) {
    if (r[0]) set[r[0].trim()] = String(r[1]).trim();
  });
  var bakeDate = set['תאריך אפייה'];
  var now = new Date();
  var opens = parse_(set['פתיחה']);
  var closes = parse_(set['סגירה']);
  var mode = set['מצב'] || 'אוטומטי';
  var open = mode === 'פתוח' ? true : mode === 'סגור' ? false :
    (!!opens && now >= opens && (!closes || now < closes));

  // sold so far for this bake date, per bread column
  var osh = ss.getSheetByName(SH.orders);
  var data = osh.getDataRange().getDisplayValues();
  var header = data[0] || [];
  var sold = {};
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][1]).trim() !== bakeDate) continue;
    for (var c = FIXED.length; c < header.length; c++) {
      var q = Number(data[i][c]) || 0;
      if (q) sold[header[c]] = (sold[header[c]] || 0) + q;
    }
  }
  var breads = [];
  ss.getSheetByName(SH.menu).getDataRange().getDisplayValues().slice(1).forEach(function (r) {
    if (!r[0] || String(r[7]).trim() === 'לא') return;
    var qty = Number(r[5]) || 0;
    breads.push({
      name: r[0].trim(), spec: r[1], full: r[2] || r[0], desc: r[3],
      price: Number(String(r[4]).replace(/[^\d.]/g, '')) || 0,
      left: Math.max(0, qty - (sold[r[0].trim()] || 0)),
      img: String(r[6] || '').trim()
    });
  });
  var soldOut = breads.length > 0 && breads.every(function (b) { return b.left <= 0; });
  return {
    open: open && !soldOut, soldOut: open && soldOut, mode: mode,
    bakeDate: bakeDate, bakeLabel: label_(bakeDate),
    opensAt: opens ? opens.getTime() : null, opensLabel: opens ? whenLabel_(opens) : '',
    closesAt: closes ? closes.getTime() : null,
    breads: breads,
    bit: set['מספר ביט'] || '', paybox: set['קישור פייבוקס'] || '',
    whatsapp: set['וואטסאפ'] || '', notice: set['הודעה בדף'] || ''
  };
}

function publicState_(st) {
  st = st || state_();
  return {ok: true, open: st.open, soldOut: st.soldOut, bakeDate: st.bakeDate, bakeLabel: st.bakeLabel,
    opensAt: st.opensAt, opensLabel: st.opensLabel, closesAt: st.closesAt, breads: st.breads,
    bit: st.bit, paybox: st.paybox, whatsapp: st.whatsapp, notice: st.notice, now: Date.now()};
}

function ensureColumns_(sh, names) {
  var lastCol = Math.max(sh.getLastColumn(), FIXED.length);
  var header = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  names.forEach(function (n) {
    if (header.indexOf(n) < 0) {
      header.push(n);
      sh.getRange(1, header.length).setValue(n);
    }
  });
  return header;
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

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/** להרצה ידנית מתוך העורך: בודק שהכול מחובר ומראה מה הדף יקבל. */
function test() {
  Logger.log(JSON.stringify(publicState_(), null, 2));
}
