// שמירת נתונים במכשיר (localStorage).
// עיקרון חשוב: יום שאין עליו רשומה = "לא הוזן" (לא ידוע), ולא "לא עשיתי".

const KEY = 'nitzotz.v1';

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) { /* ignore */ }
  return { days: {} };
}

let state = load();
const listeners = new Set();

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  listeners.forEach((fn) => fn());
}

export function onChange(fn) { listeners.add(fn); }

export function getDay(key) {
  return state.days[key] || null;
}

function ensureDay(key) {
  if (!state.days[key]) {
    state.days[key] = { sadhana: {}, vitamins: {}, waterMl: 0 };
    if (key === todayKey() && getSetting('lightMode', false)) state.days[key].light = true;
  }
  // רישום ביום שסומן כהפסקה הופך אותו ליום רגיל
  if (state.breaks && state.breaks[key]) delete state.breaks[key];
  return state.days[key];
}

// ---- ימי הפסקה: ימים שלא נספרים בכלל (לא הצלחה ולא פספוס) ----
export function isBreak(key) {
  return !!(state.breaks && state.breaks[key]);
}

export function setBreaks(keys) {
  state.breaks = { ...(state.breaks || {}) };
  keys.forEach((k) => { if (!state.days[k]) state.breaks[k] = true; });
  save();
}

// ---- מצב "שגרה שונה" ----
export function setLightMode(on) {
  // מה שהועבר להיום לפני שהיום הפך לקליל – משתחרר וזז עם השאר
  if (on) state.tasks = getTasks().map((t) => (t.pinnedOn ? { ...t, pinnedOn: null } : t));
  state.settings = { ...(state.settings || {}), lightMode: on };
  const t = todayKey();
  if (state.days[t]) state.days[t].light = on;
  save();
}

export function isLight(key) {
  if (key === todayKey()) return !!getSetting('lightMode', false);
  return !!(state.days[key] && state.days[key].light);
}

export function toggleSadhana(key, id) {
  const d = ensureDay(key);
  d.sadhana[id] = !d.sadhana[id];
  save();
  return d.sadhana[id];
}

export function setSadhana(key, ids, value) {
  const d = ensureDay(key);
  ids.forEach((id) => { d.sadhana[id] = value; });
  save();
}

export function toggleVitamin(key, id) {
  const d = ensureDay(key);
  d.vitamins[id] = !d.vitamins[id];
  save();
  return d.vitamins[id];
}

export function setVitamins(key, ids, value) {
  const d = ensureDay(key);
  ids.forEach((id) => { d.vitamins[id] = value; });
  save();
}

export function addWater(key, ml) {
  const d = ensureDay(key);
  d.waterMl = (d.waterMl || 0) + ml;
  d.waterLog = [...(d.waterLog || []), ml];
  save();
}

// ביטול ההוספה האחרונה (בכל גודל שהיה)
export function undoWater(key, fallbackMl) {
  const d = ensureDay(key);
  const log = d.waterLog || [];
  const ml = log.length ? log[log.length - 1] : fallbackMl;
  d.waterLog = log.slice(0, -1);
  d.waterMl = Math.max(0, (d.waterMl || 0) - ml);
  save();
}

// ---- אוכל ----
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export function addMeal(key, meal) {
  const d = ensureDay(key);
  d.meals = [...(d.meals || []), { id: uid(), at: Date.now(), ...meal }];
  save();
}

export function removeMeal(key, id) {
  const d = state.days[key];
  if (!d || !d.meals) return;
  d.meals = d.meals.filter((m) => m.id !== id);
  save();
}

// ---- הכרת תודה ----
export function togglePet(key, id) {
  const d = ensureDay(key);
  d.pet = { ...(d.pet || {}), [id]: !d.pet?.[id] };
  save();
  return d.pet[id];
}
export function addGratitude(key, text) {
  const d = ensureDay(key);
  d.gratitude = [...(d.gratitude || []), { id: uid(), text }];
  save();
}

export function removeGratitude(key, id) {
  const d = state.days[key];
  if (!d || !d.gratitude) return;
  d.gratitude = d.gratitude.filter((g) => g.id !== id);
  save();
}

// ארוחות אחרונות (שונות זו מזו) – כדי להוסיף שוב בלחיצה, בלי לשאול את Gemini
export function recentMeals(limit) {
  const seen = new Set();
  const out = [];
  Object.keys(state.days).sort().reverse().forEach((k) => {
    [...(state.days[k].meals || [])].reverse().forEach((m) => {
      const t = m.text.trim();
      if (!seen.has(t) && out.length < limit) { seen.add(t); out.push(m); }
    });
  });
  return out;
}

// ---- משימות ----
export function getTasks() { return state.tasks || []; }

export function addTask(task) { return addTasks([task])[0]; }

// הוספת כמה משימות יחד (חלקים של אותה מטלה). מחזיר את המזהים
export function addTasks(list) {
  const now = Date.now();
  const fresh = list.map((t, i) => ({ id: uid() + i, created: now + i, done: false, ...t }));
  state.tasks = [...getTasks(), ...fresh];
  save();
  return fresh.map((t) => t.id);
}

// עריכה ידנית. במשימה מקובץ הסמסטר זוכרים את העריכה, כדי שייבוא חוזר לא ידרוס אותה
export function editTasks(patches) {
  const map = new Map(patches);
  state.tasks = getTasks().map((t) => {
    const p = map.get(t.id);
    if (!p) return t;
    const next = { ...t, ...p, slotDay: null };
    if (t.course && !t.own) next.edited = { ...(t.edited || {}), ...p };
    return next;
  });
  save();
}

export function updateTask(id, patch) {
  state.tasks = getTasks().map((t) => (t.id === id ? { ...t, ...patch } : t));
  save();
}

export function removeTask(id) {
  // משימת לימוד שנמחקה לא תחזור בייבוא חוזר של קובץ הסמסטר
  if (getTasks().some((t) => t.id === id && t.course)) {
    state.semesterRemoved = [...(state.semesterRemoved || []), id];
  }
  state.tasks = getTasks().filter((t) => t.id !== id);
  save();
}

// ---- סמסטר (קורסים, שיעורים, מבחנים) ----
// נטען מקובץ שמכינים מראש – כל נתוני הקורסים נשמרים רק במכשיר.
export function getSemester() { return state.semester || null; }

// ייבוא קובץ סמסטר. ייבוא חוזר (קובץ מתוקן) שומר מה שכבר סומן כבוצע.
export function importSemester(json) {
  const f = typeof json === 'string' ? JSON.parse(json) : json;
  if (!f || f.type !== 'nitzotz-semester' || !Array.isArray(f.courses) || !Array.isArray(f.tasks)) {
    throw new Error('קובץ סמסטר לא תקין');
  }
  const { tasks, type, ...semester } = f;
  const old = new Map(getTasks().filter((t) => t.course).map((t) => [t.id, t]));
  const base = Date.now();
  const removed = new Set(state.semesterRemoved || []);
  const fresh = tasks.filter((t) => !removed.has(t.id)).map((t, i) => {
    const prev = old.get(t.id);
    const keep = prev ? { done: prev.done, doneOn: prev.doneOn, slotDay: prev.slotDay, pinDay: prev.pinDay,
      ...(prev.edited ? { ...prev.edited, edited: prev.edited } : {}) } : { done: false };
    return { ...t, created: base + i, ...keep };
  });
  const ids = new Set(fresh.map((t) => t.id));
  // משימות לימוד ישנות שבוצעו, ומשימות שנוספו ידנית (own), נשמרות; פתוחות שלא בקובץ החדש – יורדות
  const rest = getTasks().filter((t) => !t.course || ((t.done || t.own) && !ids.has(t.id)));
  state.tasks = [...rest, ...fresh];
  state.semester = semester;
  save();
  return { courses: f.courses.length, tasks: fresh.length };
}

export function removeSemester() {
  state.tasks = getTasks().filter((t) => !t.course || t.done);
  delete state.semester;
  delete state.semesterRemoved;
  save();
}

// מסמנים באיזה יום משימה תוכננה – כדי לדעת אחר כך שהיא "נדחתה" (בלי לרנדר מחדש)
export function setSlotDays(patches) {
  if (!patches.length) return;
  const map = new Map(patches);
  state.tasks = getTasks().map((t) => (map.has(t.id) ? { ...t, slotDay: map.get(t.id) } : t));
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
}

// ---- הגדרות ----
export function getSetting(name, fallback) {
  return state.settings && name in state.settings ? state.settings[name] : fallback;
}

export function setSetting(name, value) {
  state.settings = { ...(state.settings || {}), [name]: value };
  save();
}

// ---- גיבויים אוטומטיים בתוך המכשיר ----
// פעם ביום נשמר "צילום מצב" של כל הנתונים. נשמרים 14 האחרונים.
const SNAP_KEY = 'nitzotz.snapshots';
const SNAP_KEEP = 14;

export function listSnapshots() {
  try { return JSON.parse(localStorage.getItem(SNAP_KEY)) || []; } catch (e) { return []; }
}

export function takeDailySnapshot() {
  const snaps = listSnapshots();
  const today = todayKey();
  if (snaps.length && snaps[0].date === today) return;
  if (!Object.keys(state.days).length) return;
  snaps.unshift({ date: today, data: state });
  try { localStorage.setItem(SNAP_KEY, JSON.stringify(snaps.slice(0, SNAP_KEEP))); } catch (e) { /* ignore */ }
}

export function restoreSnapshot(date) {
  const snap = listSnapshots().find((s) => s.date === date);
  if (!snap) return false;
  state = snap.data;
  save();
  return true;
}

// "סימנתי את היום" – יום שהוזן אבל בלי פעולות (למשל: לא עשיתי כלום, וזה בסדר)
export function markDayLogged(key) {
  ensureDay(key);
  save();
}

export function firstDayKey() {
  const keys = Object.keys(state.days).sort();
  return keys[0] || null;
}

export function hasData() {
  return Object.keys(state.days).length > 0;
}

export function exportData() {
  return JSON.stringify(state, null, 2);
}

export function importData(json) {
  const parsed = JSON.parse(json);
  if (!parsed || typeof parsed.days !== 'object') throw new Error('קובץ לא תקין');
  state = parsed;
  save();
}

// ---- תאריכים ----
export function dateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function fromKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(key, n) {
  const d = fromKey(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
}

export function todayKey() { return dateKey(new Date()); }

// שבוע ישראלי: ראשון עד שבת
export function weekStart(key) {
  const d = fromKey(key);
  d.setDate(d.getDate() - d.getDay());
  return dateKey(d);
}
