/**
 * @OnlyCurrentDoc
 * ניצוץ ↔ גיליון. רץ בתוך הגיליון בלבד, ואין לו גישה לקבצים אחרים.
 * פעם אחת: להריץ את setup, להעתיק את הקוד הסודי מהיומן, ואז Deploy ← Web app.
 * הסקריפט אף פעם לא משנה את הכותרות ואת העמודה "מזהה בצ'ק ליסט", ולא מוחק שורות.
 */
var HEADERS = {
  id: 'id', topic: 'נושא', sub: 'תת נושא', title: 'משימה', date: 'תאריך יעד', urgent: 'דחוף',
  done: 'בוצע', updated: 'עודכן לאחרונה', by: 'עודכן ע"י',
};
var WRITABLE = ['topic', 'sub', 'title', 'date', 'done'];

function setup() {
  var props = PropertiesService.getScriptProperties();
  var code = props.getProperty('code');
  if (!code) {
    code = Utilities.getUuid().replace(/-/g, '');
    props.setProperty('code', code);
  }
  openTable();
  Logger.log('הקוד הסודי (לא לשלוח לאף אחד): ' + code);
}

// אם הקוד נחשף: להריץ, ואז לחבר את ניצוץ מחדש עם הקוד החדש
function newCode() {
  PropertiesService.getScriptProperties().deleteProperty('code');
  setup();
}

function doGet() { return ContentService.createTextOutput('ok'); }

function doPost(e) {
  var out;
  try {
    var req = JSON.parse(e.postData.contents);
    var code = PropertiesService.getScriptProperties().getProperty('code');
    if (!code || req.code !== code) out = { error: 'code' };
    else if (req.action === 'read') out = { rows: readRows(openTable()) };
    else if (req.action === 'write') out = write(req);
    else out = { error: 'action' };
  } catch (err) {
    out = { error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// הלשונית מזוהה לפי הכותרות, כך ששינוי השם שלה או סדר העמודות לא שובר כלום
function openTable() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    var width = sheets[i].getLastColumn();
    if (!width) continue;
    var head = sheets[i].getRange(1, 1, 1, width).getValues()[0].map(function (x) { return String(x).trim(); });
    var col = {};
    var ok = Object.keys(HEADERS).every(function (k) { col[k] = head.indexOf(HEADERS[k]); return col[k] >= 0; });
    if (ok) return { sheet: sheets[i], col: col, width: width, zone: ss.getSpreadsheetTimeZone() };
  }
  throw new Error('headers');
}

function isDate(v) { return Object.prototype.toString.call(v) === '[object Date]'; }
function isYes(v) { return v === true || /^(true|כן)$/i.test(String(v).trim()); }

function readRows(t) {
  var last = t.sheet.getLastRow();
  if (last < 2) return [];
  return t.sheet.getRange(2, 1, last - 1, t.width).getValues().map(function (r, i) {
    var get = function (k) { return r[t.col[k]]; };
    return {
      row: i + 2,
      id: String(get('id')).trim(),
      topic: String(get('topic')).trim(),
      sub: String(get('sub')).trim(),
      title: String(get('title')).trim(),
      date: isDate(get('date')) ? Utilities.formatDate(get('date'), t.zone, 'yyyy-MM-dd') : String(get('date')).trim(),
      urgent: isYes(get('urgent')),
      done: isYes(get('done')),
      updated: isDate(get('updated')) ? get('updated').toISOString() : String(get('updated')).trim(),
    };
  }).filter(function (r) { return r.title || r.id; });
}

function put(t, row, key, value) {
  var cell = t.sheet.getRange(row, t.col[key] + 1);
  if (key === 'done') { cell.setValue(value === true); return; }
  var text = String(value == null ? '' : value);
  if (key === 'date' || key === 'updated' || key === 'id') cell.setNumberFormat('@');
  cell.setValue(/^[=+]/.test(text) ? "'" + text : text); // טקסט, לא נוסחה
}

function write(req) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var t = openTable();
    var rows = readRows(t);
    var byId = {};
    var max = 0;
    rows.forEach(function (r) {
      byId[r.id] = r;
      var m = /^T(\d+)$/.exec(r.id);
      if (m) max = Math.max(max, Number(m[1]));
    });
    var done = [];
    var skipped = [];
    (req.updates || []).forEach(function (u) {
      var r = byId[u.id];
      // השורה השתנתה מאז שניצוץ קרא אותה: לא דורסים, הסנכרון הבא ישווה זמנים
      if (!r || r.updated !== u.ifUpdated) { skipped.push(u.id); return; }
      WRITABLE.forEach(function (k) { if (k in u.set) put(t, r.row, k, u.set[k]); });
      put(t, r.row, 'updated', u.updated);
      put(t, r.row, 'by', 'ניצוץ');
      done.push(u.id);
    });
    // הבקשה הגיעה פעמיים (התשובה הראשונה אבדה): מחזירים את אותו id ולא מוסיפים שורה כפולה
    var props = PropertiesService.getDocumentProperties();
    var known = props.getProperties();
    var fresh = {};
    var added = {};
    var next = t.sheet.getLastRow() + 1;
    (req.adds || []).forEach(function (a) {
      var name = 'k_' + a.key;
      if (known[name] && byId[known[name]]) { added[a.key] = known[name]; return; }
      max += 1;
      var id = 'T' + ('000' + max).slice(-Math.max(3, String(max).length));
      if (next > t.sheet.getMaxRows()) t.sheet.insertRowsAfter(t.sheet.getMaxRows(), 50);
      put(t, next, 'id', id);
      WRITABLE.forEach(function (k) { put(t, next, k, a[k]); });
      put(t, next, 'updated', a.updated);
      put(t, next, 'by', 'ניצוץ');
      next += 1;
      added[a.key] = id;
      fresh[name] = id;
    });
    if (Object.keys(fresh).length) props.setProperties(fresh);
    SpreadsheetApp.flush();
    return { done: done, skipped: skipped, added: added };
  } finally {
    lock.releaseLock();
  }
}
