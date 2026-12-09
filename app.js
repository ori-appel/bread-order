(function () {
  'use strict';
  var API = (window.BREAD_CONFIG && window.BREAD_CONFIG.api) || '';
  var DEMO = !API;
  var CRUST = 'הלחמים נאפים עד לגוון עמוק.';
  var INTRO = 'כל לחמי המחמצת נאפים בלי שמרים וחומרים משמרים. <span class="lim">כמות הלחמים מוגבלת, מה שאזל יחזור בשבוע הבא.</span>';
  var DEL = [['איסוף ממכמורת', 'מ־8:00 בבוקר'], ['חלוקה במכמורת', '17:00–18:00'], ['חלוקה בגוש ויתקין', '18:00–19:00']];
  var SL = ['לפרוס', 'לא לפרוס'];
  var PAY = ['מזומן', 'ביט', 'פייבוקס', 'טרם החלטתי'];
  var GRAD = [['#a8642e', '#5a2e12'], ['#94552a', '#3d1f0c'], ['#b8642a', '#4f2a10'], ['#e2c48a', '#9a6230'], ['#a5531f', '#3d1f0c']];

  var app = document.getElementById('app');
  var S = null, loadError = false, skew = 0;
  var q = {}, ch = {del: -1, slice: 0, pay: -1};
  var form = {name: '', phone: '', notes: ''};
  // for the customers sheet: phone or computer (a tablet counts as a phone), first visit from this device or a returning one,
  // and where the visitor came from (WhatsApp unless the link says otherwise, e.g. ?src=instagram)
  var DEVICE = /Mobi|Android|iPhone|iPod|iPad|Tablet/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? 'טלפון' : 'מחשב';
  var VISIT = 'ראשון';
  try { if (localStorage.getItem('bread-seen')) VISIT = 'חוזר'; else localStorage.setItem('bread-seen', String(Date.now())); } catch (e) {}
  var SRC = (location.search.match(/[?&]src=([^&#]+)/) || [])[1];
  try { SRC = SRC ? decodeURIComponent(SRC).slice(0, 30) : 'וואטסאפ'; } catch (e) { SRC = 'וואטסאפ'; }
  var newSid = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); };
  var sid = newSid(), sentDraft = '';
  var errs = {}, notesOpen = false, view = 'form', busy = false, last = null, flashMsg = '', flashT = 0, openT = 0;
  var fix = null; // the "sold out just before you sent" popup: {short: [{name, full, had}], startQ}
  try { var saved = JSON.parse(localStorage.getItem('bread-me') || '{}'); form.name = saved.name || ''; form.phone = saved.phone || ''; } catch (e) {}

  var esc = function (t) { return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) { return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]; }); };
  var breads = function () { return (S && S.breads) || []; };
  var qty = function (b) { return q[b.name] || 0; };
  // most of one bread a customer can put in one order: the stock, and the "מקסימום מכל לחם בהזמנה" setting (0 = no limit)
  var maxEach = function () { var m = S && S.maxEach; return m == null ? 3 : m; };
  var cap = function (b) { var m = maxEach(); return m > 0 ? Math.min(b.left, m) : b.left; };
  var atMax = function (b) { var m = maxEach(); return m > 0 && qty(b) >= m && b.left > m; }; // stopped by the limit, not by the stock
  var tot = function () { var n = 0, t = 0; breads().forEach(function (b) { n += qty(b); t += qty(b) * b.price; }); return {n: n, t: t}; };
  var canOrder = function () { return S && S.open && !S.cached && view === 'form'; };

  // ---------- data ----------
  function demoState() {
    var now = Date.now(), dm = (location.search.match(/demo=(\w+)/) || [])[1];
    if (dm && dm !== 'stock') setTimeout(function () { S.open = false; S.soldOut = dm === 'soldout'; if (dm === 'before') { S.opensAt = Date.now() + 864e5; S.opensLabel = 'ביום חמישי ב־20:00'; } render(); }, 0);
    return {ok: true, open: true, soldOut: false, bakeDate: '2026-12-07', bakeLabel: 'יום שני 7.12', opensAt: now - 1, opensLabel: '', now: now,
      bit: '', bitLink: 'https://www.bitpay.co.il/app/me/demo', paybox: '', whatsapp: '', notice: '',
      breads: [
        {name: 'כוסמין', spec: '100% מלא · נאפה בתבנית', full: 'כוסמין 100% מלא', desc: 'טעמים עמוקים ומעט צפוף. נאפה בתבנית.', price: 25, left: 4, img: 'kusmin'},
        {name: 'זרעים', spec: '70% מלא · זרעים בפנים ובחוץ', full: 'זרעים 70% מלא', desc: 'עשיר ומלא בזרעים, מבפנים ומבחוץ.', price: 24, left: 2, img: 'seeds', popular: true},
        {name: 'זיתים', spec: 'זיתי קלמטה ושמן זית', full: 'זיתים ושמן זית', desc: 'לחם קליל עם זיתי קלמטה ושמן זית.', price: 24, left: 6, img: 'olive'},
        {name: 'כפרי', spec: 'אוורירי · 40% מלא · סובין', full: 'כפרי', desc: 'אוורירי ובהיר, בציפוי סובין. 40% קמחים מלאים.', price: 20, left: 0, img: 'kafri'},
        {name: 'חצי חצי', spec: 'צימוקים ואגוזי מלך', full: 'חצי חצי צימוקים ואגוזים', desc: '50% כוסמין מלא, עם צימוקים אוזבקים ואגוזי מלך.', price: 28, left: 3, img: '', special: true}]};
  }
  var CK = 'bread-menu';
  function load(first) {
    if (DEMO) { apply(demoState()); return; }
    var p = first && window.__menuP ? window.__menuP : fetch(API + '?action=menu', {cache: 'no-store'}).then(function (r) { return r.json(); });
    p.then(function (d) {
      if (!d || !d.ok) throw new Error('bad');
      loadError = false; apply(d);
      try { localStorage.setItem(CK, JSON.stringify({t: Date.now(), d: d})); } catch (e) {}
    }).catch(function () { if (!S) loadError = true; render(); });
  }
  // show last week's (or a minute ago's) menu instantly while the fresh one loads
  function fromCache() {
    try {
      var c = JSON.parse(localStorage.getItem(CK) || 'null');
      if (c && c.d && Date.now() - c.t < 7 * 864e5) { S = c.d; S.cached = true; skew = 0; }
    } catch (e) {}
  }
  // returns the breads that had to be taken out of (or lowered in) the cart because they ran out
  function apply(d) {
    S = d; skew = d.now ? d.now - Date.now() : 0;
    var cut = [];
    breads().forEach(function (b) { if (qty(b) > cap(b)) { if (b.left < qty(b)) cut.push(b); q[b.name] = cap(b); } });
    clearTimeout(openT);
    var nowS = Date.now() + skew;
    if (!S.open && S.opensAt && S.opensAt > nowS) {
      // everyone waiting on the page asks at the same moment: spread them over ~2.5 seconds
      var wait = S.opensAt - nowS + 800 + Math.floor(Math.random() * 2500);
      if (wait < 2147483647) openT = setTimeout(load, wait);
    } else if (!S.open && !S.soldOut && S.opensAt && S.opensAt <= nowS && (!S.closesAt || nowS < S.closesAt)) {
      openT = setTimeout(load, 2500); // the sheet says it should be open: ask again shortly
    }
    if (cut.length && view === 'form' && !fix) flash(cut.map(function (b) { return b.left > 0 ? 'מ' + b.name + ' נשארו רק ' + b.left : b.name + ' אזל'; }).join(', ') + '. עדכנתי את הסל.');
    render();
    return cut;
  }
  // live stock: while the page is open and showing, ask every ~15 seconds what is left
  // (the server answers from its short-term memory, so this costs it almost nothing)
  function poll() {
    setTimeout(function () {
      if (!document.hidden && view === 'form' && !busy && !fix && S && S.open && !DEMO) load();
      poll();
    }, 15000 + Math.floor(Math.random() * 3000));
  }

  // ---------- render ----------
  function ctl(b, i) {
    if (!canOrder()) return '';
    if (b.left <= 0 && !qty(b)) return '<span class="so">אזל השבוע</span>';
    if (!qty(b)) return '<button type="button" class="add" data-a="+" data-b="' + i + '" aria-label="הוספת ' + esc(b.full) + '"><span class="pl" aria-hidden="true">+</span><span class="t">הוספה</span></button>';
    return '<div class="stp"><button type="button" data-a="+" data-b="' + i + '" aria-label="עוד ' + esc(b.full) + '"' + (qty(b) < cap(b) ? '' : ' disabled') + '>+</button><output aria-live="polite">' + qty(b) + '</output><button type="button" data-a="-" data-b="' + i + '" aria-label="פחות ' + esc(b.full) + '">−</button></div>' +
      (atMax(b) ? '<span class="mx">עד ' + maxEach() + ' מכל לחם</span>' : '');
  }
  // "kafri" -> img/kafri.jpg + img/kafri-big.jpg (prepared sizes)
  // "rye.jpg" -> img/rye.jpg for both (a photo uploaded as is); a full https link is used as is
  function imgSrc(v, big) {
    v = String(v).trim();
    if (/^https:\/\//i.test(v)) return v;
    if (/\.(jpe?g|png|webp)$/i.test(v)) return 'img/' + v;
    return 'img/' + v + (big ? '-big' : '') + '.jpg';
  }
  function tags(b) {
    var t = (b.special ? '<span class="tag">ספיישל השבוע</span>' : '') + (b.popular ? '<span class="tag pop">פופולרי</span>' : '');
    return t ? '<span class="tags">' + t + '</span>' : '';
  }
  function photo(b, i) {
    var g = GRAD[i % GRAD.length];
    return 'style="--c1:' + g[0] + ';--c2:' + g[1] + '"';
  }
  function head(title) {
    return (DEMO ? '<div class="demo">מצב הדגמה: ההזמנות כאן לא נשמרות</div>' : '') +
      '<header class="top"><div class="brand"><img src="img/logo-head.png" alt="הלחם של השכן" width="125" height="118">' + (title ? '<h1 class="ttl">הזמנת לחמי מחמצת</h1>' : '') + '</div><div class="when"><b>' + (S ? 'אפייה ב' + esc(S.bakeLabel) : '&nbsp;') + '</b></div></header>';
  }
  // when ordering is closed: which popup text (from "הגדרות"; first line is the title)
  function gateMsg() {
    if (!S || S.open || S.cached || loadError) return null;
    var t, before = S.opensAt && S.opensAt > Date.now() + skew;
    if (S.soldOut) t = S.msgSoldOut || 'כל הלחמים של השבוע נחטפו\nתודה 🙏 ההזמנות לשבוע הבא ייפתחו בקרוב.';
    else if (before) t = S.msgBefore || 'ההזמנות נפתחות {פתיחה}\nלאפייה של {אפייה}. הדף ייפתח לבד, אפשר להשאיר אותו פתוח.';
    else t = S.msgClosed || 'ההזמנות לשבוע הזה נסגרו\nתודה לכל מי שהזמין! נתראה בשבוע הבא 🍞';
    t = String(t).replace(/\{פתיחה\}/g, S.opensLabel || '').replace(/\{אפייה\}/g, S.bakeLabel || '');
    var ls = t.split(/\r?\n/);
    return {title: ls[0], body: ls.slice(1).join('\n').trim()};
  }
  function banner() {
    if (loadError) return '<div class="state" role="status"><b>משהו לא נטען</b>בדקו את החיבור ורעננו את הדף.</div>';
    if (!S) return '';
    if (S.open) return S.notice ? '<div class="state">' + esc(S.notice) + '</div>' : '';
    return ''; // closed: the popup says it
  }
  // a popup over the blurred page while ordering is closed
  function gate() {
    var m = gateMsg();
    if (!m) return '';
    return '<div class="gate" role="dialog" aria-modal="true" aria-labelledby="gt"><div class="gcard">' +
      '<img src="img/logo-foot.png" alt="הלחם של השכן" width="88" height="94">' +
      '<h2 id="gt">' + esc(m.title) + '</h2>' + (m.body ? '<p>' + esc(m.body).replace(/\n/g, '<br>') + '</p>' : '') +
      '<p class="gwa">' + whatsapp() + '</p></div></div>';
  }
  function whatsapp() {
    var w = (S && S.whatsapp) || (window.BREAD_CONFIG && window.BREAD_CONFIG.whatsapp) || '';
    if (!w) return 'שאלות? כתבו לי בוואטסאפ';
    var n = String(w).replace(/\D/g, '').replace(/^0/, '972');
    return 'שאלות? <a href="https://wa.me/' + n + '" target="_blank" rel="noopener">כתבו לי בוואטסאפ</a>';
  }
  // Bit / PayBox personal links can't carry an amount, so the amount is shown big with a copy button
  function payLink(L) {
    var url = L.pay === 1 ? S.bitLink : (L.pay === 2 && /^https:\/\//.test(S.paybox || '') ? S.paybox : '');
    if (!url || !/^https:\/\//.test(url)) return '';
    var name = L.pay === 1 ? 'ביט' : 'פייבוקס';
    return '<div class="paylink"><div class="amt"><span>סכום לתשלום</span><b>₪' + L.total + '</b><button type="button" class="cp" data-copy="' + L.total + '">העתקת הסכום</button></div>' +
      '<a class="payb' + (L.pay === 1 ? ' bitb' : '') + '" href="' + esc(url) + '" target="_blank" rel="noopener">לתשלום ב' + name + '</a></div>';
  }
  function doneView() {
    var L = last;
    var lines = L.items.map(function (x) { return '<div><span>' + x.q + ' × ' + esc(x.full) + '</span><span>₪' + x.q * x.price + '</span></div>'; }).join('');
    return (DEMO ? '<div class="demo">מצב הדגמה: ההזמנות כאן לא נשמרות</div>' : '') + '<div class="done"><img class="bman" src="img/breadman.png" alt="" width="62" height="96">' +
      '<h3 tabindex="-1">תודה ' + esc(L.name.split(/\s+/)[0]) + ', ההזמנה נקלטה</h3>' +
      '<p class="sub">' + (L.del === 0 ? 'הלחם שלך יחכה לך ב' + esc(S.bakeLabel) + ' מ־8:00. ' + (L.pay === 1 || L.pay === 2 ? 'הכתובת תישלח בוואטסאפ.' : 'משלמים במזומן? כתבו לי בוואטסאפ ונתאם מראש איפה ומתי.') : 'הלחם שלך יאפה ב' + esc(S.bakeLabel) + ' ומגיע באותו ערב.') + '</p>' +
      '<div class="rcpt"><div class="lines">' + lines + '</div><div class="tot"><span>סה״כ</span><span>₪' + L.total + '</span></div>' +
      '<dl class="kv"><dt>' + (L.del === 0 ? 'איסוף' : 'חלוקה') + '</dt><dd>' + esc(DEL[L.del][0] + ' · ' + DEL[L.del][1]) + '</dd><dt>פרוסה</dt><dd>' + SL[L.slice] + '</dd><dt>טלפון</dt><dd><bdi dir="ltr">' + esc(L.phone) + '</bdi></dd>' + (L.notes ? '<dt>הערה</dt><dd>' + esc(L.notes) + '</dd>' : '') + '</dl>' +
      '</div>' + payLink(L) +
      '<p class="sub" style="font-size:14px"><span style="color:var(--leaf);font-weight:700">✓</span> צריך לשנות משהו? ' + whatsapp().replace('שאלות? ', '') + '.</p>' +
      (S.open ? '<button type="button" class="back" data-again="1">להזמנה נוספת</button>' : '') +
      '<img class="dlogo" src="img/logo-foot.png" alt="הלחם של השכן" width="88" height="94"></div>';
  }
  function render() {
    if (view === 'done') { app.innerHTML = doneView(); return; }
    var T = tot(), list = breads();
    var items;
    if (!S) {
      items = [0, 1, 2, 3, 4].map(function () { return '<article class="p skel"><div class="ph"></div><div class="tx"><h4>לחם</h4><p class="sp">טוען…</p></div><div class="act"></div></article>'; }).join('');
    } else {
      items = list.map(function (b, i) {
        var out = b.left <= 0 && !qty(b);
        return '<article class="p' + (out ? ' out' : '') + (qty(b) ? ' sel' : '') + (b.special ? ' spc' : '') + '">' +
          '<button type="button" class="ph" data-z="' + i + '" aria-label="תמונה גדולה: ' + esc(b.full) + '" ' + photo(b, i) + '>' + (b.img ? '<img src="' + esc(imgSrc(b.img, false)) + '" alt="" loading="lazy" width="480" height="600">' : '') + '<span class="zi" aria-hidden="true">⤢</span></button>' +
          '<div class="tx">' + tags(b) + '<h4>' + esc(b.name) + '</h4><p class="sp">' + esc(b.spec) + '</p><div class="pr"><b>₪' + b.price + '</b></div></div>' +
          '<div class="act">' + ctl(b, i) + '</div></article>';
      }).join('');
    }
    var formHTML = canOrder() ? '<section class="formw"><h3 class="stitle">הפרטים שלך</h3><div class="form">' +
      '<div class="g2">' +
      '<label class="f"><span class="lb">שם <i class="req">*</i></span><input data-f="name" name="name" autocomplete="name" enterkeyhint="next" value="' + esc(form.name) + '"' + (errs.name ? ' class="bad" aria-invalid="true"' : '') + '>' + (errs.name ? '<p class="emsg">שדה חובה</p>' : '') + '</label>' +
      '<label class="f"><span class="lb">טלפון <i class="req">*</i></span><input data-f="phone" name="tel" type="tel" inputmode="tel" autocomplete="tel" dir="ltr" style="text-align:right" value="' + esc(form.phone) + '"' + (errs.phone ? ' class="bad" aria-invalid="true"' : '') + '>' + (errs.phone ? '<p class="emsg">' + (errs.phone === 2 ? 'המספר נראה קצר מדי' : 'שדה חובה') + '</p>' : '') + '</label>' +
      '</div>' +
      '<fieldset class="f"><legend class="lb">איסוף או חלוקה <i class="req">*</i></legend><div class="choice del' + (errs.del ? ' bad' : '') + '">' + DEL.map(function (d, i) { return '<button type="button" class="ch" data-k="del" data-i="' + i + '" aria-pressed="' + (ch.del === i) + '"><i class="dot" aria-hidden="true"></i><span class="dl"><span>' + d[0] + '</span><small>' + d[1] + '</small></span></button>'; }).join('') + '</div>' + (errs.del ? '<p class="emsg">שדה חובה</p>' : '') + '</fieldset>' +
      '<fieldset class="f"><legend class="lb">לפרוס את הלחם?</legend><div class="seg2">' + SL.map(function (s, i) { return '<button type="button" data-k="slice" data-i="' + i + '" aria-pressed="' + (ch.slice === i) + '">' + s + '</button>'; }).join('') + '</div></fieldset>' +
      '<fieldset class="f"><legend class="lb">איך תשלמו? <i class="req">*</i></legend><div class="pay' + (errs.pay ? ' bad' : '') + '">' + PAY.map(function (s, i) { return '<button type="button" class="ch" data-k="pay" data-i="' + i + '" aria-pressed="' + (ch.pay === i) + '">' + s + '</button>'; }).join('') + '</div>' + (errs.pay ? '<p class="emsg">שדה חובה</p>' : '') + '</fieldset>' +
      (notesOpen ? '<label class="f"><span class="lb">הערה או רעיון לספיישל חדש</span><textarea data-f="notes" maxlength="300">' + esc(form.notes) + '</textarea></label>' : '<button type="button" class="lnk" data-notes="1">+ הוספת הערה/רעיון לספיישל חדש</button>') +
      '<label class="hp" aria-hidden="true">אתר<input data-f="website" tabindex="-1" autocomplete="off"></label>' +
      '</div></section>' : '';
    var sum = breads().filter(qty).map(function (b) { return qty(b) + ' ' + esc(b.name); }).join(' · ');
    var bar = canOrder() && T.n ? '<div class="bar2"><div class="cnt"><b>₪' + T.t + '</b><span>' + (T.n === 1 ? 'לחם אחד' : T.n + ' לחמים') + '</span></div><span class="sumtxt">' + sum + '</span>' +
      '<button type="button" class="cta" data-go="1"' + (busy ? ' aria-busy="true" disabled' : '') + '><i class="bag" aria-hidden="true"></i>' + (busy ? 'שולח…' : 'להזמין') + '</button></div>' : '';
    patch(app, head(true) + '<p class="intro"><span>' + INTRO + '</span><span class="crust">' + CRUST + '</span></p>' + banner() +
      '<main class="main"><section class="prods"><h3 class="stitle">הלחמים השבוע</h3><div class="list">' + items + '</div></section>' + formHTML + '</main>' +
      '<footer class="foot">' + whatsapp() + '<img class="flogo" src="img/logo-foot.png" alt="הלחם של השכן" width="88" height="94" loading="lazy"></footer>' + bar +
      (flashMsg && !fix ? '<div class="flash" role="alert">' + esc(flashMsg) + '</div>' : '') + fixHTML() + gate());
    document.documentElement.classList.toggle('gated', !!gate());
    document.documentElement.classList.toggle('fixing', !!fix);
  }
  // a bread ran out between choosing it and pressing "להזמין": fix the order right here, without scrolling back up
  function fixHTML() {
    if (!fix || view !== 'form' || !S) return '';
    var T = tot(), list = breads();
    var gone = fix.short.filter(function (x) { return x.left <= 0; });
    var title = gone.length === fix.short.length ? 'אזל המלאי של ' + fix.short.map(function (x) { return x.full; }).join(' ו') : 'נשארו פחות לחמים ממה שבחרת';
    var mine = fix.short.map(function (x) { return '<div><s>' + x.had + ' ' + esc(x.full) + '</s> · ' + (x.left > 0 ? 'נשארו רק ' + x.left : 'אזל') + '</div>'; }).join('') +
      list.filter(qty).map(function (b) { return '<div class="ok">✓ ' + qty(b) + ' ' + esc(b.full) + '</div>'; }).join('');
    var alts = list.map(function (b, i) {
      if (b.left <= 0) return '';
      return '<div class="alt">' + (b.img ? '<img src="' + esc(imgSrc(b.img, false)) + '" alt="" width="52" height="52">' : '<span class="noimg" ' + photo(b, i) + '></span>') +
        '<div class="tx"><b>' + esc(b.full) + '</b><span>₪' + b.price + ' · <em>נשארו ' + b.left + '</em></span></div>' + ctl(b, i).replace(/data-a=/g, 'data-fa=') + '</div>';
    }).join('');
    var same = JSON.stringify(q) === fix.startQ;
    var go = !T.n ? 'בחרו לחם כדי לשלוח' : (same ? 'לשלוח בלי מה שאזל' : 'שליחת ההזמנה') + ' · ₪' + T.t;
    return '<div class="fix" data-fixbg="1"><div class="fc" role="dialog" aria-modal="true" aria-labelledby="fxt"><span class="grab" aria-hidden="true"></span>' +
      '<div class="emo" aria-hidden="true">😳</div><h4 id="fxt">' + esc(title) + '</h4>' +
      '<div class="mine">' + mine + '</div>' +
      (alts ? '<p class="lbl">רוצה להחליף במשהו שעוד נשאר?</p><div class="alts">' + alts + '</div>' : '') +
      '<button type="button" class="cta" data-fixgo="1"' + (T.n && !busy ? '' : ' disabled') + (busy ? ' aria-busy="true"' : '') + '>' + (busy ? 'שולח…' : go) + '</button>' +
      '<button type="button" class="fback" data-fixx="1">חזרה לדף</button></div></div>';
  }
  function openFix(res, had) {
    fix = {short: (res.short || []).map(function (n) {
      var b = breads().filter(function (x) { return x.name === n; })[0] || {name: n, full: n, left: 0};
      return {name: n, full: b.full || n, had: had[n] || 0, left: b.left || 0};
    })};
    fix.startQ = JSON.stringify(q);
    clearFlash(); render();
    var f = app.querySelector('.fc .cta'); if (f) f.focus({preventScroll: true});
  }
  function closeFix() { fix = null; render(); }

  // update the page in place: only what changed is touched, so photos don't reload
  // and the order bar doesn't slide in again on every tap
  function patch(el, html) {
    var t = document.createElement('div');
    t.innerHTML = html;
    morph(el, t, true);
  }
  function morph(a, b, root) {
    var i;
    if (!root) {
      for (i = a.attributes.length - 1; i >= 0; i--) { var n = a.attributes[i].name; if (!b.hasAttribute(n)) a.removeAttribute(n); }
      for (i = 0; i < b.attributes.length; i++) { var at = b.attributes[i]; if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value); }
      if (a.tagName === 'INPUT' && a.value !== (b.getAttribute('value') || '')) a.value = b.getAttribute('value') || '';
    }
    var ac = a.childNodes, bc = b.childNodes;
    for (i = 0; i < bc.length; i++) {
      var x = ac[i], y = bc[i];
      if (!x) { a.appendChild(y.cloneNode(true)); continue; }
      if (x.nodeType !== y.nodeType || x.nodeName !== y.nodeName) { a.replaceChild(y.cloneNode(true), x); continue; }
      if (x.nodeType === 3) { if (x.data !== y.data) x.data = y.data; continue; }
      if (x.nodeType === 1) morph(x, y);
    }
    while (ac.length > bc.length) a.removeChild(a.lastChild);
  }
  function flash(m, sticky) { flashMsg = m; clearTimeout(flashT); if (!sticky) flashT = setTimeout(clearFlash, 6000); }
  function clearFlash() { clearTimeout(flashT); flashMsg = ''; var f = app.querySelector('.flash'); if (f) f.remove(); }

  // ---------- events ----------
  app.addEventListener('input', function (e) {
    var k = e.target.dataset.f;
    if (!k) return;
    form[k] = e.target.value;
    if (errs[k] && e.target.value.trim()) { errs[k] = false; e.target.classList.remove('bad'); e.target.removeAttribute('aria-invalid'); var m = e.target.parentNode.querySelector('.emsg'); if (m) m.remove(); }
  });
  function bump(i, a) {
    var b = breads()[i];
    if (!b) return;
    if (a === '+' && qty(b) < cap(b)) q[b.name] = qty(b) + 1;
    if (a === '-' && qty(b) > 0) q[b.name] = qty(b) - 1;
  }
  app.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.copy) {
      var done = function () { b.textContent = 'הועתק ✓'; };
      try { navigator.clipboard.writeText(b.dataset.copy).then(done, done); } catch (err) { done(); }
      return;
    }
    if (b.dataset.go) return submit();
    if (b.dataset.fixgo) return submit();
    if (b.dataset.fixx) return closeFix();
    if (b.dataset.fa) { bump(+b.dataset.b, b.dataset.fa); render(); var fb = app.querySelector('.fc [data-b="' + b.dataset.b + '"][data-fa="' + b.dataset.fa + '"]:not(:disabled)'); if (fb) fb.focus({preventScroll: true}); return; }
    if (b.dataset.again) { q = {}; view = 'form'; render(); window.scrollTo(0, 0); return; }
    if (b.dataset.notes) { notesOpen = true; render(); app.querySelector('textarea').focus(); return; }
    if (b.dataset.z !== undefined) { if (!b.closest('.out')) openZoom(+b.dataset.z); return; }
    if (b.dataset.a) {
      var i = +b.dataset.b; bump(i, b.dataset.a); render();
      var row = app.querySelectorAll('.p')[i];
      var nb = row && (row.querySelector('[data-a="' + b.dataset.a + '"]:not(:disabled)') || row.querySelector('.act button:not(:disabled)'));
      if (nb) nb.focus({preventScroll: true});
      return;
    }
    if (b.dataset.k) {
      ch[b.dataset.k] = +b.dataset.i; errs[b.dataset.k] = false; render();
      var nb2 = app.querySelector('[data-k="' + b.dataset.k + '"][data-i="' + b.dataset.i + '"]'); if (nb2) nb2.focus({preventScroll: true});
    }
  });

  function submit() {
    if (busy) return;
    var digits = form.phone.replace(/\D/g, '');
    errs = {name: !form.name.trim(), phone: !digits ? 1 : (digits.length < 9 ? 2 : 0), del: ch.del < 0, pay: ch.pay < 0};
    if (errs.name || errs.phone || errs.del || errs.pay) {
      render();
      var f = app.querySelector('input.bad') || app.querySelector('.choice.bad .ch') || app.querySelector('.pay.bad .ch');
      if (f) { f.scrollIntoView({block: 'center', behavior: 'smooth'}); f.focus({preventScroll: true}); }
      return;
    }
    var items = {}, snap = [];
    breads().forEach(function (b) { if (qty(b)) { items[b.name] = qty(b); snap.push({q: qty(b), full: b.full, price: b.price}); } });
    var order = {sid: sid, device: DEVICE, visit: VISIT, src: SRC, name: form.name.trim(), phone: form.phone.trim(), delivery: DEL[ch.del][0], slice: SL[ch.slice], pay: PAY[ch.pay], notes: notesOpen ? form.notes.trim() : '', items: items,
      website: (app.querySelector('[data-f="website"]') || {}).value || ''};
    var done = function (total) {
      last = {name: order.name, phone: order.phone, del: ch.del, slice: ch.slice, pay: ch.pay, notes: order.notes, items: snap, total: total};
      try { localStorage.setItem('bread-me', JSON.stringify({name: order.name, phone: order.phone})); } catch (e) {}
      busy = false; view = 'done'; q = {}; sentDraft = ''; sid = newSid(); render(); window.scrollTo(0, 0);
      var h = app.querySelector('.done h3'); if (h) h.focus({preventScroll: true});
    };
    var had = {}; Object.keys(items).forEach(function (k) { had[k] = items[k]; });
    var wasFix = !!fix;
    busy = true; render();
    // a long wait means a queue of orders: tell the customer to stay
    var queueT = setTimeout(function () { if (busy) { flash('יש עכשיו הרבה הזמנות. ההזמנה שלך בתור, לא לסגור את הדף 🙏', true); render(); } }, 6000);
    var finish = function () { clearTimeout(queueT); busy = false; if (flashMsg.indexOf('בתור') >= 0) clearFlash(); };
    if (DEMO) {
      setTimeout(function () {
        finish();
        // ?demo=stock shows the "ran out just before you sent" popup: the first bread in the cart "runs out"
        if (/demo=stock/.test(location.search) && !wasFix) { var n = Object.keys(items)[0]; S.breads.forEach(function (b) { if (b.name === n) b.left = 0; }); apply(JSON.parse(JSON.stringify(S))); return openFix({short: [n]}, had); }
        fix = null; done(tot().t);
      }, 500);
      return;
    }
    // the same order (same id) may be sent twice if the first answer got lost: the server writes it only once
    var send = function (tries) {
      return fetch(API, {method: 'POST', body: JSON.stringify(order)}).then(function (r) { return r.json(); }).catch(function (err) {
        if (tries > 0) return new Promise(function (ok) { setTimeout(ok, 1500); }).then(function () { return send(tries - 1); });
        throw err;
      });
    };
    send(1).then(function (res) {
      if (res.state) { S = res.state; }
      finish();
      if (res.ok) { fix = null; return done(res.total); }
      if (res.error === 'stock') { if (res.state) apply(res.state); return openFix(res, had); }
      fix = null;
      if (res.error === 'max') { if (res.state) apply(res.state); flash('אפשר להזמין עד ' + (res.max || maxEach()) + ' מכל לחם בהזמנה. עדכנתי את הכמויות, בדקו ולחצו שוב.'); render(); return; }
      if (res.error === 'closed') { flash('ההזמנות נסגרו לפני שההזמנה נשלחה.'); render(); return; }
      if (res.error === 'invalid') { flash(res.message || 'משהו חסר בהזמנה.'); render(); return; }
      flash('יש עומס רגעי. נסו ללחוץ שוב בעוד כמה שניות.'); render();
    }).catch(function () {
      finish(); fix = null; flash('ההזמנה לא נשלחה, כנראה בגלל החיבור. נסו שוב.'); render();
    });
  }

  // ---------- zoom ----------
  var zel = null, zi = -1;
  function zoomHTML(i) {
    var b = breads()[i], g = GRAD[i % GRAD.length];
    return '<div class="zc" role="dialog" aria-modal="true" aria-label="' + esc(b.full) + '"><span class="grab" aria-hidden="true"></span><div class="pic" style="--c1:' + g[0] + ';--c2:' + g[1] + '">' +
      (b.img ? '<img src="' + esc(imgSrc(b.img, true)) + '" alt="' + esc(b.full) + '">' : '<span class="zsoon">תמונה בקרוב</span>') +
      '<button type="button" class="x" data-zx="1" aria-label="סגירה">✕</button></div>' +
      '<div class="zb">' + tags(b) + '<h4>' + esc(b.full) + '</h4><p>' + esc(b.desc) + '</p><div class="zrow"><div class="tx"><div class="pr" style="margin:0"><b>₪' + b.price + '</b></div></div>' + ctl(b, i) + '</div></div></div>';
  }
  function openZoom(i) {
    zi = i;
    if (!zel) {
      zel = document.createElement('div'); zel.className = 'zoom'; zel.tabIndex = -1; document.body.appendChild(zel);
      zel.addEventListener('click', function (e) {
        if (e.target === zel || e.target.closest('[data-zx]')) return closeZoom();
        var b = e.target.closest('button[data-a]'); if (!b) return;
        bump(zi, b.dataset.a); render(); patch(zel, zoomHTML(zi));
        var nb = zel.querySelector('[data-a="' + b.dataset.a + '"]:not(:disabled)') || zel.querySelector('.zrow button:not(:disabled)') || zel.querySelector('.x');
        // keep keyboard users in place; after a tap/click, refocusing would draw a focus ring around the new button
        if (e.detail === 0) nb.focus(); else zel.focus({preventScroll: true});
      });
      zel.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeZoom(); });
      // phone: drag the sheet down to close it, like a native bottom sheet
      var sy = 0, dy = 0, t0 = 0, drag = false;
      var sheet = function () { return zel.querySelector('.zc'); };
      zel.addEventListener('touchstart', function (e) {
        var zc = sheet();
        if (!zc || window.innerWidth >= 760 || zc.scrollTop > 0 || e.touches.length > 1) return;
        sy = e.touches[0].clientY; dy = 0; t0 = Date.now(); drag = true; zc.style.transition = 'none';
      }, {passive: true});
      zel.addEventListener('touchmove', function (e) {
        if (!drag) return;
        var zc = sheet();
        dy = e.touches[0].clientY - sy;
        if (dy <= 0 || zc.scrollTop > 0) { dy = 0; zc.style.transform = ''; return; }
        e.preventDefault();
        zc.style.transform = 'translateY(' + dy + 'px)';
        zel.style.background = 'rgba(27,20,16,' + (0.55 * Math.max(0, 1 - dy / 500)).toFixed(3) + ')';
      }, {passive: false});
      var endDrag = function () {
        if (!drag) return;
        drag = false;
        var zc = sheet(), v = dy / Math.max(1, Date.now() - t0);
        zc.style.transition = 'transform .22s ease';
        if (dy > 110 || (v > 0.6 && dy > 60)) {
          zc.style.transform = 'translateY(105%)';
          setTimeout(closeZoom, 200);
        } else { zc.style.transform = ''; zel.style.background = ''; }
      };
      zel.addEventListener('touchend', endDrag);
      zel.addEventListener('touchcancel', endDrag);
    }
    zel.innerHTML = zoomHTML(i); zel.style.display = ''; zel.style.background = ''; document.body.style.overflow = 'hidden'; zel.querySelector('.x').focus();
  }
  function closeZoom() {
    zel.style.display = 'none'; document.body.style.overflow = '';
    var t = app.querySelectorAll('.ph')[zi]; zi = -1; if (t) t.focus({preventScroll: true});
  }

  // a cart that was started and not sent is reported once, when the page is hidden or closed
  function sendDraft() {
    if (DEMO || view !== 'form' || busy || !tot().n) return;
    var items = {};
    breads().forEach(function (b) { if (qty(b)) items[b.name] = qty(b); });
    var d = {type: 'draft', sid: sid, device: DEVICE, name: form.name.trim(), phone: form.phone.trim(), items: items};
    var key = JSON.stringify(d);
    if (key === sentDraft) return;
    sentDraft = key;
    var body = JSON.stringify(d);
    if (!(navigator.sendBeacon && navigator.sendBeacon(API, new Blob([body], {type: 'text/plain'})))) {
      try { fetch(API, {method: 'POST', body: body, keepalive: true}); } catch (e) {}
    }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) sendDraft();
    else if (view === 'form' && !busy) load();
  });
  window.addEventListener('pagehide', sendDraft);
  fromCache(); render(); load(true); poll();
})();
