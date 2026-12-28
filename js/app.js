import { APP_NAME, APP_VERSION, SADHANA, SADHANA_WEEKLY_GOAL, VITAMIN_SLOTS, WEEKLY, WATER, LIGHT, WELCOME_BACK_AFTER_DAYS, TASK_SIZES } from './config.js';
import * as S from './store.js';
import * as G from './gemini.js';
import * as P from './planner.js';
import * as Y from './sync.js';

const ALL_VIT = VITAMIN_SLOTS.flatMap((s) => s.items);
// תוסף של "יום כן, יום לא": אם נלקח אתמול – היום יום מנוחה ממנו (❄️), והוא לא נספר
const isFrozen = (key, it) => !!it.everyOtherDay && !!S.getDay(S.addDays(key, -1))?.vitamins?.[it.id];
const slotNeeded = (key, slot) => slot.items.filter((it) => !isFrozen(key, it));
const vitNeeded = (key) => ALL_VIT.filter((it) => !isFrozen(key, it));
// משימות שבועיות: באיזה יום המשימה חוזרת, אם היא במנוחה ביום key (אחרת null)
const petBack = (key, id) => {
  const rest = WEEKLY.groups.find((g) => g.items.some((it) => it.id === id))?.restDays || 0;
  for (let i = 1; i <= rest; i++) {
    const k = S.addDays(key, -i);
    if (S.getDay(k)?.pet?.[id]) return S.addDays(k, rest + 1);
  }
  return null;
};
// רשימת הסאדהנה: מה שנערך בהגדרות, ואם לא נערך – ברירת המחדל
const sad = () => S.getSetting('sadhanaList', null) || SADHANA;
const setSad = (list) => S.setSetting('sadhanaList', list);
const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const DAY_SHORT = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];

const ui = {
  view: 'today',
  key: S.todayKey(),
  weekKey: S.weekStart(S.todayKey()),
  settings: false,
  waterMore: false,
  welcome: null, // רשימת הימים שלא הוזנו, כשמוצג מסך "ברוכה השבה"
  drafts: { meal: '', task: '', min: '', bulk: '', bulkCat: '' }, // טקסט שהוקלד ועוד לא נשלח – נשמר גם כשהמסך מתרענן
  mealLoading: false,
  mealError: null,
  mealDraft: null, // הערכה שחזרה מ-Gemini ומחכה לאישור
  taskDeadline: null,
  taskSize: 'm',
  taskCourse: null, // קורס למשימה חדשה (null = משימה רגילה)
  taskKind: 'hw',
  taskMin: 60,
  edit: null, // משימה פתוחה לעריכה: { id, title, deadline, size, min, all }
  taskMode: 'days', // ימים / שבועות
  course: null, // סינון לפי קורס
  dayLimit: 14, // כמה ימים קדימה מוצגים בתצוגת ימים
};
let recentList = [];

const BACKUP_OPTIONS = [
  { days: 0, label: 'כבוי' },
  { days: 1, label: 'כל יום' },
  { days: 3, label: 'כל 3 ימים' },
  { days: 7, label: 'כל שבוע' },
  { days: 14, label: 'כל שבועיים' },
];

function daysBetween(a, b) {
  return Math.round((S.fromKey(b) - S.fromKey(a)) / 86400000);
}

function backupDue() {
  const every = S.getSetting('backupEveryDays', 7);
  if (!every) return false;
  if (!S.hasData()) return false;
  const last = S.getSetting('lastBackup', null) || S.getSetting('firstUse', null);
  if (!last) { S.setSetting('firstUse', S.todayKey()); return false; }
  const snooze = S.getSetting('backupSnooze', null);
  if (snooze && snooze >= S.todayKey()) return false;
  return daysBetween(last, S.todayKey()) >= every;
}

async function doBackup() {
  const name = `nitzotz-backup-${S.todayKey()}.json`;
  const blob = new Blob([S.exportData()], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      // באייפון: נפתח תפריט השיתוף → "שמירה בקבצים" (אפשר לבחור iCloud Drive)
      await navigator.share({ files: [file], title: 'גיבוי ניצוץ' });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
    S.setSetting('lastBackup', S.todayKey());
    render();
    toast('הגיבוי נשמר 💾✨');
  } catch (e) {
    // ביטול תפריט השיתוף – לא עושים כלום
  }
}

const root = document.getElementById('app');

// ---------- helpers ----------
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fmtDate = (key) => { const d = S.fromKey(key); return `${d.getDate()}.${d.getMonth() + 1}`; };
const emptyDay = () => ({ sadhana: {}, vitamins: {}, waterMl: 0 });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r1 = (n) => Math.round(n * 10) / 10;
const dayLabel = (key) => {
  const today = S.todayKey();
  if (key === today) return 'היום';
  if (key === S.addDays(today, 1)) return 'מחר';
  return `יום ${DAY_SHORT[S.fromKey(key).getDay()]} ${fmtDate(key)}`;
};

// ---------- אוכל ----------
const MACROS = [
  { id: 'protein', name: 'חלבון' },
  { id: 'carbs', name: 'פחמימות' },
  { id: 'fat', name: 'שומן' },
  { id: 'fiber', name: 'סיבים' },
];

function mealTotals(meals) {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 };
  (meals || []).forEach((m) => { Object.keys(t).forEach((k) => { t[k] += m[k] || 0; }); });
  Object.keys(t).forEach((k) => { t[k] = k === 'kcal' ? Math.round(t[k]) : Math.round(t[k]); });
  return t;
}

function scaledMeal(draft) {
  const f = draft.factor;
  const items = draft.items.map((it) => ({
    ...it, kcal: Math.round(it.kcal * f), protein: r1(it.protein * f),
    carbs: r1(it.carbs * f), fat: r1(it.fat * f), fiber: r1(it.fiber * f),
  }));
  const tot = mealTotals(items);
  return { text: draft.text, items, ...tot };
}

function renderFood(key, d) {
  const goals = S.getSetting('foodGoals', {}) || {};
  const tot = mealTotals(d.meals);
  let html = `<section class="card" id="food">
    <h2>🍽️ אוכל <span class="count">${tot.kcal}${goals.kcal ? ` / ${goals.kcal}` : ''} קק״ל</span></h2>`;

  if (goals.kcal) {
    const left = goals.kcal - tot.kcal;
    html += `<div class="bar"><i style="width:${clamp(tot.kcal / goals.kcal, 0, 1) * 100}%;background:var(--peach)"></i></div>
      <p class="muted" style="text-align:center;margin:8px 0 4px">${left >= 0 ? `נשארו עוד ${left} קק״ל` : `${-left} קק״ל מעל היעד – וזה בסדר, מחר יום חדש`}</p>`;
  }
  html += `<div class="macros">${MACROS.map((m) => `
      <div><b>${tot[m.id]}${goals[m.id] ? `<small>/${goals[m.id]}</small>` : ''}</b><small>${m.name} (ג׳)</small></div>`).join('')}
    </div>`;

  if (d.meals && d.meals.length) {
    html += `<div class="meals">${d.meals.map((m) => `
      <div class="meal"><span>${esc(m.text)}</span><b>${m.kcal}</b>
        <button class="x" data-action="meal-del" data-arg="${m.id}" aria-label="מחיקה">×</button></div>`).join('')}
    </div>`;
  }

  const draft = ui.mealDraft && ui.mealDraft.key === key ? ui.mealDraft : null;
  if (draft) {
    const m = scaledMeal(draft);
    html += `<div class="meal-preview">
      <div class="muted">"${esc(m.text)}"</div>
      <ul class="items">${m.items.map((it) => `
        <li><span>${esc(it.name)} <small class="muted">${esc(it.portion)}</small></span><b>${it.kcal}</b></li>`).join('')}
      </ul>
      <div class="total">בערך <b>${m.kcal} קק״ל</b> · חלבון ${m.protein} · סיבים ${m.fiber}</div>
      <div class="chips" style="justify-content:center">
        ${[[0.75, 'אכלתי פחות'], [1, 'בדיוק'], [1.25, 'אכלתי יותר']].map(([f, l]) =>
          `<button class="chip ${draft.factor === f ? 'on' : ''}" data-action="meal-factor" data-arg="${f}">${l}</button>`).join('')}
      </div>
      <div class="row"><button class="btn-main" data-action="meal-save">הוספה ✓</button>
        <button class="btn-soft" data-action="meal-cancel">ביטול</button></div>
    </div>`;
  } else if (!G.hasKey()) {
    html += `<p class="muted">כותבים מה אכלת במילים שלך, ו-Gemini מעריך את הקלוריות. צריך לחבר אותו פעם אחת.</p>
      <div class="row"><button class="btn-soft" data-action="open-settings">✨ לחיבור Gemini</button></div>`;
  } else {
    html += `<form class="meal-form" data-form="meal">
        <textarea id="meal-text" rows="2" placeholder="מה אכלת? למשל: קערת אורז עם עדשים וכף טחינה">${esc(ui.drafts.meal)}</textarea>
        <button class="btn-main" type="submit" ${ui.mealLoading ? 'disabled' : ''}>${ui.mealLoading ? 'מעריכה… ✨' : 'הערכה ✨'}</button>
        ${ui.mealLoading ? '<button class="link-today" type="button" data-action="meal-stop">ביטול</button>' : ''}
      </form>`;
    if (ui.mealError) {
      html += `<p class="muted">${ui.mealError}. אפשר לנסות שוב, או לרשום קלוריות ידנית:
</p>
        <form class="water-custom" data-form="meal-manual">
          <input type="number" inputmode="numeric" min="1" max="5000" id="meal-kcal" placeholder="קלוריות" />
          <button class="btn-soft" type="submit">הוספה</button>
        </form>`;
    }
  }

  const todaysTexts = new Set((d.meals || []).map((m) => m.text.trim()));
  recentList = S.recentMeals(8).filter((m) => !todaysTexts.has(m.text.trim())).slice(0, 6);
  if (!draft && recentList.length) {
    html += `<p class="muted" style="margin:12px 0 4px">🔁 שוב, בלחיצה:</p>
      <div class="chips">${recentList.map((m, i) =>
        `<button class="chip" data-action="meal-again" data-arg="${i}">${esc(m.text.length > 28 ? m.text.slice(0, 27) + '…' : m.text)}</button>`).join('')}</div>`;
  }
  return html + '</section>';
}

// ---------- משימות ----------
const courses = () => S.getSemester()?.courses || [];
const courseOf = (id) => courses().find((c) => c.id === id) || null;
// קטגוריות למשימות שאינן לימודים (למשל "קורות חיים"). בסינון ובטופס הן מזוהות כ-"cat:שם"
const cats = () => [...new Set([...S.getSetting('taskCats', []), ...S.getTasks().map((t) => t.cat).filter(Boolean)])];
const catOf = (sel) => (sel && sel.startsWith('cat:') && cats().includes(sel.slice(4)) ? sel.slice(4) : null);
// לכל קטגוריה צבע משלה
const catStyle = (n) => {
  const hue = Math.round(70 + cats().indexOf(n) * 137.5) % 360;
  return `style="--c:hsl(${hue} 58% 66%);--c-soft:hsl(${hue} 58% 50% / .28)"`;
};
const fmtMin = (m) => (m < 60 ? `${m} דק׳` : `${r1(m / 60)} ש׳`);
const KIND_ICON = { catchup: '🎧', hw: '✍️', lab: '🧪', exam: '📚', read: '📖' };
const NEW_KINDS = [['hw', '✍️ הגשה'], ['read', '📖 קריאה / השלמה'], ['exam', '📚 לימוד למבחן']];
const MIN_CHIPS = [[30, 'חצי שעה'], [60, 'שעה'], [120, 'שעתיים'], [240, '4 שעות']];
const EDIT_MIN_CHIPS = [[30, 'חצי שעה'], [60, 'שעה'], [90, 'שעה וחצי'], [120, 'שעתיים']];

// מטלה ארוכה מתפצלת לחלקים שווים בערך, עד שעה וחצי כל אחד
function splitMinutes(total) {
  const n = Math.ceil(total / 90);
  const base = Math.ceil(total / n / 15) * 15;
  const parts = [];
  for (let left = total; left > 0; left -= base) parts.push(Math.min(base, left));
  return parts;
}

// חלקים של אותה מטלה: "תרגיל 4 (1/3)". מחזיר { base, part }
function partOf(t) {
  const m = /^(.*) (\(\d+\/\d+\))$/.exec(t.title);
  return m ? { base: m[1], part: m[2] } : { base: t.title, part: '' };
}
function siblings(t) {
  const { base, part } = partOf(t);
  if (!part) return [t];
  return S.getTasks().filter((x) => !x.done && x.course === t.course && x.group === t.group
    && partOf(x).part && partOf(x).base === base);
}

const minChips = (list, val, draft, action, inputId) => `<div class="chips">${list.map(([m, l]) =>
  `<button type="button" class="chip ${!draft && val === m ? 'on' : ''}" data-action="${action}" data-arg="${m}">${l}</button>`).join('')}
  <input type="number" inputmode="numeric" min="5" max="1200" id="${inputId}" class="chip min-chip" placeholder="דקות" value="${esc(draft)}" aria-label="משך אחר, בדקות" /></div>`;

// הוספת רשימה: שורה לכל משימה, "שם | דקות | תאריך | הערה". מה שכבר קיים ופתוח לא נוסף פעמיים.
// שורת כותרת "## נושא" מכניסה את מה שמתחתיה לקטגוריה (או לקורס) בשם הזה. מה שמסומן [x] לא נכנס
function addBulk(text) {
  const cat = catOf(ui.taskCourse);
  const course = !cat && ui.taskCourse && courseOf(ui.taskCourse) ? ui.taskCourse : null;
  let into = { cat, course };
  let headed = false;
  const rows = [];
  const drop = []; // "[-] שם" – להוריד משימה פתוחה שהוחלפה בגרסה חדשה של הרשימה
  text.split('\n').forEach((line) => {
    const head = /^\s*(#+)\s+(.+)$/.exec(line);
    if (head) {
      if (head[1].length < 2) return;
      headed = true;
      const name = head[2].trim().slice(0, 40);
      const c = courses().find((x) => x.short === name || x.name === name);
      into = c ? { cat: null, course: c.id } : { cat: name, course: null };
      return;
    }
    if (/^[\s*•–-]*\[[xX]\]/.test(line)) return;
    const [first, ...rest] = line.replace(/\*\*/g, '').replace(/^[\s*•–-]*(?:\[ ?\]\s*)?(?:\d+\s*[.)]+\s*)?/, '').split('|').map((x) => x.trim());
    if (!first) return;
    if (first.startsWith('[-]')) { drop.push({ ...into, title: first.slice(3).trim() }); return; }
    const minText = rest.find((x) => /^\d+$/.test(x));
    // "2026-12-31" – עד התאריך; "@2026-12-31" – בדיוק ביום הזה
    const dateText = rest.find((x) => /^@?\d{4}-\d\d-\d\d$/.test(x));
    const deadline = dateText ? dateText.replace('@', '') : null;
    rows.push({ ...into, title: first.slice(0, 120), min: minText ? validMin(minText) : null, deadline, notBefore: dateText?.startsWith('@') ? deadline : null, hw: rest.includes('הגשה'),
      note: rest.filter((x) => x && x !== minText && x !== dateText && x !== 'הגשה').join(' ').slice(0, 300) });
  });
  if (!rows.length) return null;
  drop.forEach((r) => S.getTasks().filter((t) => !t.done && partOf(t).base === r.title
    && (t.course || null) === r.course).forEach((t) => S.removeTask(t.id)));

  const src = headed ? { src: 'list' } : {};
  const seen = new Set();
  let count = 0;
  const fresh = [];
  rows.forEach((r) => {
    const key = `${r.course || ''}|${r.title}`;
    if (seen.has(key)) return;
    seen.add(key);
    // רשימה לפי נושאים אפשר לייבא שוב ושוב: מה שכבר נמצא באפליקציה, גם אם בוצע, לא מוכפל
    const same = S.getTasks().filter((t) => (partOf(t).base === r.title || t.title === r.title) && (t.course || null) === r.course
      && (headed || (!t.done && (t.cat || null) === r.cat)));
    if (same.length) {
      if (headed) same.forEach((t) => S.updateTask(t.id, src));
      // הרשימה קבעה דדליין למשימה פתוחה שעוד אין לה: מתעדכן. דדליין קיים לא משתנה
      const undated = headed && r.deadline ? same.filter((t) => !t.done && !t.deadline) : [];
      if (undated.length) {
        S.editTasks(undated.map((t) => [t.id, { deadline: r.deadline, ...(r.notBefore ? { notBefore: r.notBefore } : {}) }]));
        count += 1;
        return;
      }
      const loose = same.filter((t) => r.cat && !t.cat && !t.done);
      if (loose.length) { toCat(loose, r.cat); count += 1; }
      return;
    }
    // אם נוספה קודם בלי קטגוריה – עוברת אליה ולא מוכפלת
    const adopt = r.cat ? movable().filter((t) => t.title === r.title) : [];
    if (adopt.length) { toCat(adopt, r.cat); count += 1; return; }
    count += 1;
    const base = { title: r.title, deadline: r.deadline, ...(r.notBefore ? { notBefore: r.notBefore } : {}), ...(r.note ? { note: r.note } : {}), ...src };
    if (r.course) {
      const parts = splitMinutes(r.min || 60);
      const group = `g${Date.now().toString(36)}${count}`;
      parts.forEach((min, i) => fresh.push({ ...base, course: r.course, kind: r.hw ? 'hw' : 'read', own: true, min,
        ...(parts.length > 1 ? { group, title: `${r.title} (${i + 1}/${parts.length})` } : {}) }));
    } else fresh.push({ ...base, ...(r.min ? { min: r.min } : { size: 'm' }), ...(r.cat ? { cat: r.cat } : {}) });
  });
  if (headed) {
    const names = rows.map((r) => r.cat).filter(Boolean);
    S.setSetting('taskCats', [...new Set([...S.getSetting('taskCats', []), ...names])]);
    ui.taskCourse = null; ui.course = null;
  }
  if (fresh.length) S.addTasks(fresh);
  return count;
}

// כל המשימות הפתוחות כרשימה לפי נושאים, להדבקה בצ'ק ליסט. ישיבות וחלקים של אותה משימה – שורה אחת
function exportList(onlyNew) {
  const today = S.todayKey();
  const open = S.getTasks().filter((t) => !t.done && !(onlyNew && t.src === 'list'));
  const line = (list) => {
    const t = list[0];
    const mins = list.reduce((a, x) => a + P.sizeMin(x), 0);
    const dl = list.map((x) => x.deadline).filter(Boolean).sort().pop();
    const extra = list.length > 1 ? ` (${list.length} ${t.kind === 'exam' ? 'ישיבות' : 'חלקים'}, ${fmtMin(mins)})` : '';
    const when = dl && (dl >= today || P.isHard(t)) ? `: עד ${fmtDate(dl)}` : '';
    return `- [ ] ${t.kind === 'exam' ? t.title.split(' – ')[0] : partOf(t).base}${extra}${when}${t.note ? ` – ${t.note}` : ''}`;
  };
  const section = (name, list) => {
    const groups = new Map();
    list.forEach((t) => {
      const k = `${t.kind || ''}|${t.kind === 'exam' ? t.title.split(' – ')[0] : partOf(t).base}`;
      groups.set(k, [...(groups.get(k) || []), t]);
    });
    return list.length ? `## ${name}\n\n${[...groups.values()].map(line).join('\n')}\n` : '';
  };
  return [
    ...courses().map((c) => section(c.short || c.name, open.filter((t) => t.course === c.id))),
    ...cats().map((n) => section(n, open.filter((t) => !t.course && t.cat === n))),
    section('בלי קטגוריה', open.filter((t) => !t.course && !t.cat)),
  ].filter(Boolean).join('\n');
}
async function copyList(onlyNew) {
  const text = exportList(onlyNew);
  if (!text) { toast('אין מה להעתיק'); return; }
  try { await navigator.clipboard.writeText(text); toast('הרשימה הועתקה 📋 אפשר להדביק'); } catch {
    if (navigator.share) navigator.share({ text }).catch(() => {}); else toast('ההעתקה לא הצליחה');
  }
}

function renderTaskEdit() {
  const e = ui.edit;
  const t = S.getTasks().find((x) => x.id === e.id);
  if (!t) return '';
  const n = siblings(t).length;
  return `<div class="overlay" data-action="edit-close"><section class="card sheet" data-stop>
    <h2>✏️ עריכת משימה</h2>
    <form class="task-form" data-form="task-edit" novalidate>
      <input id="edit-title" type="text" value="${esc(e.title)}" autocomplete="off" maxlength="120" aria-label="שם המשימה" />
      <p class="muted" style="margin:12px 0 4px">דדליין</p>
      <div class="chips"><input type="date" id="edit-date" class="chip date-chip" value="${e.deadline || ''}" aria-label="דדליין" />
        <button type="button" class="chip ${e.deadline ? '' : 'on'}" data-action="edit-nodate">בלי</button></div>
      <p class="muted" style="margin:12px 0 4px">משך${n > 1 ? ' החלק הזה' : ''}</p>
      ${t.min ? minChips(EDIT_MIN_CHIPS, e.min, e.minDraft, 'edit-min', 'edit-min')
        : `<div class="chips">${TASK_SIZES.map((s) => `<button type="button" class="chip ${e.size === s.id ? 'on' : ''}"
          data-action="edit-size" data-arg="${s.id}">${s.name} <small>${s.hint}</small></button>`).join('')}</div>`}
      ${!t.course && cats().length ? `<p class="muted" style="margin:12px 0 4px">קטגוריה</p>
      <div class="chips">${['', ...cats()].map((n) => `<button type="button" class="chip ${n ? 'course-chip c-cat' : ''} ${(e.cat || '') === n ? 'on' : ''}" ${n ? catStyle(n) : ''}
        data-action="edit-cat" data-arg="${esc(n)}">${n ? esc(n) : 'ללא'}</button>`).join('')}</div>` : ''}
      ${n > 1 ? `<label class="edit-all"><input type="checkbox" id="edit-all" ${e.all ? 'checked' : ''} />
        השם והדדליין – לכל ${n} החלקים שנשארו</label>` : ''}
      <div class="row"><button class="btn-main" type="submit">שמירה</button>
        <button class="btn-soft" type="button" data-action="edit-close">ביטול</button></div>
    </form></section></div>`;
}

// שומר מה שהוקלד בחלון העריכה לפני שהמסך מתרענן
function readEdit() {
  const el = (id) => document.getElementById(id);
  if (!ui.edit || !el('edit-title')) return;
  ui.edit.title = el('edit-title').value;
  ui.edit.deadline = el('edit-date').value || null;
  if (el('edit-min')) ui.edit.minDraft = el('edit-min').value;
  if (el('edit-all')) ui.edit.all = el('edit-all').checked;
}

const validMin = (v) => { const m = Math.round(Number(v)); return m >= 5 && m <= 1200 ? m : null; };

function saveEdit() {
  readEdit();
  const e = ui.edit;
  const t = S.getTasks().find((x) => x.id === e.id);
  if (!t) { ui.edit = null; render(); return; }
  let title = e.title.trim();
  if (!title) { toast('צריך שם למשימה'); return; }
  const min = e.minDraft ? validMin(e.minDraft) : e.min;
  if (t.min && !min) { toast('משך לא תקין'); return; }
  const moved = e.deadline !== (t.deadline || null);
  if (moved) title = title.replace(/ ?\(תאריך משוער\)/, ''); // עכשיו התאריך ידוע
  const targets = e.all ? siblings(t) : [t];
  S.editTasks(targets.map((x) => {
    const { part } = partOf(x);
    const patch = { title: part ? `${title} ${part}` : title };
    if (moved) {
      patch.deadline = e.deadline;
      if (x.notBefore && e.deadline && x.notBefore > e.deadline) patch.notBefore = null;
    }
    if (x.id === t.id) Object.assign(patch, t.min ? { min } : { size: e.size }, t.course ? {} : { cat: e.cat });
    return [x.id, patch];
  }));
  ui.edit = null;
  render();
  toast('נשמר ✨');
}

function taskRow(t, flags, opts = {}) {
  const size = TASK_SIZES.find((s) => s.id === t.size) || TASK_SIZES[1];
  const c = t.course ? courseOf(t.course) : null;
  const meta = [];
  if (opts.day) meta.push(`<b>${dayLabel(opts.day)}</b>`);
  if (c && !opts.noCourse) meta.push(`<span class="course-tag c-${esc(c.color)}">${esc(c.short || c.name)}</span>`);
  if (t.cat && !opts.noCourse) meta.push(`<span class="course-tag c-cat" ${catStyle(t.cat)}>${esc(t.cat)}</span>`);
  meta.push(t.min ? fmtMin(t.min) : size.name);
  // שיעור או קריאה שהיעד שלהם עבר: בלי תאריך ישן ובלי אזעקה, רק הסימון הכתום
  const softPast = t.deadline && t.deadline < S.todayKey() && !P.isHard(t) && !t.done;
  if (t.deadline && !softPast) meta.push(`עד ${dayLabel(t.deadline)}`);
  if (t.urgent && !t.done) meta.push('❗ דחוף');
  const flag = flags && flags[t.id];
  if (flag === 'late') meta.push('⏰ הדדליין עבר');
  if (flag === 'tight') meta.push('🔥 צפוף');
  const held = !t.done && P.heldUntil(t);
  if (held) meta.push('⏸️ בהשהיה');
  const rolled = held ? null : P.rolledFrom(t);
  if (rolled) {
    const from = rolled === S.addDays(S.todayKey(), -1) ? 'אתמול' : dayLabel(rolled);
    meta.push(`<span class="rolled">נדחה מ${from}</span>`);
  } else if (softPast && !held) meta.push('<span class="rolled">נדחה</span>');
  const icon = KIND_ICON[t.kind] ? `${KIND_ICON[t.kind]} ` : '';
  return `<div class="task ${t.done ? 'done' : ''} ${rolled ? 'is-rolled' : ''} ${opts.del ? 'deletable' : ''} ${c ? `has-course c-${esc(c.color)}` : t.cat ? 'has-course c-cat' : ''}" ${!c && t.cat ? catStyle(t.cat) : ''}>
    ${opts.del ? `<button class="task-x" data-action="task-del" data-arg="${t.id}" aria-label="מחיקת המשימה">×</button>` : ''}
    <button class="task-box" data-action="task-toggle" data-arg="${t.id}" aria-label="בוצע">${t.done ? '✓' : ''}</button>
    <div class="task-main" ${t.done ? '' : `role="button" data-action="task-edit" data-arg="${t.id}"`}>${opts.first ? '<b class="first-up">👉 מתחילים כאן</b>' : ''}<span>${icon}${esc(t.title)}</span>${t.note ? `<small class="task-note">${esc(t.note)}</small>` : ''}<small class="muted">${meta.join(' · ')}</small></div>
    ${!t.done && opts.later ? `<button class="btn-soft tiny" data-action="task-tomorrow" data-arg="${t.id}">להעביר למחר</button>` : ''}
    ${!t.done && opts.now ? `<button class="btn-soft tiny" data-action="task-today" data-arg="${t.id}">להעביר להיום</button>` : ''}
  </div>`;
}

// משימות פתוחות שאפשר להעביר לקטגוריה: כל מה שהוסף ידנית ועוד אין לו קטגוריה
const movable = () => S.getTasks().filter((t) => !t.done && !t.cat && (!t.course || (t.own && t.kind === 'read')));
const toCat = (list, cat) => S.editTasks(list.map((t) => [t.id, { cat, course: null, kind: null }]));
function renderCatPick(cat) {
  const list = movable();
  if (!list.length) return '';
  const empty = !S.getTasks().some((t) => t.cat === cat);
  return `<details class="hold-pick" ${ui.catPick || empty ? 'open' : ''}><summary>📥 להעביר לכאן משימות קיימות (${list.length})</summary>
    <p class="muted" style="margin:8px 0 6px">נוגעים במשימה והיא עוברת ל${esc(cat)}.</p>
    <div class="chips">${list.map((t) => `<button class="chip" data-action="cat-move" data-arg="${t.id}">${esc(t.title)}</button>`).join('')}</div>
    ${list.length > 1 ? `<div class="row" style="margin-top:8px"><button class="btn-soft" data-action="cat-move-all">להעביר את כולן</button></div>` : ''}
  </details>`;
}

// השהיית ההשלמות של קורס עד אחרי מבחן בקורס אחר (מוצג כשמסננים לפי הקורס)
// מיקוד: עד מבחן מסוים לומדים רק לקורסים שהמבחן שלהם עד אז. הגשות של שאר הקורסים נשארות
const shortOf = (id) => courseOf(id)?.short || courseOf(id)?.name || '';
function renderFocus() {
  const f = P.focusNow();
  if (f) {
    return `<div class="hold"><span>🎯 מתמקדים ב־${esc(f.courses.map(shortOf).join(', '))} עד ${fmtDate(f.until)}. משאר הקורסים נשארות רק הגשות, והמשימות האישיות ממשיכות כרגיל.</span>
      <button class="btn-soft tiny" data-action="focus-off">לסיים</button></div>`;
  }
  const exams = (S.getSemester()?.events || []).filter((e) => e.kind === 'exam' && e.date >= S.todayKey())
    .sort((a, b) => a.date.localeCompare(b.date));
  if (exams.length < 2) return '';
  return `<details class="hold-pick"><summary>🎯 להתמקד רק במבחנים הקרובים</summary>
    <p class="muted" style="margin:8px 0 6px">עד איזה מבחן? משאר הקורסים יישארו רק הגשות, והשאר יחזור אחרי המבחן. המשימות האישיות ממשיכות כרגיל.</p>
    <div class="chips">${exams.slice(0, -1).map((e, i) => {
      const ids = [...new Set(exams.slice(0, i + 1).map((x) => x.course))];
      return `<button class="chip" data-action="focus-on" data-arg="${e.date}|${ids.map(esc).join(',')}">
        עד ${esc(shortOf(e.course))} ${fmtDate(e.date)} <small>${esc(ids.map(shortOf).join(', '))}</small></button>`;
    }).join('')}</div></details>`;
}

function renderHold(id) {
  const c = courseOf(id);
  const open = S.getTasks().filter((t) => t.course === id && t.kind === 'catchup' && !t.done);
  if (!open.length) return '';
  const until = P.heldUntil(open[0]);
  const f = P.focusNow();
  if (until && f && !f.courses.includes(id)) {
    return `<div class="hold"><span>🎯 מצב מיקוד: ${esc(c.short || c.name)} בהשהיה עד ${dayLabel(until)}, חוץ מהגשות.</span></div>`;
  }
  if (until) {
    return `<div class="hold"><span>⏸️ ההשלמות של ${esc(c.short || c.name)} חוזרות ב${dayLabel(until)}</span>
      <button class="btn-soft tiny" data-action="hold-off" data-arg="${esc(id)}">להחזיר עכשיו</button></div>`;
  }
  const today = S.todayKey();
  const exams = (S.getSemester().events || []).filter((e) => e.kind === 'exam' && e.date > today);
  const own = exams.filter((e) => e.course === id).map((e) => e.date).sort()[0];
  const before = exams.filter((e) => e.course !== id && own && e.date < own).sort((a, b) => a.date.localeCompare(b.date));
  if (!before.length) return '';
  return `<details class="hold-pick"><summary>⏸️ לדחות את ההשלמות של ${esc(c.short || c.name)}</summary>
    <p class="muted" style="margin:8px 0 6px">${open.length} שיעורים יחכו עד אחרי המבחן שתבחרי. הגשות נשארות במקום.</p>
    <div class="chips">${before.map((e) => `<button class="chip" data-action="hold-on" data-arg="${esc(id)}|${S.addDays(e.date, 1)}">
      אחרי ${esc(courseOf(e.course)?.short || '')} <small>${fmtDate(e.date)}</small></button>`).join('')}</div></details>`;
}

function deadlineChips() {
  const today = S.todayKey();
  const dow = S.fromKey(today).getDay();
  const friday = S.addDays(today, (5 - dow + 7) % 7);
  return [
    [null, 'בלי'], [today, 'היום'], [S.addDays(today, 1), 'מחר'],
    [friday, 'עד שישי'], [S.addDays(today, 7), 'עוד שבוע'],
  ];
}

function renderTasks() {
  const today = S.todayKey();
  const { days, load, flags } = P.plan();
  let html = `<div class="datebar"><div></div><div class="title"><b>משימות</b>
      <small>זורקים משימה – והיא מקבלת יום לבד</small></div><div></div></div>${renderSyncBar()}`;

  const newCourse = ui.taskCourse ? courseOf(ui.taskCourse) : null;
  const newCat = catOf(ui.taskCourse);
  html += `<section class="card"><h2>➕ משימה חדשה</h2>
    <form class="task-form" data-form="task" novalidate>
      <input id="task-title" type="text" placeholder="מה צריך לעשות?" value="${esc(ui.drafts.task)}" autocomplete="off" />
      <p class="muted" style="margin:10px 0 4px">${courses().length ? 'קורס או קטגוריה' : 'קטגוריה'}</p>
      <div class="chips scroll"><button type="button" class="chip ${newCourse || newCat ? '' : 'on'}" data-action="new-course" data-arg="">ללא</button>
        ${cats().map((n) => `<button type="button" class="chip course-chip c-cat ${newCat === n ? 'on' : ''}" ${catStyle(n)}
          data-action="new-course" data-arg="cat:${esc(n)}">${esc(n)}</button>`).join('')}
        ${courses().map((c) => `<button type="button" class="chip course-chip c-${esc(c.color)} ${newCourse === c ? 'on' : ''}"
          data-action="new-course" data-arg="${esc(c.id)}">${esc(c.short || c.name)}</button>`).join('')}
        <button type="button" class="chip" data-action="cat-add">+ קטגוריה</button></div>
      ${newCourse ? `<p class="muted" style="margin:10px 0 4px">סוג</p>
      <div class="chips">${NEW_KINDS.map(([k, l]) =>
        `<button type="button" class="chip ${ui.taskKind === k ? 'on' : ''}" data-action="new-kind" data-arg="${k}">${l}</button>`).join('')}</div>` : ''}
      <p class="muted" style="margin:10px 0 4px">דדליין${ui.taskDeadline ? `: <b>${dayLabel(ui.taskDeadline)}</b>` : ''}</p>
      <div class="chips">${deadlineChips().map(([k, l]) =>
        `<button type="button" class="chip ${ui.taskDeadline === k ? 'on' : ''}" data-action="task-deadline" data-arg="${k || ''}">${l}</button>`).join('')}
        <input type="date" id="task-date" class="chip date-chip" min="${today}" value="${ui.taskDeadline || ''}" aria-label="תאריך אחר" />
      </div>
      <p class="muted" style="margin:10px 0 4px">כמה זמן זה ייקח?</p>
      ${newCourse ? `${minChips(MIN_CHIPS, ui.taskMin, ui.drafts.min, 'new-min', 'new-min')}
        <p class="muted" style="margin:6px 0 0;font-size:12px">מעל שעה וחצי – מתפצלת לבד לחלקים</p>`
        : `<div class="chips">${TASK_SIZES.map((s) =>
        `<button type="button" class="chip ${ui.taskSize === s.id ? 'on' : ''}" data-action="task-size" data-arg="${s.id}">${s.name} <small>${s.hint}</small></button>`).join('')}
      </div>`}
      <div class="row" style="margin-top:12px"><button class="btn-main" type="submit">הוספה ✨</button></div>
    </form>
    <details class="hold-pick bulk" ${ui.bulkOpen ? 'open' : ''}><summary>📋 להוסיף רשימה שלמה</summary>
      <p class="muted" style="margin:10px 0 4px">לאן להוסיף?</p>
      <div class="chips"><button type="button" class="chip ${newCourse || newCat || ui.drafts.bulkCat ? '' : 'on'}" data-action="bulk-to" data-arg="">בלי קטגוריה</button>
        ${cats().map((n) => `<button type="button" class="chip course-chip c-cat ${newCat === n && !ui.drafts.bulkCat ? 'on' : ''}" ${catStyle(n)}
          data-action="bulk-to" data-arg="cat:${esc(n)}">${esc(n)}</button>`).join('')}
        ${courses().map((c) => `<button type="button" class="chip course-chip c-${esc(c.color)} ${newCourse === c && !ui.drafts.bulkCat ? 'on' : ''}"
          data-action="bulk-to" data-arg="${esc(c.id)}">${esc(c.short || c.name)}</button>`).join('')}</div>
      <input id="bulk-cat" type="text" maxlength="30" autocomplete="off" placeholder="או שם של קטגוריה חדשה" aria-label="שם של קטגוריה חדשה" value="${esc(ui.drafts.bulkCat)}" />
      <p class="muted" style="margin:12px 0 6px">משימה בכל שורה.
        אפשר להוסיף אחרי | את מספר הדקות והערה.
        ברשימה עם כותרות (## נושא) כל נושא נכנס לקטגוריה שלו.</p>
      <textarea id="bulk-text" rows="4" placeholder="לבחור תמונה | 30 | עם רקע בהיר">${esc(ui.drafts.bulk)}</textarea>
      <div class="row" style="margin-top:8px"><button class="btn-soft" type="button" data-action="bulk-add">הוספת הרשימה</button>
        <label class="btn-soft" style="cursor:pointer">📄 מקובץ<input type="file" id="bulk-file" accept=".md,.txt,text/plain,text/markdown" hidden /></label></div>
    </details>
    <details class="hold-pick"><summary>📤 להעתיק את המשימות החוצה</summary>
      <p class="muted" style="margin:8px 0 6px">כל המשימות הפתוחות, לפי נושאים, להדבקה בצ'ק ליסט.</p>
      <div class="row"><button class="btn-soft" type="button" data-action="copy-list" data-arg="all">העתקת הכול</button>
        ${S.getTasks().some((t) => t.src === 'list') ? `<button class="btn-soft" type="button" data-action="copy-list" data-arg="new">רק מה שלא בצ'ק ליסט</button>` : ''}</div>
    </details></section>`;

  const sem = S.getSemester();
  const selCat = catOf(ui.course);
  const sel = selCat || (ui.course && courseOf(ui.course)) ? ui.course : null;
  const match = (t) => !sel || (selCat ? t.cat === selCat : t.course === sel);
  const doneToday = P.doneOn(today).filter(match);
  const keys = Object.keys(days).filter((k) => days[k].some(match)).sort();

  // סינון לפי קורס + מעבר בין ימים לשבועות
  if (sem || cats().length) {
    const all = S.getTasks();
    const prog = (id, cat) => {
      const list = all.filter((t) => (cat ? t.cat === cat : id ? t.course === id : t.course || t.cat));
      return `${list.filter((t) => t.done).length}/${list.length}`;
    };
    html += `<section class="card course-bar">
      <div class="chips scroll">
        <button class="chip ${!sel ? 'on' : ''}" data-action="task-course" data-arg="">הכול <small>${prog(null)}</small></button>
        ${courses().map((c) => `<button class="chip course-chip c-${esc(c.color)} ${sel === c.id ? 'on' : ''}"
          data-action="task-course" data-arg="${esc(c.id)}">${esc(c.short || c.name)} <small>${prog(c.id)}</small></button>`).join('')}
      </div>
      <div class="chips scroll" style="margin-top:8px">
        ${cats().map((n) => `<button class="chip course-chip c-cat ${selCat === n ? 'on' : ''}" ${catStyle(n)}
          data-action="task-course" data-arg="cat:${esc(n)}">${esc(n)} <small>${prog(null, n)}</small></button>`).join('')}
        <button class="chip" data-action="cat-add">+ קטגוריה</button>
      </div>
      <div class="seg" ${sem ? '' : 'hidden'}>
        <button class="${ui.taskMode !== 'weeks' ? 'on' : ''}" data-action="task-mode" data-arg="days">ימים</button>
        <button class="${ui.taskMode === 'weeks' ? 'on' : ''}" data-action="task-mode" data-arg="weeks">שבועות</button>
      </div>
      ${selCat ? `${renderCatPick(selCat)}<div class="hold"><span></span><button class="link-today" data-action="cat-del" data-arg="${esc(selCat)}">הסרת הקטגוריה</button></div>` : sel ? renderHold(sel) : renderFocus()}
    </section>`;
  }

  if (!keys.length && !doneToday.length) {
    html += `<section class="card"><p class="muted" style="text-align:center;margin:0">אין משימות פתוחות 🌿</p></section>`;
    return html;
  }

  const weekTitle = (k) => {
    const n = P.semesterWeek(k);
    const range = `${fmtDate(k)} עד ${fmtDate(S.addDays(k, 6))}`;
    if (!n) return `שבוע ${range}`;
    return n <= (sem.weeks || 13) ? `שבוע ${n} בסמסטר · ${range}` : `תקופת מבחנים · ${range}`;
  };
  const evLine = (e) => {
    const c = courseOf(e.course);
    return `<div class="event ${e.kind === 'exam' ? 'exam' : ''} ${c ? `c-${esc(c.color)}` : ''}">
      <span>${e.kind === 'exam' ? '📝' : e.kind === 'lab' ? '🧪' : '🎓'} ${esc(e.title)}</span>
      <small class="muted" dir="ltr">${e.start ? `${e.start}${e.end ? `–${e.end}` : ''}` : ''}${e.place ? ` · ${esc(e.place)}` : ''}</small></div>`;
  };
  const evMatch = (e) => !sel || e.course === sel;

  if (ui.taskMode === 'weeks' && sem) {
    // תצוגת שבועות: כל שבוע ביחד, עם המבחנים שבו
    const weeks = {};
    keys.forEach((k) => { (weeks[S.weekStart(k)] = weeks[S.weekStart(k)] || []).push(k); });
    (sem.events || []).filter((e) => e.kind === 'exam' && e.date >= today && evMatch(e))
      .forEach((e) => { weeks[S.weekStart(e.date)] = weeks[S.weekStart(e.date)] || []; });
    html += '<section class="card"><h2>🗓️ לפי שבועות</h2>';
    Object.keys(weeks).sort().forEach((w) => {
      const list = weeks[w].flatMap((k) => days[k].filter(match).map((t) => [k, t]));
      const mins = list.reduce((a, [, t]) => a + P.sizeMin(t), 0);
      const exams = (sem.events || []).filter((e) => e.kind === 'exam' && S.weekStart(e.date) === w && evMatch(e));
      html += `<div class="plan-day ${w === S.weekStart(today) ? 'now' : ''}">
        <div class="plan-head"><b>${weekTitle(w)}</b><small class="muted">${fmtMin(mins)}</small></div>
        ${exams.map((e) => evLine({ ...e, title: `${e.title} – ${dayLabel(e.date)}` })).join('')}
        ${list.map(([k, t]) => taskRow(t, flags, { day: k, del: true, noCourse: !!sel })).join('')}
      </div>`;
    });
    html += `<p class="muted" style="margin:10px 0 0">משימה שלא סומנה עוברת לבד הלאה, עם סימון כתום 🧡</p></section>`;
    return html;
  }

  // תצוגת ימים
  const shown = new Set(keys);
  if (doneToday.length) shown.add(today);
  if (sem) { // גם ימים עם שיעור או מבחן בלבד, בטווח המוצג
    (sem.events || []).filter((e) => e.date >= today && evMatch(e)).forEach((e) => shown.add(e.date));
  }
  const all = [...shown].sort();
  const limit = S.addDays(today, ui.dayLimit);
  const visible = all.filter((k) => k < limit);
  html += '<section class="card"><h2>🗓️ התוכנית</h2>';
  let lastWeek = null;
  visible.forEach((k) => {
    const w = S.weekStart(k);
    if (sem && w !== lastWeek) { html += `<div class="week-sep">${weekTitle(w)}</div>`; lastWeek = w; }
    const list = (days[k] || []).filter(match);
    const l = load[k] || { study: 0, reg: 0 };
    const sCap = P.dayCapacity(k, 'study');
    const rCap = P.dayCapacity(k, 'reg');
    const parts = [];
    if (sem && (l.study || sCap)) parts.push(`📚 ${fmtMin(l.study)}${sCap ? ` / ${fmtMin(sCap)}` : ''}`);
    if (l.reg || (!sem && rCap)) parts.push(`${sem ? '📋 ' : ''}${l.reg} / ${rCap} דק׳`);
    const away = P.awayOn(k);
    html += `<div class="plan-day ${k === today ? 'now' : ''}">
      <div class="plan-head"><b>${dayLabel(k)}${away ? ` · ${esc(away.name)}` : ''}</b>
        <small class="muted">${parts.join(' · ')}</small></div>
      ${P.eventsOn(k).filter(evMatch).map(evLine).join('')}
      ${list.map((t, i) => taskRow(t, flags, { later: k === today, now: k !== today, del: true, noCourse: !!sel, first: k === today && i === 0 })).join('')}
      ${k === today ? doneToday.map((t) => taskRow(t, flags, { del: true, noCourse: !!sel })).join('') : ''}
    </div>`;
  });
  if (all.length > visible.length) {
    html += `<div class="row"><button class="btn-soft" data-action="task-more">עוד שבועיים ›</button></div>`;
  }
  html += `<p class="muted" style="margin:10px 0 0">משימה שלא סומנה עוברת לבד ליום הפנוי הבא, עם סימון כתום 🧡</p></section>`;
  return html;
}

function renderTodayTasks() {
  const today = S.todayKey();
  const { days, flags } = P.plan();
  const open = days[today] || [];
  const done = P.doneOn(today);
  const events = P.eventsOn(today);
  if (!open.length && !done.length && !events.length) return '';
  const evHtml = events.map((e) => {
    const c = courseOf(e.course);
    return `<div class="event ${e.kind === 'exam' ? 'exam' : ''} ${c ? `c-${esc(c.color)}` : ''}">
      <span>${e.kind === 'exam' ? '📝' : e.kind === 'lab' ? '🧪' : '🎓'} ${esc(e.title)}</span>
      <small class="muted" dir="ltr">${e.start || ''}${e.end ? `–${e.end}` : ''}${e.place ? ` · ${esc(e.place)}` : ''}</small></div>`;
  }).join('');
  return `<section class="card" id="tasks-today">
    <h2>📋 משימות להיום <span class="count">${done.length}/${open.length + done.length}</span></h2>
    ${evHtml}
    ${open.map((t, i) => taskRow(t, flags, { later: true, first: i === 0, del: true })).join('')}
    ${done.map((t) => taskRow(t, flags, { del: true })).join('')}
    <div class="row"><button class="link-today" data-action="tab" data-arg="tasks">לכל המשימות ›</button></div>
  </section>`;
}

function dayStats(key) {
  const d = S.getDay(key);
  if (!d) return null;
  return {
    sad: sad().filter((x) => d.sadhana[x.id]).length,
    vit: vitNeeded(key).filter((x) => d.vitamins[x.id]).length,
    vitNeed: vitNeeded(key).length,
    water: d.waterMl || 0,
  };
}

function currentSlotIndex() {
  const h = new Date().getHours();
  let idx = 0;
  VITAMIN_SLOTS.forEach((s, i) => { if (h >= s.fromHour) idx = i; });
  return idx;
}

function sadhanaWeek(key) {
  const ws = S.weekStart(key);
  let n = 0;
  for (let i = 0; i < 7; i++) {
    const st = dayStats(S.addDays(ws, i));
    if (st && st.sad > 0) n++;
  }
  return n;
}

const waterGoal = (key) => (S.isLight(key) ? LIGHT.waterCups * WATER.cupMl : WATER.goalMl);

// כמה כוסות (מתוך הכוסות שמוצגות) עוד לא מלאות – תמיד תואם למה שרואים על המסך
function cupCountFor(goal) {
  return Math.max(1, Math.round(goal / WATER.cupMl));
}
function cupsLeft(water, goal) {
  const n = cupCountFor(goal);
  let left = 0;
  for (let i = 0; i < n; i++) {
    const end = i === n - 1 ? goal : (i + 1) * WATER.cupMl;
    if (water < end) left++;
  }
  return left;
}

// ימים רצופים שלא הוזנו (ולא סומנו כהפסקה), מאתמול אחורה
function unloggedStreakBeforeToday() {
  const out = [];
  const first = S.firstDayKey();
  let k = S.addDays(S.todayKey(), -1);
  for (let i = 0; i < 30; i++) {
    if (!first || k < first || S.getDay(k) || S.isBreak(k)) break;
    out.push(k);
    k = S.addDays(k, -1);
  }
  return out;
}

function checkWelcomeBack() {
  if (!S.hasData()) return; // משתמשת חדשה
  const today = S.todayKey();
  if (S.getDay(today) || S.getSetting('welcomeShownOn', null) === today) return;
  const missing = unloggedStreakBeforeToday();
  if (missing.length >= WELCOME_BACK_AFTER_DAYS) {
    ui.welcome = missing;
    S.setSetting('welcomeShownOn', today);
  }
}

// ---------- the single "next step" ----------
function nextStep(key) {
  const d = S.getDay(key) || emptyDay();
  const light = S.isLight(key);
  const goal = waterGoal(key);

  // רק הוויטמינים של הזמן הנוכחי – לא מציעים דברים שהזמן שלהם עבר
  const slot = VITAMIN_SLOTS[currentSlotIndex()];
  const missing = slotNeeded(key, slot).filter((it) => !d.vitamins[it.id]);
  if (missing.length) {
    return {
      what: `ויטמינים של ${slot.name} ${slot.icon}`,
      sub: missing.map((m) => m.name).join(' · '),
      btn: 'לקחתי ✓', action: 'slot-all', arg: slot.id,
    };
  }

  const now = new Date();
  const water = d.waterMl || 0;
  const frac = clamp((now.getHours() + now.getMinutes() / 60 - WATER.dayStartHour) /
    (WATER.dayEndHour - WATER.dayStartHour), 0, 1);
  if (water < goal && water + WATER.cupMl * 0.5 < goal * frac) {
    return { what: 'כוס מים 💧', sub: 'כדי להישאר בקצב של היום', btn: 'שתיתי כוס', action: 'water-add' };
  }

  if (!sad().some((x) => d.sadhana[x.id])) {
    return light
      ? { what: 'תרגיל אחד מהסאדהנה 🌸', sub: 'היום זה כל מה שצריך', btn: 'לתרגול', action: 'scroll', arg: 'sadhana' }
      : { what: 'סאדהנה 🌸', sub: 'אפילו תרגיל אחד נחשב', btn: 'לתרגול', action: 'scroll', arg: 'sadhana' };
  }

  if (water < goal) {
    const n = cupsLeft(water, goal);
    return { what: 'כוס מים 💧', sub: n === 1 ? 'עוד כוס אחת ליעד!' : `עוד ${n} כוסות ליעד`, btn: 'שתיתי כוס', action: 'water-add' };
  }

  return { done: true };
}

// ---------- views ----------
function renderToday() {
  const key = ui.key;
  const today = S.todayKey();
  const isToday = key === today;
  const raw = S.getDay(key);
  const d = raw || emptyDay();
  const dow = S.fromKey(key).getDay();

  let html = `
    <div class="datebar">
      <button class="icon-btn nav" data-action="day-prev" aria-label="יום קודם">›</button>
      <div class="title">
        <b>${isToday ? 'היום' : (key === S.addDays(today, -1) ? 'אתמול' : `יום ${DAY_NAMES[dow]}`)}</b>
        <small>יום ${DAY_NAMES[dow]} · ${fmtDate(key)}</small>
        ${isToday ? '' : '<br><button class="link-today" data-action="go-today">חזרה להיום</button>'}
      </div>
      <button class="icon-btn nav" data-action="day-next" aria-label="יום הבא" ${isToday ? 'disabled' : ''}>‹</button>
    </div>`;

  if (isToday && backupDue()) {
    html += `<div class="banner">
        💾 הגיע הזמן לגיבוי – לחיצה אחת ושמירה ב"קבצים" (אפשר ב-iCloud Drive).
        <div class="row">
          <button class="btn-soft" data-action="backup">גיבוי עכשיו</button>
          <button class="btn-soft" data-action="backup-snooze">מחר</button>
        </div>
      </div>`;
  }

  const light = S.isLight(key);
  if (isToday && light) {
    html += `<div class="banner light-banner">
        🧳 <b>מצב שגרה שונה</b><br>
        יום מלא היום = תרגיל אחד מהסאדהנה, ויטמינים, וליטר מים. זה הכל, וזה מספיק 💜<br>
        במשימות נשאר רק מה שהדדליין שלו היום או מחר. כל השאר זז קדימה, בלי סימון.
        <div class="row"><button class="btn-soft" data-action="light-off">חזרה לשגרה הרגילה</button></div>
      </div>`;
  } else if (!isToday && light) {
    html += '<div class="banner light-banner">🧳 יום של שגרה שונה</div>';
  }

  if (isToday) {
    const n = nextStep(key);
    html += n.done
      ? `<section class="card next"><div class="label">הצעד הבא</div>
           <div class="what">${light ? 'יום מלא! 🎉' : 'הכל בוצע להיום! 🎉'}<br><span class="muted">את מדהימה ✨</span></div></section>`
      : `<section class="card next"><div class="label">הצעד הבא ✨</div>
           <div class="what">${n.what}<br><span class="muted">${n.sub}</span></div>
           <button class="btn-main" data-action="${n.action}" data-arg="${n.arg || ''}">${n.btn}</button></section>`;
    if (!light) {
      html += '<button class="light-toggle" data-action="light-on">🧳 היום שגרה שונה? לעבור ליום קליל</button>';
    }
    html += renderTodayTasks();
  } else if (S.isBreak(key)) {
    html += `<div class="banner pause-banner">
        🌙 היום הזה מסומן כהפסקה – הוא לא נספר בשום מקום.<br>
        אם בא לך, אפשר עדיין לרשום בו משהו.
      </div>`;
  } else if (!raw) {
    html += `<div class="banner">
        את היום הזה עוד לא הזנת – וזה בסדר גמור 💜<br>
        אפשר להשלים עכשיו רק את מה שזוכרים. גם מידע חלקי שווה הרבה.
        <div class="row">
          <button class="btn-soft" data-action="vit-all-day">לקחתי את כל הוויטמינים</button>
          <button class="btn-soft" data-action="mark-logged">לא תרגלתי ביום הזה</button>
        </div>
      </div>`;
  }

  // water
  const water = d.waterMl || 0;
  const goal = waterGoal(key);
  const cupCount = cupCountFor(goal);
  let cups = '';
  for (let i = 0; i < cupCount; i++) {
    const cap = i === cupCount - 1 ? goal - i * WATER.cupMl : WATER.cupMl;
    const fill = clamp((water - i * WATER.cupMl) / cap, 0, 1);
    cups += `<div class="cup"><i style="height:${fill * 100}%"></i></div>`;
  }
  const left = cupsLeft(water, goal);
  html += `
    <section class="card" id="water">
      <h2>💧 מים <span class="count">${water} / ${goal} מ״ל</span></h2>
      <div class="cups">${cups}</div>
      <div class="bar"><i style="width:${clamp(water / goal, 0, 1) * 100}%;background:var(--sky)"></i></div>
      <p class="muted" style="text-align:center;margin:8px 0 0">
        ${left === 0 ? 'הגעת ליעד! 💙' : left === 1 ? 'נשארה עוד כוס אחת' : `נשארו עוד ${left} כוסות`}
      </p>
      <div class="water-actions">
        <button class="btn-minus" data-action="water-sub" aria-label="ביטול ההוספה האחרונה">−</button>
        <button class="btn-water" data-action="water-add">+ כוס (${WATER.cupMl} מ״ל)</button>
        <button class="btn-minus" data-action="water-more" aria-label="גודל אחר">${ui.waterMore ? '×' : '⋯'}</button>
      </div>
      ${ui.waterMore ? `
        <div class="water-more">
          <div class="chips" style="justify-content:center">
            ${WATER.otherSizes.map((ml) => `<button class="chip" data-action="water-add-ml" data-arg="${ml}">+ ${ml}</button>`).join('')}
          </div>
          <form class="water-custom" data-form="water">
            <input type="number" inputmode="numeric" min="10" max="3000" step="10" placeholder="כמות אחרת" id="water-ml" />
            <span class="muted">מ״ל</span>
            <button class="btn-soft" type="submit">הוספה</button>
          </form>
        </div>` : ''}
    </section>`;

  html += renderFood(key, d);

  // vitamins
  const vitDone = vitNeeded(key).filter((x) => d.vitamins[x.id]).length;
  const cur = currentSlotIndex();
  html += `<section class="card" id="vitamins"><h2>💊 ויטמינים ותוספים <span class="count">${vitDone}/${vitNeeded(key).length}</span></h2>`;
  VITAMIN_SLOTS.forEach((slot, i) => {
    const allOn = slotNeeded(key, slot).every((it) => d.vitamins[it.id]);
    html += `<div class="slot ${isToday && i === cur ? 'now' : ''}">
      <div class="slot-head">${slot.icon} ${slot.name}
        ${allOn ? '' : `<button class="btn-soft" data-action="slot-all" data-arg="${slot.id}">הכל ✓</button>`}
      </div>
      <div class="chips">${slot.items.map((it) => (isFrozen(key, it) && !d.vitamins[it.id]
        ? `<button class="chip frozen" data-action="vit" data-arg="${it.id}" title="נלקח אתמול – היום יום מנוחה">❄️ ${it.name}</button>`
        : `<button class="chip ${d.vitamins[it.id] ? 'on' : ''}" data-action="vit" data-arg="${it.id}">${it.name}</button>`)).join('')}
      </div></div>`;
  });
  html += '</section>';

  html += renderPet(key, d);

  // sadhana
  const sadDone = sad().filter((x) => d.sadhana[x.id]).length;
  const weekN = sadhanaWeek(key);
  let dots = '';
  for (let i = 0; i < SADHANA_WEEKLY_GOAL; i++) dots += `<span class="dot ${i < weekN ? 'on' : ''}"></span>`;
  html += `
    <section class="card" id="sadhana">
      <h2>🌸 סאדהנה <span class="count">${sadDone}/${sad().length}</span>
        ${sadDone < sad().length ? '<button class="btn-soft" data-action="sad-all">הכל ✓</button>' : ''}</h2>
      ${light ? `<p class="muted" style="margin:-4px 0 10px">${sadDone >= LIGHT.sadhanaMin
        ? 'הסאדהנה של היום הושלמה 🌸 (כל תרגיל נוסף הוא בונוס)'
        : 'היום מספיק תרגיל אחד – איזה שבא לך 🌸'}</p>` : ''}
      <div class="practice">${sad().map((x) => `
        <button class="practice-item ${d.sadhana[x.id] ? 'on' : ''}" data-action="sad" data-arg="${x.id}">
          <span class="box">${d.sadhana[x.id] ? '✓' : ''}</span>${esc(x.name)}
        </button>`).join('')}
      </div>
      <div class="weekly-goal">
        ${dots}
        <span class="muted">${weekN >= SADHANA_WEEKLY_GOAL
          ? 'יעד שבועי הושג! 🌟'
          : `השבוע: ${weekN} מתוך ${SADHANA_WEEKLY_GOAL} ימים`}</span>
      </div>
    </section>`;

  html += renderGratitude(key, d);
  return html;
}

// ---------- הכרת תודה ----------
const GRATITUDE_HINTS = ['על מה את מודה היום?', 'עוד משהו קטן וטוב?', 'ועוד אחד – אפילו משהו פשוט'];

function renderPet(key, d) {
  const chip = (it) => {
    const on = !!d.pet?.[it.id];
    const back = on ? null : petBack(key, it.id);
    return back
      ? `<button class="chip frozen" disabled>❄️ ${it.name} <small>חוזר ${back === S.addDays(S.todayKey(), 1) ? 'מחר' : `ב${dayLabel(back)}`}</small></button>`
      : `<button class="chip ${on ? 'on' : ''}" data-action="pet" data-arg="${it.id}">${it.icon} ${it.name}</button>`;
  };
  return `<section class="card" id="pet"><h2>${WEEKLY.icon} ${WEEKLY.name}</h2>
    ${WEEKLY.groups.map((g) => `<div class="week-group"><b>${g.icon} ${g.name}</b>
      <div class="chips">${g.items.map(chip).join('')}</div></div>`).join('')}</section>`;
}

function renderGratitude(key, d) {
  const list = d.gratitude || [];
  const hint = GRATITUDE_HINTS[Math.min(list.length, GRATITUDE_HINTS.length - 1)];
  return `<section class="card" id="gratitude">
    <h2>🙏 תודה על… ${list.length ? `<span class="count">${list.length}</span>` : ''}</h2>
    ${list.map((g) => `<div class="grat-item"><span>💛 ${esc(g.text)}</span>
      <button class="x" data-action="grat-del" data-arg="${g.id}" aria-label="מחיקה">×</button></div>`).join('')}
    <form class="water-custom grat-form" data-form="gratitude">
      <input type="text" id="grat-text" placeholder="${hint}" value="${esc(ui.drafts.grat || '')}" autocomplete="off" maxlength="200" />
      <button class="btn-soft" type="submit">הוספה</button>
    </form>
  </section>`;
}

function cell(state, frac, label, color) {
  if (state === 'future') return '<div class="cell future"></div>';
  if (state === 'break') return `<div class="cell pause" data-action="open-day" data-arg="${label}">🌙</div>`;
  if (state === 'unknown') return `<div class="cell unknown" data-action="open-day" data-arg="${label}"></div>`;
  if (frac <= 0) return `<div class="cell zero" data-action="open-day" data-arg="${label.key}"></div>`;
  const pct = Math.round(25 + frac * 75);
  return `<div class="cell" data-action="open-day" data-arg="${label.key}"
    style="background:color-mix(in srgb, ${color} ${pct}%, transparent)">${label.text}</div>`;
}

function renderWeek() {
  const ws = ui.weekKey;
  const today = S.todayKey();
  const thisWeek = S.weekStart(today);
  const keys = Array.from({ length: 7 }, (_, i) => S.addDays(ws, i));

  let html = `
    <div class="datebar">
      <button class="icon-btn nav" data-action="week-prev" aria-label="שבוע קודם">›</button>
      <div class="title"><b>${ws === thisWeek ? 'השבוע' : 'שבוע'}</b>
        <small><bdi>${fmtDate(keys[0])}</bdi> – <bdi>${fmtDate(keys[6])}</bdi></small></div>
      <button class="icon-btn nav" data-action="week-next" aria-label="שבוע הבא" ${ws >= thisWeek ? 'disabled' : ''}>‹</button>
    </div>`;

  const head = '<div></div>' + keys.map((k, i) =>
    `<div class="h ${k === today ? 'today' : ''}" data-action="open-day" data-arg="${k}">${DAY_SHORT[i]}<br>${fmtDate(k)}${S.isLight(k) && k <= today ? '<br>🧳' : ''}</div>`).join('');

  const row = (name, fn, color) => `<div class="rowname">${name}</div>` + keys.map((k) => {
    if (k > today) return cell('future');
    if (S.isBreak(k)) return cell('break', 0, k);
    const st = dayStats(k);
    if (!st) return cell('unknown', 0, k);
    const [frac, text] = fn(st, k);
    return cell('ok', frac, { key: k, text }, color);
  }).join('');

  html += `<section class="card"><h2>📅 מבט שבועי</h2><div class="grid">${head}
    ${row('🌸 סאדהנה', (s, k) => [S.isLight(k) ? Math.min(1, s.sad / LIGHT.sadhanaMin) : s.sad / sad().length, s.sad || ''], 'var(--lav)')}
    ${row('💊 ויטמינים', (s) => [s.vitNeed ? s.vit / s.vitNeed : 1, s.vit || ''], 'var(--mint)')}
    ${row('💧 מים', (s, k) => [s.water / waterGoal(k), s.water ? (s.water / 1000).toFixed(1) : ''], 'var(--sky)')}
    </div>
    <div class="legend">
      <span><i class="cell unknown"></i> לא הוזן (לא נספר)</span>
      <span>🌙 הפסקה</span>
      <span>🧳 שגרה שונה</span>
      <span><i class="cell" style="background:var(--lav)"></i> ככל שכהה יותר – יותר</span>
    </div>
    <p class="muted" style="margin:8px 0 0">לחיצה על יום פותחת אותו לעריכה</p>
  </section>`;

  // which practices on which days
  html += `<section class="card"><h2>🌸 מה תרגלתי בכל יום</h2><div class="grid">${head}` +
    sad().map((x) => `<div class="rowname">${esc(x.name)}</div>` + keys.map((k) => {
      if (k > today) return cell('future');
      if (S.isBreak(k)) return cell('break', 0, k);
      const d = S.getDay(k);
      if (!d) return cell('unknown', 0, k);
      return d.sadhana[x.id]
        ? `<div class="cell" style="background:var(--lav);color:#fff" data-action="open-day" data-arg="${k}">✓</div>`
        : `<div class="cell zero" data-action="open-day" data-arg="${k}"></div>`;
    }).join('')).join('') + '</div></section>';

  // summary – only over logged days
  const logged = keys.filter((k) => k <= today && dayStats(k)).map(dayStats);
  const unlogged = keys.filter((k) => k <= today && !dayStats(k) && !S.isBreak(k)).length;
  const sadDays = logged.filter((s) => s.sad > 0).length;
  const avgWater = logged.length ? logged.reduce((a, s) => a + s.water, 0) / logged.length : 0;
  const vitPct = logged.length ? logged.reduce((a, s) => a + s.vit, 0) / Math.max(1, logged.reduce((a, s) => a + s.vitNeed, 0)) : 0;
  html += `<section class="card"><h2>✨ סיכום השבוע</h2>
    <div class="stats">
      <div class="stat"><b>${sadDays}/${SADHANA_WEEKLY_GOAL}</b><small>ימי סאדהנה</small></div>
      <div class="stat"><b>${(avgWater / 1000).toFixed(1)} ל׳</b><small>מים בממוצע ליום</small></div>
      <div class="stat"><b>${Math.round(vitPct * 100)}%</b><small>ויטמינים שנלקחו</small></div>
      <div class="stat"><b>${logged.length}</b><small>ימים שהוזנו</small></div>
    </div>
    ${unlogged ? `<p class="muted" style="margin:10px 0 0">${unlogged} ימים לא הוזנו – הם לא נספרים, ואינם כישלון 💜</p>` : ''}
  </section>`;

  return html;
}

// ---------- סנכרון עם הגיליון ----------
const syncTime = () => {
  const at = Y.lastSync();
  return at ? `סונכרן ${at.slice(0, 10) === S.todayKey() ? 'היום' : `ב${dayLabel(at.slice(0, 10))}`} ב-${at.slice(11, 16)}` : 'עוד לא סונכרן';
};
function renderSyncBar() {
  if (!Y.isReady()) return '';
  return `<div class="sync-bar"><button class="btn-soft tiny" data-action="sync" ${ui.syncing ? 'disabled' : ''}>🔄 סנכרון</button>
    <small class="muted">${ui.syncing ? 'מסנכרנים…' : ui.syncError ? `⚠️ ${esc(ui.syncError)}` : syncTime()}</small></div>`;
}
function renderSyncSettings() {
  const body = Y.isReady() ? `<p class="muted">מחובר ✓ ${syncTime()}. הסנכרון רץ לבד בפתיחה ואחרי כל שינוי במשימות.</p>
      ${ui.syncError ? `<p class="muted">⚠️ ${esc(ui.syncError)}</p>` : ''}
      <div class="row"><button class="btn-soft" data-action="sync" ${ui.syncing ? 'disabled' : ''}>${ui.syncing ? 'מסנכרנים…' : '🔄 סנכרון עכשיו'}</button>
        <button class="btn-soft" data-action="sync-titles">השמות מהגיליון</button>
        <button class="btn-soft" data-action="sync-off">ניתוק</button></div>`
    : Y.hasConfig() ? `<p class="muted">הקישור והקוד נשמרו. עכשיו רואים מה עומד להשתנות. שום דבר לא נכתב לפני שמאשרים.</p>
      ${ui.syncError ? `<p class="muted">⚠️ ${esc(ui.syncError)}</p>` : ''}
      <div class="row"><button class="btn-soft" data-action="sync-preview" ${ui.syncing ? 'disabled' : ''}>${ui.syncing ? 'קוראים את הגיליון…' : 'להראות לי מה ישתנה'}</button>
        <button class="btn-soft" data-action="sync-off">ביטול</button></div>`
    : `<p class="muted">מדביקים פעם אחת את הקישור ואת הקוד הסודי מהסקריפט שבגיליון. שניהם נשמרים רק במכשיר הזה.</p>
      <form class="sync-form" data-form="sync">
        <input type="url" id="sync-url" dir="ltr" autocomplete="off" placeholder="https://script.google.com/…/exec" aria-label="קישור הסקריפט" />
        <input type="password" id="sync-code" dir="ltr" autocomplete="off" placeholder="הקוד הסודי" aria-label="הקוד הסודי" />
        <button class="btn-soft" type="submit">שמירה</button>
      </form>
      <button class="link-today" data-action="sync-script">העתקת הסקריפט לגיליון</button>`;
  return `<h3 class="sub">🔄 סנכרון עם הגיליון</h3>${body}`;
}

// מסך האישור לפני הכתיבה הראשונה
function renderSyncPreview() {
  const pv = ui.syncPv;
  const pr = Y.proposal(pv);
  const sec = (title, list, line, open) => (list.length
    ? `<details class="hold-pick sync-sec" ${open ? 'open' : ''}><summary>${title} <b>${list.length}</b></summary>${list.map(line).join('')}</details>` : '');
  const pairLine = (p) => {
    const off = pv.off.includes(p.row.id);
    return `<div class="sync-line ${off ? 'is-off' : ''}"><div><small class="muted">בגיליון</small> ${esc(p.row.title)}<br><small class="muted">בניצוץ</small> ${esc(p.unit.title)}</div>
      <button class="chip" data-action="sync-pair" data-arg="${esc(p.row.id)}">${off ? 'כן אותה משימה' : 'לא אותה משימה'}</button></div>`;
  };
  const maybeLine = (p) => {
    const on = pv.on.includes(p.id);
    return `<div class="sync-line"><div><small class="muted">בגיליון</small> ${esc(p.row.title)}<br><small class="muted">בניצוץ</small> ${esc(p.unit.title)}</div>
      <button class="chip ${on ? 'on' : ''}" data-action="sync-maybe" data-arg="${esc(p.id)}">אותה משימה</button></div>`;
  };
  const dateLine = (p) => {
    const sheet = pv.sheetDate.includes(p.row.id);
    return `<div class="sync-line"><div>${esc(p.unit.title)}</div><div class="chips">
      <button class="chip ${sheet ? '' : 'on'}" data-action="sync-date" data-arg="${esc(p.row.id)}|app">ניצוץ ${fmtDate(p.unit.date)}</button>
      <button class="chip ${sheet ? 'on' : ''}" data-action="sync-date" data-arg="${esc(p.row.id)}|sheet">גיליון ${fmtDate(p.row.date)}</button></div></div>`;
  };
  const plain = (text, extra) => `<div class="sync-line"><div>${esc(text)}${extra ? ` <small class="muted">${esc(extra)}</small>` : ''}</div></div>`;
  const place = (u) => (u.course ? courseOf(u.course)?.short : u.cat) || 'כללי';
  const writes = pr.adds.length + pr.doneToSheet.length + pr.dates.filter((p) => !pv.sheetDate.includes(p.row.id)).length;
  return `<div class="overlay"><section class="card sheet" data-stop>
      <h2>🔄 מה עומד להשתנות</h2>
      <p class="muted">עוד לא נכתב כלום. אפשר לפתוח כל חלק ולתקן.</p>
      ${sec('❓ אולי זו אותה משימה?', pv.maybe, maybeLine, true)}
      ${sec('👀 התאמות שכדאי לוודא', pv.pairs.filter((p) => p.score < 0.8), pairLine)}
      ${sec('✓ התאמות ברורות', pv.pairs.filter((p) => p.score >= 0.8), pairLine)}
      <h3 class="sub">ייכתב לגיליון</h3>
      ${sec('📅 תאריכים שונים, מה נכון?', pr.dates, dateLine, true)}
      ${sec('➕ שורות חדשות', pr.adds, (u) => plain(u.title, place(u)), true)}
      ${sec('✅ יסומנו כבוצעו בגיליון', pr.doneToSheet, (p) => plain(p.row.title, p.row.id), true)}
      ${writes ? '' : '<p class="muted">כלום.</p>'}
      <h3 class="sub">ישתנה בניצוץ</h3>
      ${sec('➕ משימות חדשות', pr.imports, (r) => plain(r.title, r.id), true)}
      ${sec('✅ יסומנו כבוצעו', pr.doneToApp, (p) => plain(p.unit.title))}
      <p class="muted" style="margin-top:12px">באיזה שם להציג משימות אישיות שהותאמו?</p>
      <div class="chips"><button class="chip ${pv.names ? 'on' : ''}" data-action="sync-names" data-arg="sheet">הניסוח מהגיליון</button>
        <button class="chip ${pv.names ? '' : 'on'}" data-action="sync-names" data-arg="app">השם שבניצוץ</button></div>
      ${sec('📅 יקבלו תאריך מהגיליון', pr.sheetDates, (p) => plain(p.unit.title, fmtDate(p.row.date)))}
      ${pr.appDates.length ? `<p class="muted">ל-${pr.appDates.length} משימות יש תאריך רק בניצוץ. הוא נשאר בניצוץ ולא נכתב לגיליון.</p>` : ''}
      ${pv.noId ? `<p class="muted">ל-${pv.noId} שורות בגיליון אין id, אז הן לא מסתנכרנות.</p>` : ''}
      <div class="row" style="margin-top:16px">
        <button class="btn-main" data-action="sync-approve" ${ui.syncing ? 'disabled' : ''}>${ui.syncing ? 'מסנכרנים…' : `אישור (${writes} שינויים בגיליון)`}</button>
        <button class="btn-soft" data-action="sync-cancel">לא עכשיו</button></div>
    </section></div>`;
}

// לרענן בלי לאבד את מקום הגלילה ואת החלקים שנפתחו
function keepScroll(fn) {
  const name = (d) => d.querySelector('summary').firstChild.textContent;
  const top = document.querySelector('.sheet')?.scrollTop || 0;
  const open = new Map([...document.querySelectorAll('.sync-sec')].map((d) => [name(d), d.open]));
  fn();
  document.querySelectorAll('.sync-sec').forEach((d) => { if (open.has(name(d))) d.open = open.get(name(d)); });
  const sheet = document.querySelector('.sheet');
  if (sheet) sheet.scrollTop = top;
}
const typing = () => ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
// quiet: סנכרון ברקע. לא מרענן את המסך בזמן הקלדה, ולא מקפיץ הודעות
async function runSync(work, quiet) {
  if (ui.syncing && quiet) { if (Y.isRunning()) Y.sync().catch(() => {}); return null; } // ירוץ שוב מיד אחרי הנוכחי
  ui.syncing = true;
  if (!quiet) render();
  let r = null;
  try {
    r = await work();
    ui.syncError = null;
  } catch (e) {
    ui.syncError = Y.ERRORS[e.reason] || 'הסנכרון לא הצליח';
    if (!e.reason) console.error(e);
    if (!quiet) toast(ui.syncError);
  }
  ui.syncing = false;
  if (r?.askGone && document.visibilityState === 'visible') {
    const ok = confirm(`${r.askGone} משימות נעלמו מניצוץ ביחד. לסמן אותן כבוצעו בגיליון? "ביטול" יחזיר אותן לניצוץ.`);
    return runSync(() => (ok ? Y.sync({ confirmGone: true }) : Y.restoreGone()), quiet);
  }
  if (!quiet || !typing()) render();
  return r;
}
function syncToast(r) {
  if (!r) return;
  const n = r.toApp + r.imported;
  const m = r.toSheet + r.added;
  toast(n || m ? `סונכרן ✨ ${m} עדכונים לגיליון, ${n} לניצוץ` : 'הכול מסונכרן ✨');
}
const syncOnOpen = () => { if (Y.isReady()) runSync(() => Y.sync(), true); };

function renderSettings() {
  return `<div class="overlay" data-action="close-settings">
    <section class="card sheet" data-stop>
      <h2>⚙️ הגדרות</h2>
      <p class="muted">${Y.isReady() ? 'המשימות מסונכרנות עם הגיליון. כל השאר נשמר רק במכשיר הזה.' : 'כרגע הנתונים נשמרים רק במכשיר הזה.'}</p>

      ${renderSyncSettings()}

      <h3 class="sub">🌸 עריכת הסאדהנה</h3>
      <p class="muted">אפשר לשנות שם (פשוט לכתוב), להזיז למעלה, להסיר או להוסיף.</p>
      <div class="sad-edit">${sad().map((x, i) => `
        <div class="sad-row">
          <input class="sad-name" data-id="${x.id}" value="${esc(x.name)}" aria-label="שם התרגיל" />
          <button class="x" data-action="sad-up" data-arg="${x.id}" aria-label="להזיז למעלה" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button class="x" data-action="sad-remove" data-arg="${x.id}" aria-label="הסרה">×</button>
        </div>`).join('')}
      </div>
      <form class="water-custom sad-add" data-form="sad-add">
        <input type="text" id="sad-new" placeholder="תרגיל חדש" autocomplete="off" />
        <button class="btn-soft" type="submit">הוספה</button>
      </form>

      <h3 class="sub">🎓 סמסטר</h3>
      ${S.getSemester()
        ? `<p class="muted">${esc(S.getSemester().name || 'סמסטר')} · ${courses().length} קורסים · ${S.getTasks().filter((t) => t.course).length} משימות לימוד</p>`
        : '<p class="muted">מייבאים קובץ סמסטר (קורסים, שיעורים, מטלות ומבחנים) – והלו״ז נבנה לבד. ייבוא חוזר של קובץ מתוקן שומר את מה שכבר סומן.</p>'}
      <div class="row">
        <label class="btn-soft" style="cursor:pointer">⬆️ ייבוא סמסטר
          <input type="file" accept="application/json,.json" id="semester-file" hidden></label>
        ${S.getSemester() ? '<button class="btn-soft" data-action="semester-remove">הסרה</button>' : ''}
      </div>

      <h3 class="sub">💾 גיבוי לקובץ</h3>
      <p class="muted">${S.getSetting('lastBackup', null)
        ? `גיבוי אחרון: ${fmtDate(S.getSetting('lastBackup'))}` : 'עוד לא נשמר גיבוי לקובץ'}</p>
      <div class="row">
        <button class="btn-soft" data-action="backup">⬇️ גיבוי עכשיו</button>
        <label class="btn-soft" style="cursor:pointer">⬆️ שחזור מקובץ
          <input type="file" accept="application/json,.json" id="import-file" hidden></label>
      </div>
      <p class="muted" style="margin-bottom:4px">תזכורת לגיבוי:</p>
      <div class="chips">${BACKUP_OPTIONS.map((o) => `
        <button class="chip ${S.getSetting('backupEveryDays', 7) === o.days ? 'on' : ''}"
          data-action="backup-every" data-arg="${o.days}">${o.label}</button>`).join('')}
      </div>

      <h3 class="sub">🕰️ גיבוי אוטומטי במכשיר</h3>
      <p class="muted">כל יום נשמר אוטומטית צילום מצב (14 הימים האחרונים). אפשר לחזור לאחד מהם אם משהו נמחק בטעות.</p>
      <div class="chips">${S.listSnapshots().slice(0, 7).map((s) => `
        <button class="chip" data-action="restore-snap" data-arg="${s.date}">${fmtDate(s.date)}</button>`).join('')
        || '<span class="muted">עוד אין</span>'}
      </div>
      <h3 class="sub">✨ Gemini – הערכת ארוחות</h3>
      ${G.hasKey() ? `
        <p class="muted">מחובר ✓ (המפתח שמור רק במכשיר הזה, ולא נכנס לקבצי הגיבוי)</p>
        <div class="row">
          <button class="btn-soft" data-action="gemini-test">בדיקת חיבור</button>
          <button class="btn-soft" data-action="gemini-remove">ניתוק</button>
        </div>` : `
        <p class="muted">מדביקים כאן פעם אחת את המפתח החינמי מ-Google AI Studio.</p>
        <form class="water-custom" data-form="gemini">
          <input type="password" id="gemini-key" autocomplete="off" placeholder="מפתח API" />
          <button class="btn-soft" type="submit">שמירה</button>
        </form>`}

      <h3 class="sub">🎯 יעדי תזונה ליום</h3>
      <p class="muted">אפשר להשאיר ריק – ואז רק סופרים, בלי יעד.</p>
      <form class="goals-form" data-form="goals">
        ${[['kcal', 'קלוריות'], ['protein', 'חלבון (ג׳)'], ['fiber', 'סיבים (ג׳)'], ['carbs', 'פחמימות (ג׳)'], ['fat', 'שומן (ג׳)']].map(([id, l]) => `
          <label>${l}<input type="number" inputmode="numeric" min="0" max="6000" id="goal-${id}"
            value="${(S.getSetting('foodGoals', {}) || {})[id] || ''}" /></label>`).join('')}
        <button class="btn-soft" type="submit">שמירת יעדים</button>
      </form>

      <div class="row" style="margin-top:16px"><button class="btn-main" data-action="close-settings">סגירה</button></div>
      <p class="muted" style="text-align:center;margin:12px 0 0;font-size:12px">גרסה ${APP_VERSION}</p>
    </section></div>`;
}

function renderWelcome() {
  return `<div class="overlay">
    <section class="card sheet welcome" data-stop>
      <div class="welcome-icon">🌷</div>
      <h2 style="justify-content:center">ברוכה השבה 💜</h2>
      <p>היו כמה ימים בלי מעקב. זה קורה, ושום דבר לא הלך לאיבוד.</p>
      <p><b>היום הוא התחלה חדשה.</b> לא צריך להשלים כלום.</p>
      <button class="btn-main" data-action="welcome-fresh">להתחיל מהיום ✨</button>
      <button class="btn-soft welcome-alt" data-action="welcome-light">🧳 אני עדיין בשגרה שונה</button>
      <button class="link-today welcome-link" data-action="welcome-fill">דווקא בא לי להשלים ימים</button>
    </section></div>`;
}

function render() {
  // שומרים טקסט שהוקלד ועוד לא נשלח, כדי שלא ייעלם כשהמסך מתרענן
  const mt = document.getElementById('meal-text');
  if (mt) ui.drafts.meal = mt.value;
  const tt = document.getElementById('task-title');
  if (tt) ui.drafts.task = tt.value;
  const nm = document.getElementById('new-min');
  if (nm) ui.drafts.min = nm.value;
  const bt = document.getElementById('bulk-text');
  if (bt) {
    ui.drafts.bulk = bt.value;
    ui.drafts.bulkCat = document.getElementById('bulk-cat').value;
    ui.bulkOpen = bt.closest('details').open;
  }
  readEdit();
  const gt = document.getElementById('grat-text');
  if (gt) ui.drafts.grat = gt.value;

  const view = ui.view === 'today' ? renderToday() : ui.view === 'tasks' ? renderTasks() : renderWeek();
  root.innerHTML = `
    <div class="app">
      <header class="top">
        <div class="brand">${APP_NAME} <span>✨</span></div>
        <button class="icon-btn" data-action="open-settings" aria-label="הגדרות">⚙️</button>
      </header>
      ${view}
    </div>
    <nav class="tabs">
      <button class="tab ${ui.view === 'today' ? 'on' : ''}" data-action="tab" data-arg="today"><b>🌷</b>היום</button>
      <button class="tab ${ui.view === 'tasks' ? 'on' : ''}" data-action="tab" data-arg="tasks"><b>📋</b>משימות</button>
      <button class="tab ${ui.view === 'week' ? 'on' : ''}" data-action="tab" data-arg="week"><b>📅</b>השבוע</button>
    </nav>
    ${ui.settings ? renderSettings() : ''}
    ${ui.edit ? renderTaskEdit() : ''}
    ${ui.syncPv ? renderSyncPreview() : ''}
    ${ui.welcome ? renderWelcome() : ''}`;
}

// ---------- feedback ----------
function sparkle(x, y) {
  const layer = document.getElementById('sparkles');
  const glyphs = ['✨', '⭐', '💫', '🌸'];
  for (let i = 0; i < 8; i++) {
    const s = document.createElement('span');
    s.className = 'spark';
    s.textContent = glyphs[i % glyphs.length];
    const a = (Math.PI * 2 * i) / 8;
    s.style.left = `${x - 8}px`;
    s.style.top = `${y - 8}px`;
    s.style.setProperty('--dx', `${Math.cos(a) * 60}px`);
    s.style.setProperty('--dy', `${Math.sin(a) * 60}px`);
    layer.appendChild(s);
    setTimeout(() => s.remove(), 1000);
  }
}

function toast(msg) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2500);
}

// ---------- actions ----------
function act(action, arg, ev) {
  const key = ui.key;
  const before = dayStats(key) || { sad: 0, vit: 0, water: 0 };
  let positive = false;

  switch (action) {
    case 'tab': ui.view = arg; if (arg === 'week') ui.weekKey = S.weekStart(ui.key); window.scrollTo(0, 0); break;
    case 'day-prev': ui.key = S.addDays(ui.key, -1); break;
    case 'day-next': if (ui.key < S.todayKey()) ui.key = S.addDays(ui.key, 1); break;
    case 'go-today': ui.key = S.todayKey(); break;
    case 'week-prev': ui.weekKey = S.addDays(ui.weekKey, -7); break;
    case 'week-next': ui.weekKey = S.addDays(ui.weekKey, 7); break;
    case 'open-day': ui.key = arg; ui.view = 'today'; window.scrollTo(0, 0); break;
    case 'sad': positive = S.toggleSadhana(key, arg); break;
    case 'sad-all': S.setSadhana(key, sad().map((x) => x.id), true); positive = true; break;
    case 'sad-up': {
      const list = [...sad()];
      const i = list.findIndex((x) => x.id === arg);
      if (i > 0) { [list[i - 1], list[i]] = [list[i], list[i - 1]]; setSad(list); }
      break;
    }
    case 'sad-remove': {
      const list = sad();
      if (list.length <= 1) { toast('צריך להשאיר לפחות תרגיל אחד'); return; }
      const x = list.find((y) => y.id === arg);
      if (!confirm(`להסיר את "${x.name}" מהרשימה?`)) return;
      setSad(list.filter((y) => y.id !== arg)); toast('הוסר'); break;
    }
    case 'pet': if (petBack(key, arg) && !S.getDay(key)?.pet?.[arg]) return; positive = S.togglePet(key, arg); break;
    case 'vit': positive = S.toggleVitamin(key, arg); break;
    case 'slot-all': {
      const slot = VITAMIN_SLOTS.find((s) => s.id === arg);
      S.setVitamins(key, slotNeeded(key, slot).map((i) => i.id), true); positive = true; break;
    }
    case 'vit-all-day': S.setVitamins(key, vitNeeded(key).map((i) => i.id), true); positive = true; break;
    case 'mark-logged': S.markDayLogged(key); toast('נרשם. מחר יום חדש 💜'); break;
    case 'water-add': S.addWater(key, WATER.cupMl); positive = true; break;
    case 'water-sub': S.undoWater(key, WATER.cupMl); break;
    case 'water-more': ui.waterMore = !ui.waterMore; break;
    case 'water-add-ml': S.addWater(key, Number(arg)); positive = true; break;
    case 'scroll': document.getElementById(arg)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return;
    case 'open-settings': ui.settings = true; break;
    case 'close-settings': ui.settings = false; break;
    case 'welcome-fresh':
      S.setBreaks(ui.welcome); ui.welcome = null; ui.key = S.todayKey(); ui.view = 'today';
      toast('התחלה חדשה ✨'); break;
    case 'welcome-light':
      S.setBreaks(ui.welcome); S.setLightMode(true); ui.welcome = null; ui.key = S.todayKey(); ui.view = 'today';
      toast('יום קליל – רק המינימום 🧳'); break;
    case 'welcome-fill':
      ui.welcome = null; ui.view = 'week'; ui.weekKey = S.weekStart(S.addDays(S.todayKey(), -1)); break;
    case 'light-on': {
      const left = () => (P.plan().days[S.todayKey()] || []).length;
      const was = left();
      S.setLightMode(true);
      const gone = was - left();
      toast(gone > 0 ? `יום קליל 🧳 ${gone === 1 ? 'משימה אחת זזה' : `${gone} משימות זזו`} קדימה` : 'יום קליל – רק המינימום 🧳'); break;
    }
    case 'light-off': S.setLightMode(false); toast('חזרה לשגרה 🌷'); break;
    // אוכל
    case 'meal-factor': if (ui.mealDraft) ui.mealDraft.factor = Number(arg); break;
    case 'meal-cancel': ui.mealDraft = null; break;
    case 'meal-stop': G.cancel(); return;
    case 'meal-save': {
      const draft = ui.mealDraft;
      if (!draft) return;
      S.addMeal(draft.key, scaledMeal(draft));
      ui.mealDraft = null; ui.drafts.meal = '';
      const mt = document.getElementById('meal-text'); if (mt) mt.value = '';
      positive = true; toast('נרשם 🍽️✨'); break;
    }
    case 'meal-again': {
      const m = recentList[Number(arg)];
      if (!m) return;
      const { id, at, ...copy } = m;
      S.addMeal(key, copy); positive = true; toast('נרשם שוב 🍽️'); break;
    }
    case 'grat-del': S.removeGratitude(key, arg); break;
    case 'meal-del':
      if (!confirm('למחוק את הארוחה?')) return;
      S.removeMeal(key, arg); break;
    case 'gemini-test':
      toast('בודקת…');
      G.testKey().then((m) => toast(`Gemini מחובר ✓ (${m})`))
        .catch((e) => toast(`החיבור נכשל (${e.status || e.reason || e.message})`));
      return;
    case 'gemini-remove': G.setKey(''); toast('נותק'); break;
    // משימות
    case 'task-deadline': ui.taskDeadline = arg || null; break;
    case 'task-size': ui.taskSize = arg; break;
    case 'task-toggle': {
      const t = S.getTasks().find((x) => x.id === arg);
      if (!t) return;
      S.updateTask(arg, t.done ? { done: false, doneOn: null } : { done: true, doneOn: S.todayKey() });
      if (!t.done) { positive = true; toast('בוצע! ✨'); }
      break;
    }
    case 'task-mode': ui.taskMode = arg; break;
    case 'task-course': ui.course = arg || null; ui.taskCourse = ui.course; ui.dayLimit = 14; break;
    case 'hold-on': {
      const [id, until] = arg.split('|');
      S.setSetting('courseHold', { ...S.getSetting('courseHold', {}), [id]: until });
      toast(`ההשלמות יחזרו ב${dayLabel(until)} ⏸️`); break;
    }
    case 'focus-on': {
      const [until, ids] = arg.split('|');
      S.setSetting('focus', { until, courses: ids.split(',') });
      toast(`מתמקדים עד ${fmtDate(until)} 🎯`); break;
    }
    case 'focus-off': S.setSetting('focus', null); toast('כל הקורסים חזרו ללו״ז'); break;
    case 'copy-list': copyList(arg === 'new'); return;
    case 'sync': runSync(() => Y.sync()).then(syncToast); return;
    case 'sync-preview': runSync(() => Y.preview()).then((pv) => {
      if (pv) { ui.syncPv = pv; ui.settings = false; render(); }
    }); return;
    case 'sync-pair': case 'sync-maybe': {
      const k = action === 'sync-pair' ? 'off' : 'on';
      const l = ui.syncPv[k];
      ui.syncPv[k] = l.includes(arg) ? l.filter((x) => x !== arg) : [...l, arg];
      keepScroll(render); return;
    }
    case 'sync-names': ui.syncPv.names = arg === 'sheet'; keepScroll(render); return;
    case 'sync-titles': {
      const n = Y.titleChanges().length;
      if (!n) { toast('כל השמות כבר כמו בגיליון'); return; }
      if (!confirm(`${n} משימות אישיות יקבלו בניצוץ את הניסוח מהגיליון. להמשיך?`)) return;
      Y.useSheetTitles(); toast('השמות עודכנו ✨'); break;
    }
    case 'sync-date': {
      const [id, side] = arg.split('|');
      const l = ui.syncPv.sheetDate.filter((x) => x !== id);
      ui.syncPv.sheetDate = side === 'sheet' ? [...l, id] : l;
      keepScroll(render); return;
    }
    case 'sync-approve': runSync(() => Y.approve(ui.syncPv)).then((r) => {
      if (Y.isReady()) { ui.syncPv = null; render(); }
      syncToast(r);
    }); return;
    case 'sync-cancel': ui.syncPv = null; break;
    case 'sync-off':
      if (Y.isReady() && !confirm('לנתק את הגיליון? המשימות יישארו בשני המקומות, ולא יתעדכנו.')) return;
      Y.disconnect(); ui.syncError = null; toast('נותק'); break;
    case 'sync-script':
      fetch('sheet-sync.gs').then((r) => r.text()).then((t) => navigator.clipboard.writeText(t))
        .then(() => toast('הסקריפט הועתק 📋')).catch(() => toast('ההעתקה לא הצליחה')); return;
    case 'hold-off': {
      const { [arg]: _, ...rest } = S.getSetting('courseHold', {});
      S.setSetting('courseHold', rest); toast('ההשלמות חזרו ללו״ז'); break;
    }
    case 'new-course': ui.taskCourse = arg || null; break;
    case 'bulk-to':
      ui.taskCourse = arg || null;
      document.getElementById('bulk-cat').value = ''; break; // בחירה בשבב מבטלת שם חדש שהוקלד
    case 'cat-add': {
      const name = (prompt('שם הקטגוריה:') || '').trim().slice(0, 30);
      if (!name) return;
      S.setSetting('taskCats', [...new Set([...S.getSetting('taskCats', []), name])]);
      ui.taskCourse = `cat:${name}`; ui.course = ui.taskCourse; ui.catPick = true; break;
    }
    case 'cat-move': toCat(movable().filter((t) => t.id === arg), catOf(ui.course)); ui.catPick = true; break;
    case 'cat-move-all': {
      const list = movable();
      if (!confirm(`להעביר ${list.length} משימות ל"${catOf(ui.course)}"?`)) return;
      toCat(list, catOf(ui.course)); toast('הועברו ✨'); break;
    }
    case 'cat-del':
      if (!confirm(`להסיר את הקטגוריה "${arg}"? המשימות שלה יישארו, בלי קטגוריה.`)) return;
      S.editTasks(S.getTasks().filter((t) => t.cat === arg).map((t) => [t.id, { cat: null }]));
      S.setSetting('taskCats', S.getSetting('taskCats', []).filter((n) => n !== arg));
      ui.course = null; ui.taskCourse = null; break;
    case 'bulk-add': {
      const box = document.getElementById('bulk-text');
      const nameBox = document.getElementById('bulk-cat');
      if (!box.value.trim()) { toast('הרשימה ריקה'); return; }
      const name = nameBox.value.trim().slice(0, 30);
      if (name) {
        S.setSetting('taskCats', [...new Set([...S.getSetting('taskCats', []), name])]);
        ui.taskCourse = `cat:${name}`;
      }
      const headed = /^\s*##+\s/m.test(box.value);
      const into = headed ? 'פי נושאים' : catOf(ui.taskCourse) || (ui.taskCourse && (courseOf(ui.taskCourse)?.short || courseOf(ui.taskCourse)?.name));
      const added = addBulk(box.value);
      if (added === null) { toast('הרשימה ריקה'); return; }
      box.value = ''; nameBox.value = '';
      box.closest('details').open = false;
      if (ui.taskCourse) ui.course = ui.taskCourse;
      toast(added ? `${added === 1 ? 'נוספה משימה אחת' : `נוספו ${added} משימות`}${into ? ` ל${into}` : ''} ✨` : 'כל המשימות האלה כבר קיימות'); break;
    }
    case 'new-kind': ui.taskKind = arg; break;
    case 'new-min': ui.taskMin = Number(arg); document.getElementById('new-min').value = ''; break;
    case 'task-edit': {
      const t = S.getTasks().find((x) => x.id === arg);
      if (!t) return;
      ui.edit = { id: t.id, cat: t.cat || null, title: partOf(t).base, deadline: t.deadline || null, size: t.size || 'm', min: t.min, minDraft: '', all: true };
      if (t.min && !EDIT_MIN_CHIPS.some(([m]) => m === t.min)) ui.edit.minDraft = String(t.min);
      break;
    }
    case 'edit-close': ui.edit = null; break;
    case 'edit-nodate': document.getElementById('edit-date').value = ''; break;
    case 'edit-cat': ui.edit.cat = arg || null; break;
    case 'edit-size': ui.edit.size = arg; break;
    case 'edit-min': ui.edit.min = Number(arg); document.getElementById('edit-min').value = ''; break;
    case 'task-more': ui.dayLimit += 14; break;
    case 'semester-remove':
      if (!confirm('להסיר את הסמסטר? משימות לימוד שלא בוצעו יימחקו (מה שבוצע נשאר).')) return;
      S.removeSemester(); ui.course = null; toast('הסמסטר הוסר'); break;
    case 'task-tomorrow': S.updateTask(arg, { pinDay: S.addDays(S.todayKey(), 1), notBefore: null, slotDay: null }); toast('הועבר למחר 🌿'); break;
    case 'task-today': S.updateTask(arg, { pinDay: S.todayKey(), pinnedOn: S.todayKey(), notBefore: null }); toast('הועבר להיום ✨'); break;
    case 'task-del':
      if (!confirm(`למחוק את "${S.getTasks().find((x) => x.id === arg)?.title || 'המשימה'}"?`)) return;
      S.removeTask(arg); toast('נמחקה'); break;
    case 'backup': doBackup(); return;
    case 'backup-snooze': S.setSetting('backupSnooze', S.todayKey()); break;
    case 'backup-every': S.setSetting('backupEveryDays', Number(arg)); break;
    case 'restore-snap':
      if (!confirm(`לחזור למצב של ${fmtDate(arg)}? מה שהוזן מאז יימחק.`)) return;
      S.restoreSnapshot(arg); ui.settings = false; toast('שוחזר ✨'); break;
    default: return;
  }

  render();

  if (positive && ev) sparkle(ev.clientX, ev.clientY);
  const after = dayStats(key);
  if (after) {
    if (before.sad === 0 && after.sad === 1) {
      toast(S.isLight(key) ? 'הסאדהנה של היום הושלמה 🌸' : 'התחלת! כל תרגיל נחשב ✨');
    } else if (before.sad < sad().length && after.sad === sad().length) toast('כל הסאדהנה הושלמה! 🌸');
    if (before.vit < after.vitNeed && after.vit === after.vitNeed) toast('כל הוויטמינים נלקחו 💊✨');
    const goal = waterGoal(key);
    if (before.water < goal && after.water >= goal) toast('הגעת ליעד המים! 💧🎉');
  }
}

document.addEventListener('click', (ev) => {
  if (ev.target.closest('[data-stop]') && !ev.target.closest('[data-action]')) return;
  const el = ev.target.closest('[data-action]');
  if (!el || el.disabled) return;
  if (['close-settings', 'edit-close'].includes(el.dataset.action) && el.classList.contains('overlay') && ev.target !== el) return;
  act(el.dataset.action, el.dataset.arg, ev);
});

const GEMINI_ERRORS = { 429: 'הגעת למכסה החינמית לעכשיו', 503: 'Gemini עמוס כרגע', 400: 'המפתח לא תקין', 401: 'המפתח לא תקין', 403: 'המפתח לא תקין' };

async function submitMeal(form) {
  const input = form.querySelector('#meal-text');
  const text = input.value.trim();
  if (!text || ui.mealLoading) return;
  const key = ui.key;
  ui.drafts.meal = text;
  ui.mealLoading = true; ui.mealError = null;
  render();
  try {
    const items = await G.estimateMeal(text);
    ui.mealDraft = { key, text, items, factor: 1 };
  } catch (e) {
    if (e.reason === 'cancel') ui.mealError = null;
    else if (e.reason === 'timeout') ui.mealError = 'Gemini לא ענה בזמן';
    else if (!navigator.onLine || e.reason === 'network') ui.mealError = 'אין חיבור ל-Gemini כרגע';
    else ui.mealError = GEMINI_ERRORS[e.status] || `לא הצלחתי לקבל הערכה (${e.status || e.message})`;
  }
  ui.mealLoading = false;
  render();
}

document.addEventListener('submit', (ev) => {
  const form = ev.target.dataset.form;
  if (form && form !== 'water') {
    ev.preventDefault();
    if (form === 'meal') { submitMeal(ev.target); return; }
    if (form === 'sad-add') {
      const name = document.getElementById('sad-new').value.trim();
      if (!name) return;
      setSad([...sad(), { id: `p${Date.now().toString(36)}`, name: name.slice(0, 60) }]);
      render(); toast('נוסף 🌸');
      return;
    }
    if (form === 'gratitude') {
      const input = document.getElementById('grat-text');
      const text = input.value.trim();
      if (!text) return;
      S.addGratitude(ui.key, text.slice(0, 200));
      input.value = ''; ui.drafts.grat = '';
      render();
      document.getElementById('grat-text')?.focus();
      const r = document.querySelector('#gratitude h2').getBoundingClientRect();
      sparkle(r.left + r.width / 2, r.top + r.height / 2);
      return;
    }
    if (form === 'meal-manual') {
      const kcal = Math.round(Number(document.getElementById('meal-kcal').value));
      if (!kcal || kcal <= 0 || kcal > 5000) { toast('כמות לא תקינה'); return; }
      const text = ui.drafts.meal || document.getElementById('meal-text')?.value.trim() || 'ארוחה';
      S.addMeal(ui.key, { text, items: [], kcal, protein: 0, carbs: 0, fat: 0, fiber: 0 });
      ui.mealError = null; ui.drafts.meal = '';
      const mt = document.getElementById('meal-text'); if (mt) mt.value = '';
      render(); toast('נרשם 🍽️');
      return;
    }
    if (form === 'sync') {
      const url = document.getElementById('sync-url').value.trim();
      const code = document.getElementById('sync-code').value.trim();
      if (!Y.URL_RE.test(url)) { toast('הקישור צריך להתחיל ב-script.google.com ולהסתיים ב-exec'); return; }
      if (!code) { toast('חסר הקוד הסודי'); return; }
      Y.configure(url, code); ui.syncError = null;
      render(); toast('נשמר ✓');
      return;
    }
    if (form === 'gemini') {
      const k = document.getElementById('gemini-key').value.trim();
      if (!k) return;
      G.setKey(k);
      render();
      G.testKey().then((m) => toast(`Gemini מחובר ✓ (${m})`)).catch((e) => {
        if ([400, 401, 403].includes(e.status)) { G.setKey(''); render(); toast('המפתח לא עבד – כדאי להעתיק אותו שוב'); }
        else toast(`נשמר, אבל הבדיקה לא הצליחה כרגע (${e.status || e.reason})`);
      });
      return;
    }
    if (form === 'goals') {
      const goals = {};
      ['kcal', 'protein', 'fiber', 'carbs', 'fat'].forEach((id) => {
        const v = Math.round(Number(document.getElementById(`goal-${id}`).value));
        if (v > 0) goals[id] = v;
      });
      S.setSetting('foodGoals', goals);
      render(); toast('היעדים נשמרו 🎯');
      return;
    }
    if (form === 'task-edit') { saveEdit(); return; }
    if (form === 'task') {
      const input = document.getElementById('task-title');
      const title = input.value.trim();
      if (!title) { toast('מה המשימה?'); return; }
      let ids;
      if (ui.taskCourse && courseOf(ui.taskCourse)) {
        const minInput = document.getElementById('new-min');
        const total = minInput.value ? validMin(minInput.value) : ui.taskMin;
        if (!total) { toast('משך לא תקין'); return; }
        const parts = splitMinutes(total);
        const group = `g${Date.now().toString(36)}`;
        ids = S.addTasks(parts.map((min, i) => ({
          title: parts.length > 1 ? `${title} (${i + 1}/${parts.length})` : title,
          course: ui.taskCourse, kind: ui.taskKind, min, deadline: ui.taskDeadline, own: true, group,
        })));
        minInput.value = ''; ui.drafts.min = ''; ui.taskMin = 60; ui.taskKind = 'hw';
      } else ids = [S.addTask({ title, deadline: ui.taskDeadline, size: ui.taskSize, ...(catOf(ui.taskCourse) ? { cat: catOf(ui.taskCourse) } : {}) })];
      input.value = ''; ui.drafts.task = ''; ui.taskDeadline = null; ui.taskSize = 'm';
      const { days } = P.plan();
      const placed = Object.keys(days).sort().find((k) => days[k].some((t) => ids.includes(t.id)));
      render();
      const where = placed ? `ל${dayLabel(placed)}` : '';
      toast(ids.length > 1 ? `נוספה ב-${ids.length} חלקים, החל מ${placed ? dayLabel(placed) : 'עכשיו'} ✨` : where ? `נכנסה ${where} ✨` : 'נוספה ✨');
      return;
    }
    return;
  }
  if (form !== 'water') return;
  ev.preventDefault();
  const ml = Math.round(Number(document.getElementById('water-ml').value));
  if (!ml || ml <= 0 || ml > 3000) { toast('כמות לא תקינה'); return; }
  const before = (S.getDay(ui.key)?.waterMl) || 0;
  S.addWater(ui.key, ml);
  render();
  const btn = document.querySelector('.btn-water').getBoundingClientRect();
  sparkle(btn.left + btn.width / 2, btn.top + btn.height / 2);
  const goal = waterGoal(ui.key);
  if (before < goal && before + ml >= goal) toast('הגעת ליעד המים! 💧🎉');
});

document.addEventListener('change', async (ev) => {
  if (ev.target.id === 'task-date') { ui.taskDeadline = ev.target.value || null; render(); return; }
  if (ev.target.classList.contains('sad-name')) {
    const name = ev.target.value.trim();
    if (!name) { render(); return; } // שם ריק – חוזרים לשם הקודם
    setSad(sad().map((x) => (x.id === ev.target.dataset.id ? { ...x, name: name.slice(0, 60) } : x)));
    toast('נשמר 🌸');
    return;
  }
  if (ev.target.id === 'bulk-file') {
    const file = ev.target.files[0];
    if (!file) return;
    document.getElementById('bulk-text').value = (await file.text()).replace(/^\uFEFF/, '');
    render();
    toast('הקובץ נטען. נשאר ללחוץ "הוספת הרשימה"');
    return;
  }
  if (ev.target.id === 'semester-file') {
    const file = ev.target.files[0];
    if (!file) return;
    try {
      const r = S.importSemester(await file.text());
      ui.settings = false; ui.view = 'tasks';
      render();
      toast(`נטען: ${r.courses} קורסים, ${r.tasks} משימות 🎓`);
    } catch (e) {
      toast('לא הצלחתי לקרוא את קובץ הסמסטר');
    }
    return;
  }
  if (ev.target.id !== 'import-file') return;
  const file = ev.target.files[0];
  if (!file) return;
  try {
    S.importData(await file.text());
    ui.settings = false;
    render();
    toast('הגיבוי שוחזר ✨');
  } catch (e) {
    toast('לא הצלחתי לקרוא את הקובץ');
  }
});

// כשחוזרים לאפליקציה אחרי חצות – לעבור ליום החדש
let lastToday = S.todayKey();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  const t = S.todayKey();
  if (t !== lastToday) {
    if (ui.key === lastToday) ui.key = t;
    lastToday = t;
  }
  S.takeDailySnapshot();
  checkWelcomeBack();
  render();
  syncOnOpen();
});

S.takeDailySnapshot();
checkWelcomeBack();
render();
Y.autoSync(() => runSync(() => Y.sync(), true));
syncOnOpen();

// הקלדת משך חופשי מבטלת את הסימון של שבבי המשך
document.addEventListener('input', (ev) => {
  if (!['new-min', 'edit-min'].includes(ev.target.id) || !ev.target.value) return;
  ev.target.parentElement.querySelectorAll('.chip.on').forEach((c) => c.classList.remove('on'));
});
