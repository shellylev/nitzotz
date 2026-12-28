// סנכרון דו-כיווני של המשימות עם גיליון גוגל, דרך סקריפט שרץ בתוך הגיליון (sheet-sync.gs).
// הקישור והקוד הסודי נשמרים רק במכשיר, בנפרד מהנתונים – כדי שלא ייכנסו לקבצי הגיבוי.
//
// לכל שורה מקושרת שומרים שני צילומים מהסנכרון האחרון: מה היה בגיליון (s) ומה היה בניצוץ (a).
// כך יודעים מי השתנה מאז. אם אותו שדה השתנה בשני הצדדים – העדכון המאוחר קובע.
import * as S from './store.js';
import { PET } from './config.js';

const STORE = 'nitzotz.sync';
const TIMEOUT_MS = 40000;
const PUSH_DELAY_MS = 2500;
const SURE = 0.62; // דמיון שמספיק כדי להציע התאמה בחיבור הראשון (עם אישור)
const MAYBE = 0.35; // דמיון חלש: רק שואלים, וברירת המחדל היא "לא"
const AUTO = 0.8; // דמיון שמספיק לקישור אוטומטי, בלי לשאול
const MASS = 10; // כמה משימות צריכות להיעלם יחד כדי לשאול לפני שמסמנים אותן כבוצעו

function loadCfg() {
  try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; }
}
let cfg = loadCfg();
const saveCfg = () => localStorage.setItem(STORE, JSON.stringify(cfg));

export const hasConfig = () => !!(cfg.url && cfg.code);
export const isReady = () => hasConfig() && !!cfg.ready;
export const lastSync = () => cfg.last || null;
export const URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;

export function configure(url, code) {
  // חיבור מחדש לאותו גיליון (למשל אחרי קוד חדש) לא מאבד את הקישורים
  const same = cfg.keep && cfg.keep.url === url ? cfg.keep : {};
  cfg = { ...same, url, code };
  saveCfg();
}
export function disconnect() {
  const { code, ...keep } = cfg;
  cfg = cfg.ready ? { keep } : {};
  saveCfg();
}

// ---------- תקשורת ----------
function fail(reason) { const e = new Error(reason); e.reason = reason; return e; }

async function call(action, body = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let text;
  try {
    // text/plain: בלי בקשת preflight, שסקריפטים של גוגל לא תומכים בה
    const res = await fetch(cfg.url, {
      method: 'POST', credentials: 'omit', signal: ctrl.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ code: cfg.code, action, ...body }),
    });
    text = await res.text();
  } catch (e) { throw fail(ctrl.signal.aborted ? 'timeout' : 'network'); } finally { clearTimeout(timer); }
  let out;
  try { out = JSON.parse(text); } catch (e) { throw fail('deploy'); } // דף של גוגל במקום תשובה: הפריסה לא פתוחה
  if (out.error) throw fail(['code', 'headers'].includes(out.error) ? out.error : 'script');
  return out;
}

export const ERRORS = {
  network: 'אין חיבור לגיליון כרגע. השינויים שמורים ויעלו בסנכרון הבא',
  timeout: 'הגיליון לא ענה בזמן. השינויים שמורים ויעלו בסנכרון הבא',
  deploy: 'הקישור לא עונה. לבדוק שבפריסה נבחר Anyone תחת Who has access',
  code: 'הקוד הסודי לא תואם לקוד שבסקריפט',
  headers: 'לא נמצאה בגיליון לשונית עם כל הכותרות',
  script: 'הסקריפט בגיליון נתקל בשגיאה',
};

// שעה מקומית עם הפרש מ-UTC, באותו פורמט שכבר יש בגיליון
export function isoNow(d = new Date()) {
  const p = (n) => String(Math.trunc(Math.abs(n))).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  return `${S.dateKey(d)}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${off < 0 ? '-' : '+'}${p(off / 60)}:${p(off % 60)}`;
}

// ---------- יחידות: מטלה שמחולקת לחלקים היא שורה אחת בגיליון ----------
const PART = /^(.*) (\(\d+\/\d+\))$/;
const baseTitle = (t) => {
  if (t.kind === 'exam') return t.title.split(' – ')[0];
  const m = PART.exec(t.title);
  return m ? m[1] : t.title;
};
function unitKey(t) {
  if (t.kind === 'exam') return `e:${t.course}|${baseTitle(t)}`;
  return PART.test(t.title) ? `p:${t.course || t.cat || ''}|${t.group || ''}|${baseTitle(t)}` : t.id;
}

function viewOf(members) {
  const t = members[0];
  // לשיעור התאריך הוא רק יעד פנימי של ניצוץ, לא תאריך יעד
  const dates = members.filter((x) => x.kind !== 'catchup').map((x) => x.deadline).filter(Boolean).sort();
  return {
    title: baseTitle(t), date: dates.pop() || '', done: members.every((x) => x.done),
    cat: t.course ? '' : t.cat || '', course: t.course || '',
  };
}

export function unitsOf(tasks) {
  const map = new Map();
  tasks.forEach((t) => { const k = unitKey(t); map.set(k, [...(map.get(k) || []), t]); });
  return [...map].map(([key, members]) => ({ key, ids: members.map((t) => t.id), ...viewOf(members) }));
}

// ---------- התאמה לפי נושא ושם ----------
const norm = (s) => String(s || '').toLowerCase()
  .replace(/[\u0591-\u05c7]/g, '')
  .replace(/^\s*\d+\s*[.)]\s*/, '')
  .replace(/\([^)]*\)/g, (m) => (/הקלטה|\d\/\d|חלקים|ישיבות|משוער/.test(m) ? ' ' : m))
  .replace(/:?\s*עד (מחר|חמישי|שני|שלישי|רביעי|ראשון|שישי)?[,\s]*(שני |חמישי )?\d+\.\d+/g, ' ')
  .replace(/['"׳״]/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function grams(s) {
  const out = new Map();
  s.split(' ').filter(Boolean).forEach((w) => {
    const x = ` ${w} `;
    for (let i = 0; i < x.length - 1; i++) { const g = x.slice(i, i + 2); out.set(g, (out.get(g) || 0) + 1); }
  });
  return out;
}

export function similarity(a, b) {
  const x = norm(a); const y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  // "הרצאה 3" ו"הרצאה 4" כמעט זהות באותיות, אבל אלה משימות שונות
  const nums = (s) => (s.match(/\d+/g) || []).join(',');
  const lesson = /^(הרצאה|תרגול|תרגיל|דוח|הכנה)( |$)/;
  if (lesson.test(x) && lesson.test(y) && (nums(x) !== nums(y) || x.split(' ')[0] !== y.split(' ')[0])) return 0;
  const ga = grams(x); const gb = grams(y);
  let common = 0; let na = 0; let nb = 0;
  ga.forEach((n, g) => { na += n; common += Math.min(n, gb.get(g) || 0); });
  gb.forEach((n) => { nb += n; });
  const small = Math.min(na, nb);
  // הכלה (שם קצר בתוך ניסוח ארוך) נחשבת, אבל לא כשהקצר הוא שתי מילים כלליות
  return 0.5 * ((2 * common) / (na + nb)) + 0.5 * (common / small) * Math.min(1, small / 14);
}

const allCats = () => [...new Set([...S.getSetting('taskCats', []), ...S.getTasks().map((t) => t.cat).filter(Boolean)])];

// הנושא בגיליון ← קורס או קטגוריה בניצוץ (גם כשהשם בגיליון ארוך יותר)
export function placeOf(row) {
  const courses = S.getSemester()?.courses || [];
  const course = courses.find((c) => [row.topic, row.sub].some((x) => x && (x === c.short || x === c.name)));
  if (course) return { course: course.id, cat: '' };
  const cats = allCats();
  const words = norm(row.topic);
  const cat = cats.find((c) => c === row.topic)
    || cats.find((c) => ` ${words} `.includes(` ${norm(c)} `) || words.split(' ').some((w) => w.length > 3 && w.slice(1) === norm(c)));
  return { course: '', cat: cat || row.topic || '' };
}

// שגרה יומית שכבר יש לה קובייה משלה בדף הראשון – לא נכנסת כמשימה
const ignored = (row) => row.topic === PET.name && row.sub === 'שגרה';

function scorePair(row, unit) {
  const base = similarity(row.title, unit.title);
  const p = placeOf(row);
  const same = unit.course ? p.course === unit.course : !p.course && p.cat === unit.cat;
  if (same) return base;
  // "לימוד למבחן" חוזר בכל קורס: בלי אותו קורס זו לא אותה משימה
  if (unit.course && p.course) return 0;
  // שורה בלי קורס מתאימה למשימת קורס רק אם הקורס מוזכר בשם שלה
  const c = unit.course && (S.getSemester()?.courses || []).find((x) => x.id === unit.course);
  if (c && !norm(row.title).includes(norm(c.short || c.name))) return 0;
  return base * 0.92;
}

// לכל שורה המשימה הכי דומה, אחת לאחת. אחר כך שורות שחוזרות על משימה שכבר הותאמה
export function matchRows(rows, units, min) {
  const all = [];
  rows.forEach((row) => units.forEach((unit) => {
    const score = scorePair(row, unit);
    if (score >= min) all.push({ row, unit, score });
  }));
  all.sort((a, b) => b.score - a.score);
  const usedRow = new Set(); const usedUnit = new Set(); const pairs = [];
  const take = (p) => { pairs.push(p); usedRow.add(p.row.id); usedUnit.add(p.unit.key); };
  all.forEach((p) => { if (!usedRow.has(p.row.id) && !usedUnit.has(p.unit.key)) take(p); });
  all.forEach((p) => { if (!usedRow.has(p.row.id) && p.score >= Math.max(min, SURE)) take({ ...p, dup: true }); });
  return pairs;
}

// ---------- מצב הקישורים ----------
const snapRow = (r) => ({ topic: r.topic, title: r.title, date: r.date, urgent: r.urgent, done: r.done });
const pickView = (v) => ({ title: v.title, date: v.date, done: v.done, cat: v.cat });
const FIELDS = ['title', 'date', 'done', 'cat'];

function linkView(link, byId) {
  const members = link.tasks.map((id) => byId.get(id)).filter(Boolean);
  if (!members.length) return { ...link.a, done: true, gone: true }; // נמחקה בניצוץ = בוצע בגיליון
  return { ...pickView(viewOf(members)), members };
}
const byIdMap = () => new Map(S.getTasks().map((t) => [t.id, t]));
const changedFields = (v, a) => FIELDS.filter((f) => v[f] !== a[f]);

// מתי כל משימה השתנתה בניצוץ – נרשם ברגע השינוי, גם בלי רשת
let applying = false;
let onLocal = null;
S.onChange(() => {
  if (applying || !isReady()) return;
  const byId = byIdMap();
  let dirty = false;
  Object.entries(cfg.links).forEach(([id, link]) => {
    const v = linkView(link, byId);
    const diff = changedFields(v, link.a);
    const fp = diff.length ? JSON.stringify(diff.map((f) => v[f])) : '';
    const old = cfg.marks[id];
    if (!fp) { if (old) { delete cfg.marks[id]; dirty = true; } return; }
    if (!old || old.fp !== fp) { cfg.marks[id] = { at: isoNow(), fp }; dirty = true; }
  });
  if (dirty) saveCfg();
  if ((dirty || unlinkedUnits().length) && onLocal) onLocal();
});

function unlinkedUnits() {
  const linked = new Set(Object.values(cfg.links || {}).flatMap((l) => l.tasks));
  const skip = new Set(cfg.skip || []);
  return unitsOf(S.getTasks().filter((t) => !linked.has(t.id) && !(t.done && skip.has(t.id))));
}

// ---------- החלה של שינויים מהגיליון על ניצוץ ----------
function applyField(f, row, members) {
  const open = members.filter((t) => !t.done);
  if (f === 'done') {
    if (row.done) open.forEach((t) => S.updateTask(t.id, { done: true, doneOn: S.todayKey() }));
    else {
      // נפתחה מחדש: רק מה שסומן אחרון, לא כל ההתקדמות של מטלה ארוכה
      const last = members.map((t) => t.doneOn || '').sort().pop();
      members.filter((t) => t.done && (t.doneOn || '') === last).forEach((t) => S.updateTask(t.id, { done: false, doneOn: null }));
    }
  }
  if (f === 'date') {
    S.editTasks(open.map((t) => {
      const fixed = t.notBefore && t.notBefore === t.deadline;
      const drop = t.notBefore && (!row.date || t.notBefore > row.date);
      return [t.id, { deadline: row.date || null, ...(fixed || drop ? { notBefore: fixed && row.date ? row.date : null } : {}) }];
    }));
  }
  if (f === 'title' && members[0].kind !== 'exam' && new Set(members.map(baseTitle)).size === 1) {
    S.editTasks(members.map((t) => { const m = PART.exec(t.title); return [t.id, { title: m ? `${row.title} ${m[2]}` : row.title }]; }));
  }
  if (f === 'urgent') members.forEach((t) => S.updateTask(t.id, { urgent: row.urgent }));
  if (f === 'cat' && members.every((t) => !t.course)) {
    const p = placeOf(row);
    if (!p.course && p.cat) S.editTasks(members.map((t) => [t.id, { cat: p.cat }]));
  }
}

const minutesIn = (title) => {
  const m = /\((?:\d+ \S+, )?([\d.]+) (ש|דק)/.exec(title);
  return m ? Math.min(600, Math.round(Number(m[1]) * (m[2] === 'ש' ? 60 : 1))) : 0;
};

function importRow(row) {
  const p = placeOf(row);
  const [id] = S.addTasks([{
    title: row.title, deadline: row.date || null, urgent: row.urgent,
    ...(p.course
      ? { course: p.course, own: true, min: minutesIn(row.title) || 60, kind: /דוח|תרגיל|תרגילי|להגיש|הכנה/.test(row.title) ? 'hw' : 'read' }
      : { size: 'm', ...(p.cat ? { cat: p.cat } : {}) }),
  }]);
  return id;
}

function addLink(row, ids) {
  const link = { tasks: ids, s: snapRow(row), a: null };
  link.a = pickView(linkView({ tasks: ids, a: {} }, byIdMap()));
  cfg.links[row.id] = link;
  return link;
}

const opening = (s) => norm(s).split(' ').slice(0, 2).join(' ');

// ---------- החיבור הראשון: מה עומד לקרות, לפני שנוגעים במשהו ----------
export async function preview() {
  const { rows } = await call('read');
  if (cfg.links) return null; // כבר היה מחובר לאותו גיליון: אין מה לאשר מחדש
  const live = rows.filter((r) => r.id && r.title && !ignored(r));
  const units = unitsOf(S.getTasks());
  const pairs = matchRows(live, units, SURE).sort((a, b) => a.row.row - b.row.row);
  // לכל משימה שנשארה בלי התאמה: השורה הפנויה הכי קרובה. שורה אחת יכולה לכלול כמה משימות
  // לכן גם שורה שכבר הותאמה, אבל לא בוודאות, יכולה להופיע
  const rowIds = new Set(pairs.filter((p) => p.score >= AUTO).map((p) => p.row.id));
  const keys = new Set(pairs.map((p) => p.unit.key));
  const freeRows = live.filter((r) => !rowIds.has(r.id) && !r.done);
  const maybe = units.filter((u) => !keys.has(u.key) && !u.done).map((unit) => freeRows
    .map((row) => ({ row, unit, score: scorePair(row, unit) + (opening(row.title) === opening(unit.title) ? 0.2 : 0), id: `${row.id}~${unit.key}` }))
    .sort((a, b) => b.score - a.score)[0]).filter((p) => p && p.score >= MAYBE);
  return { rows, live, units, pairs, maybe, on: [], off: [], sheetDate: [], names: true, noId: rows.filter((r) => !r.id).length };
}

// הרשימות שמוצגות לאישור, אחרי מה שסומן "לא אותה משימה" (off) ובחירות התאריכים
export function proposal(pv) {
  const pairs = [...pv.pairs.filter((p) => !pv.off.includes(p.row.id)), ...pv.maybe.filter((p) => pv.on.includes(p.id))];
  const rowIds = new Set(pairs.map((p) => p.row.id));
  const keys = new Set(pairs.map((p) => p.unit.key));
  return {
    pairs,
    dates: pairs.filter((p) => !p.unit.done && !p.row.done && p.unit.date && p.row.date && p.unit.date !== p.row.date),
    appDates: pairs.filter((p) => !p.unit.done && p.unit.date && !p.row.date),
    sheetDates: pairs.filter((p) => !p.unit.done && !p.unit.date && p.row.date),
    doneToSheet: pairs.filter((p) => p.unit.done && !p.row.done),
    doneToApp: pairs.filter((p) => !p.unit.done && p.row.done),
    adds: pv.units.filter((u) => !u.done && !keys.has(u.key)),
    imports: pv.live.filter((r) => !r.done && !rowIds.has(r.id)),
  };
}

export async function approve(pv) {
  const pr = proposal(pv);
  // בזמן שהמסך היה פתוח המשימות או הגיליון אולי השתנו – הסנכרון עצמו קורא הכול מחדש
  cfg.links = {}; cfg.marks = {};
  const byId = byIdMap();
  cfg.skip = pv.units.filter((u) => u.done).flatMap((u) => u.ids);
  pr.pairs.forEach(({ row, unit }) => {
    const ids = unit.ids.filter((id) => byId.has(id));
    if (!ids.length) return;
    if (cfg.links[row.id]) { // שורה אחת שכוללת כמה משימות
      const l = cfg.links[row.id];
      l.tasks.push(...ids);
      l.a = pickView(linkView(l, byIdMap()));
      return;
    }
    const link = addLink(row, ids);
    if (row.urgent) link.s.urgent = false; // יוחל בניצוץ
    if (row.done && !unit.done) link.s.done = false;
    if (!row.done && unit.done) link.a.done = false; // ייכתב לגיליון
    if (row.date && !unit.date) link.s.date = '';
    if (row.date && unit.date && row.date !== unit.date) {
      if (pv.sheetDate.includes(row.id)) link.s.date = '';
      else link.a.date = row.date;
    }
  });
  cfg.approvedImports = pr.imports.map((r) => r.id);
  cfg.ready = true;
  saveCfg();
  if (pv.names) useSheetTitles();
  return sync();
}

// ---------- ניסוח מהגיליון ----------
// משימות אישיות מקושרות ששמן בניצוץ שונה מהגיליון. משימות של קורס, ושורה שכוללת כמה משימות, שומרות על השם
export function titleChanges() {
  const byId = byIdMap();
  const best = new Map();
  Object.entries(cfg.links || {}).forEach(([id, link]) => {
    const v = linkView(link, byId);
    if (v.gone || !link.s.title || v.members.some((t) => t.course || t.done)) return;
    if (new Set(v.members.map(baseTitle)).size > 1) return;
    // כמה שורות לאותה משימה: עדיפות לשורה שבנושא של המשימה עצמה
    const own = placeOf({ topic: link.s.topic, sub: '' }).cat === v.cat;
    const key = v.members[0].id;
    if (!best.has(key) || (own && !best.get(key).own)) best.set(key, { id, own, members: v.members, from: v.title, to: link.s.title });
  });
  return [...best.values()].filter((x) => x.from !== x.to);
}
export function useSheetTitles() {
  const list = titleChanges();
  if (!list.length) return 0;
  applying = true;
  try { list.forEach((x) => applyField('title', { title: x.to }, x.members)); } finally { applying = false; }
  // השם הגיע מהגיליון, אז אין מה לכתוב בחזרה – גם לא לשורות אחרות של אותה משימה
  const changed = new Map(list.flatMap((x) => x.members.map((t) => [t.id, x.to])));
  Object.values(cfg.links).forEach((l) => { const t = l.tasks.find((id) => changed.has(id)); if (t) l.a.title = changed.get(t); });
  saveCfg();
  return list.length;
}

// ---------- סנכרון ----------
let running = null;
let again = false;
export const isRunning = () => !!running;
export function sync(opts = {}) {
  if (running) { again = true; return running; }
  running = doSync(opts).finally(() => { running = null; });
  return running.then((r) => { if (again) { again = false; return sync(); } return r; });
}

async function doSync({ confirmGone } = {}) {
  const first = !!cfg.approvedImports; // נשאר גם אם הסנכרון הראשון נקטע באמצע
  const { rows } = await call('read');
  const byRow = new Map(rows.filter((r) => r.id).map((r) => [r.id, r]));
  const res = { toApp: 0, toSheet: 0, added: 0, imported: 0, skipped: 0 };

  // 1. מהגיליון לניצוץ
  applying = true;
  try {
    Object.entries(cfg.links).forEach(([id, link]) => {
      const row = byRow.get(id);
      if (!row) return;
      const v = linkView(link, byIdMap());
      if (v.gone) {
        // נמחקה בניצוץ, ואחר כך נפתחה מחדש בגיליון: חוזרת כמשימה
        if (link.s.done && !row.done && link.a.done) { delete cfg.links[id]; return; }
        link.s = snapRow(row);
        return;
      }
      const mine = changedFields(v, link.a);
      const mark = cfg.marks[id];
      const sheetLater = !mark || Date.parse(row.updated) > Date.parse(mark.at);
      const now = snapRow(row);
      let touched = false;
      ['topic', 'title', 'date', 'urgent', 'done'].forEach((k) => {
        if (now[k] === link.s[k]) return;
        const f = k === 'topic' ? 'cat' : k;
        if (mine.includes(f) && !sheetLater) return; // ניצוץ עודכן מאוחר יותר: ייכתב בשלב 2
        applyField(f, row, v.members.map((t) => S.getTasks().find((x) => x.id === t.id)));
        touched = true;
        if (FIELDS.includes(f)) link.a[f] = linkView(link, byIdMap())[f];
      });
      link.s = now;
      if (touched) res.toApp += 1;
    });

    // 2. שורות שעוד לא מקושרות: קישור למשימה דומה מאוד, או משימה חדשה
    const free = rows.filter((r) => r.id && r.title && !r.done && !cfg.links[r.id] && !ignored(r));
    const asked = new Set(first ? cfg.approvedImports : []); // מה שאושר כמשימה נפרדת לא מקושר שוב לבד
    matchRows(free.filter((r) => !asked.has(r.id)), first ? [] : unlinkedUnits().filter((u) => !u.done), AUTO)
      .forEach(({ row, unit }) => {
        const link = addLink(row, unit.ids);
        if (row.urgent) { applyField('urgent', row, unit.ids.map((x) => S.getTasks().find((t) => t.id === x))); }
        if (row.date && !unit.date) {
          applyField('date', row, unit.ids.map((x) => S.getTasks().find((t) => t.id === x)));
          link.a.date = row.date;
        }
      });
    free.filter((r) => !cfg.links[r.id] && (!first || asked.has(r.id))).forEach((row) => {
      addLink(row, [importRow(row)]);
      res.imported += 1;
    });
    delete cfg.approvedImports;
  } finally { applying = false; }
  saveCfg();

  // 3. מניצוץ לגיליון
  const byId = byIdMap();
  const updates = [];
  const sent = {};
  Object.entries(cfg.links).forEach(([id, link]) => {
    const row = byRow.get(id);
    if (!row) return;
    const v = linkView(link, byId);
    const diff = changedFields(v, link.a);
    if (!diff.length) { delete cfg.marks[id]; return; }
    const set = {};
    diff.forEach((f) => {
      if (f === 'cat') { if (placeOf(row).cat !== v.cat) { set.topic = topicFor(v, rows).topic; set.sub = ''; } }
      else if (row[f] !== v[f]) set[f] = v[f];
    });
    sent[id] = { v: pickView(v), gone: v.gone };
    if (!Object.keys(set).length) { link.a = sent[id].v; delete cfg.marks[id]; return; }
    updates.push({ id, set, updated: cfg.marks[id]?.at || isoNow(), ifUpdated: row.updated });
  });

  const gone = updates.filter((u) => sent[u.id].gone);
  if (gone.length >= MASS && !confirmGone) {
    saveCfg();
    return { ...res, askGone: gone.length };
  }

  // משימות חדשות. חלק שנוסף למטלה שכבר מקושרת מצטרף לשורה שלה
  const keyToRow = new Map();
  Object.entries(cfg.links).forEach(([id, l]) => {
    const t = l.tasks.map((x) => byId.get(x)).find(Boolean);
    if (t && unitKey(t) !== t.id) keyToRow.set(unitKey(t), id);
  });
  const adds = [];
  unlinkedUnits().forEach((u) => {
    const id = keyToRow.get(u.key);
    if (id) { cfg.links[id].tasks.push(...u.ids); return; }
    adds.push({ u, body: { key: u.key, ...topicFor(u, rows), title: u.title, date: u.date, done: u.done, updated: isoNow() } });
  });

  if (updates.length || adds.length) {
    const out = await call('write', { updates, adds: adds.map((a) => a.body) });
    const setOf = new Map(updates.map((u) => [u.id, u]));
    out.done.forEach((id) => {
      const link = cfg.links[id];
      Object.assign(link.s, setOf.get(id).set);
      delete link.s.sub;
      link.a = sent[id].v;
      // אם המשימה השתנתה שוב בזמן הכתיבה – הסימון נשאר, ותיכתב בסנכרון הבא
      if (!changedFields(linkView(link, byIdMap()), link.a).length) delete cfg.marks[id];
    });
    adds.forEach(({ u, body }) => {
      const id = out.added[u.key];
      if (!id) return;
      cfg.links[id] = { tasks: u.ids, s: { topic: body.topic, title: body.title, date: body.date, urgent: false, done: body.done }, a: pickView(u) };
      res.added += 1;
    });
    res.toSheet = out.done.length;
    res.skipped = out.skipped.length;
  }
  cfg.last = isoNow();
  saveCfg();
  return res;
}

// הרבה משימות נעלמו יחד (הסרת סמסטר, שחזור גיבוי) והתשובה היא "לא לסמן": מחזירים אותן לניצוץ
export function restoreGone() {
  const byId = byIdMap();
  Object.entries(cfg.links).forEach(([id, link]) => { if (linkView(link, byId).gone) delete cfg.links[id]; });
  saveCfg();
  return sync();
}

// קורס או קטגוריה ← נושא ותת נושא, באותו ניסוח שכבר קיים בגיליון
function topicFor(v, rows) {
  if (v.course) {
    const c = (S.getSemester()?.courses || []).find((x) => x.id === v.course);
    const like = rows.find((r) => r.topic && placeOf(r).course === v.course);
    return like ? { topic: like.topic, sub: like.sub } : { topic: 'לימודים', sub: c ? c.short || c.name : '' };
  }
  if (!v.cat) return { topic: 'כללי', sub: '' };
  const like = rows.find((r) => r.topic === v.cat) || rows.find((r) => r.topic && placeOf(r).cat === v.cat);
  return { topic: like ? like.topic : v.cat, sub: '' };
}

// ---------- סנכרון אוטומטי אחרי שינוי ----------
export function autoSync(run) {
  let timer = null;
  onLocal = () => { clearTimeout(timer); timer = setTimeout(run, PUSH_DELAY_MS); };
}
