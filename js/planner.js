// לו"ז חכם: מחלק משימות פתוחות לימים לפי דדליין, גודל וכמה זמן יש בכל יום.
// התוכנית מחושבת מחדש בכל פתיחה – לכן משימה שלא בוצעה "עוברת" לבד ליום הבא.
// שתי "קופות" זמן נפרדות: לימודים (משימות של קורס) ומשימות רגילות.
import * as S from './store.js';
import { TASK_SIZES, TASK_DAY_MINUTES } from './config.js';

const SPREAD_DAYS = 120; // כמה ימים קדימה מחפשים מקום פנוי
const LATE_MINUTES = 90; // במצב מיקוד: כמה זמן ביום להגשות שזמנן עבר, כדי שהלימוד למבחן יתקדם במקביל
const CALM_DAYS = 12; // בימים האלה לא חורגים מהזמן היומי בגלל מבחן רחוק

export const sizeMin = (t) => t.min || (TASK_SIZES.find((s) => s.id === t.size) || TASK_SIZES[1]).min;
export const isStudy = (t) => !!t.course;

const inRange = (key, p) => p.from <= key && key <= p.to;

// שיעורים ומבחנים ביום מסוים
export function eventsOn(key) {
  const sem = S.getSemester();
  if (!sem) return [];
  return (sem.events || []).filter((e) => e.date === key)
    .sort((a, b) => (a.start || '').localeCompare(b.start || ''));
}

export function awayOn(key) {
  const sem = S.getSemester();
  return sem ? (sem.away || []).find((a) => inRange(key, a)) || null : null;
}

// מספר שבוע בסמסטר (או null אם אין סמסטר / לפני תחילתו)
export function semesterWeek(key) {
  const sem = S.getSemester();
  if (!sem || !sem.weekOne) return null;
  const diff = Math.round((S.fromKey(S.weekStart(key)) - S.fromKey(S.weekStart(sem.weekOne))) / 86400000 / 7);
  return diff >= 0 ? diff + 1 : null;
}

function studyCapacity(key) {
  const sem = S.getSemester();
  if (!sem) return 0;
  if (S.fromKey(key).getDay() === 6 || awayOn(key)) return 0;
  const evs = eventsOn(key);
  if (evs.some((e) => e.kind === 'exam')) return 0; // יום מבחן – רק המבחן
  const p = (sem.budget || []).find((b) => inRange(key, b));
  if (!p) return 0;
  const cap = evs.some((e) => e.kind === 'lesson' || e.kind === 'lab') ? p.lesson : p.free;
  if (key === S.todayKey() && S.isLight(key)) return 0; // יום קליל – רק מה שדחוף (ראו place)
  return cap;
}

function regularCapacity(key) {
  const custom = S.getSetting('taskDayMinutes', null);
  let cap = (custom || TASK_DAY_MINUTES)[S.fromKey(key).getDay()];
  const sem = S.getSemester();
  if (sem) {
    if (awayOn(key)) return 0;
    const r = sem.regular && inRange(key, sem.regular) ? sem.regular : null;
    if (r) cap = Math.min(cap, r.min);
  }
  if (key === S.todayKey() && S.isLight(key)) return 0;
  return cap;
}

export function dayCapacity(key, pool = 'reg') {
  return pool === 'study' ? studyCapacity(key) : regularCapacity(key);
}

// מקום של שיעור ברצף הקורס: הרצאה n לפני תרגול n, ותרגול n לפני הרצאה n+1
export function lessonSeq(t) {
  if (t.kind !== 'catchup') return null;
  if (typeof t.seq === 'number') return t.seq;
  const m = /-c(\d+)-(lec|tut)$/.exec(t.id || '');
  return m ? Number(m[1]) * 2 + (m[2] === 'tut' ? 1 : 0) : null;
}

// מה חשוב יותר כשהדדליין זהה: הגשות (דדליין "אמיתי"), אחר כך משימות רגילות,
// ורק אז השלמת שיעורים ולימוד למבחן (שהדדליין שלהם הוא יעד שהמתכנן קבע)
const KIND_RANK = { hw: 0, lab: 0, catchup: 2, exam: 3 };
const kindRank = (t) => (t.course ? KIND_RANK[t.kind] ?? 2 : 1);

// סדר העבודה בתוך יום: (0) הגשות שהדדליין שלהן היום, (1) מה שהדדליין שלו כבר עבר, (2) השאר.
// בתוך כל קבוצה: הדדליין הקרוב, ואז סוג המשימה. בתוך כל קורס, שיעורים נשארים ברצף.
export function orderDay(list, key) {
  const dl = (t) => t.deadline || '9999';
  const tier = (t) => (dl(t) === key && kindRank(t) === 0 ? 0 : dl(t) < key ? 1 : 2);
  const sorted = [...list].sort((a, b) =>
    tier(a) - tier(b) || dl(a).localeCompare(dl(b)) || kindRank(a) - kindRank(b) || a.created - b.created);
  // אכיפת הרצף: המקומות של שיעורי כל קורס נשארים, אבל השיעורים עצמם מסודרים לפי המספר
  const byCourse = {};
  sorted.forEach((t, i) => {
    if (lessonSeq(t) === null) return;
    (byCourse[t.course] = byCourse[t.course] || []).push(i);
  });
  Object.values(byCourse).forEach((slots) => {
    const lessons = slots.map((i) => sorted[i]).sort((a, b) => lessonSeq(a) - lessonSeq(b));
    slots.forEach((i, j) => { sorted[i] = lessons[j]; });
  });
  return sorted;
}

// השלמות של קורס שהושהו עד תאריך מסוים (למשל עד אחרי מבחן בקורס אחר). הגשות לא מושהות
export function heldUntil(t) {
  if (!t.course || t.kind === 'hw' || t.kind === 'lab') return null; // הגשות אף פעם לא מושהות
  const f = focusNow();
  const dates = [
    t.kind === 'catchup' && S.getSetting('courseHold', {})[t.course],
    f && !f.courses.includes(t.course) && S.addDays(f.until, 1),
  ].filter((d) => d && d > S.todayKey()).sort();
  return dates.pop() || null;
}

// מיקוד: עד תאריך מסוים לומדים רק את הקורסים שנבחרו. { courses: [id], until }
export function focusNow() {
  const f = S.getSetting('focus', null);
  return f && S.getSemester() && f.until >= S.todayKey() ? f : null;
}

// דדליין "אמיתי": הגשה, או משימה רגילה עם תאריך. (לשיעורים ולקריאה התאריך הוא רק יעד)
export const isHard = (t) => !!t.deadline && (!t.course || t.kind === 'hw' || t.kind === 'lab');

// משימות שהסדר ביניהן חשוב: אותה קטגוריה (לפי סדר הרשימה), או חלקים של אותה מטלה.
// משימה שקבועה ליום מסוים (ביקור, תור) לא מעכבת את מה שאחריה
function seqKey(t) {
  if (t.notBefore && t.notBefore === t.deadline) return null;
  if (t.cat) return `cat:${t.cat}`;
  const m = t.course && /^(.*) \(\d+\/\d+\)$/.exec(t.title);
  return m ? `${t.course}:${m[1]}` : null;
}

// מחלק קבוצת משימות לימים, לפי קופת זמן אחת
function place(tasks, pool, days, load, flags) {
  const today = S.todayKey();
  const cap = (k) => dayCapacity(k, pool);
  // שיעור לא ישובץ ליום מוקדם יותר מהשיעור שלפניו באותו קורס (תרגול 2 לא לפני הרצאה 2)
  const chain = {};
  const seqs = {};
  // היום האחרון שבו שובצה משימה קודמת ברצף, אם יש כזו
  const prevDay = (t) => (seqs[seqKey(t)] || []).filter((x) => x.created < t.created)
    .reduce((a, x) => (x.day > a ? x.day : a), '');
  const put = (k, t) => {
    const sk = seqKey(t);
    if (sk) (seqs[sk] = seqs[sk] || []).push({ created: t.created, day: k });
    (days[k] = days[k] || []).push(t); load[k] = (load[k] || 0) + sizeMin(t);
    if (lessonSeq(t) !== null && (!chain[t.course] || k > chain[t.course])) chain[t.course] = k;
  };

  // משימות שהועברו ידנית ליום מסוים ("להעביר להיום/למחר") – נשארות בו, גם אם הוא מלא.
  // אם היום הזה עבר והמשימה לא בוצעה – היא חוזרת לשיבוץ האוטומטי.
  // ביום קליל נשאר רק הדחוף (דדליין אמיתי היום או מחר), ומה שהועבר להיום בכוונה אחרי שהיום הפך לקליל.
  const light = S.isLight(today);
  const tomorrow = S.addDays(today, 1);
  const urgent = (t) => light && isHard(t) && t.deadline >= today && t.deadline <= tomorrow
    && !(t.notBefore > today);
  const pinned = (t) => t.pinDay && t.pinDay >= today && (!light || t.pinDay > today || t.pinnedOn === today);
  tasks.filter((t) => !pinned(t) && urgent(t)).forEach((t) => put(today, t));
  tasks.filter(pinned).forEach((t) => {
    if (t.deadline && t.deadline < t.pinDay) flags[t.id] = 'late';
    put(t.pinDay, t);
  });

  // סדר השיבוץ: קודם דדליינים אמיתיים שעוד לפנינו (הגשות, משימות עם תאריך) – הם שומרים את המקום שלהם.
  // אחריהם הגשות ומשימות שהתאריך שלהן עבר, ובסוף שיעורים ולימוד. מה שהצטבר נפרש על הימים
  // הקרובים לפי הזמן הפנוי, ולא נערם על היום.
  const phase = (t) => {
    if (t.urgent && !t.deadline) return 0;
    if (isHard(t)) return t.deadline < today ? 1 : 0;
    return t.kind === 'hw' || t.kind === 'lab' ? 1 : 2; // הגשה בלי תאריך – כמו הגשה שעבר זמנה
  };
  const queue = tasks.filter((t) => !pinned(t) && !urgent(t));
  const lateLoad = {};
  const capLate = pool === 'study' && focusNow();
  [0, 1, 2].forEach((ph) => queue.filter((t) => phase(t) === ph).forEach((t) => {
    let start = t.notBefore && t.notBefore > today ? t.notBefore : today;
    const hold = heldUntil(t);
    if (hold && hold > start) start = hold;
    if (lessonSeq(t) !== null && chain[t.course] > start) start = chain[t.course];
    // משימה לא תופיע לפני מה שקודם לה. בלי דדליין – לפחות יום אחרי ("לעקוב אחרי תשובה" אחרי "לשלוח").
    // עם דדליין – אפשר באותו יום, ורק אם הדדליין לא נפגע
    const prev = prevDay(t);
    if (prev) {
      const from = t.cat && !t.deadline ? S.addDays(prev, 1) : prev;
      if (from > start && !(t.deadline && t.deadline >= start && from > t.deadline)) start = from;
    }
    const min = sizeMin(t);
    const overdue = !!t.deadline && t.deadline < today;
    if (overdue && isHard(t)) flags[t.id] = 'late';

    // ליעד "רך" (שיעור, קריאה) ולמה שכבר עבר אין גבול; הגשה ולימוד למבחן חייבים להיכנס לפני התאריך
    const strict = t.deadline && t.deadline >= start && (isHard(t) || t.kind === 'exam');
    const last = strict ? t.deadline : S.addDays(start, SPREAD_DAYS);

    // משימות של קטגוריה (כמו קורות חיים) בלי דדליין: לכל היותר אחת ביום, כדי לא להציף
    const sameCat = (x) => x.cat === t.cat && !x.deadline;
    const catFull = (k) => t.cat && !t.deadline && !t.urgent
      && ((days[k] || []).some(sameCat) || (k === today && doneOn(today).some(sameCat)));

    const late = capLate && phase(t) === 1;

    // היום הראשון שיש בו מספיק מקום
    for (let k = start; k <= last; k = S.addDays(k, 1)) {
      if (catFull(k)) continue;
      if (late && lateLoad[k] && lateLoad[k] + min > LATE_MINUTES) continue;
      const c = cap(k);
      const free = c - (load[k] || 0);
      if (c > 0 && (free >= min || (!load[k] && min > c))) {
        if (late) lateLoad[k] = (lateLoad[k] || 0) + min;
        put(k, t); return;
      }
    }

    // אין מספיק מקום לפני הדדליין: היום הכי פנוי (יחסית) עד הדדליין.
    // לימוד למבחן רחוק לא מעמיס על הימים הקרובים, שבהם סוגרים את מה שהצטבר
    const calm = S.addDays(today, CALM_DAYS);
    const from = strict && t.kind === 'exam' && calm > start && calm < last ? calm : start;
    let best = null;
    let bestRatio = Infinity;
    for (let k = from; k <= last; k = S.addDays(k, 1)) {
      const c = cap(k);
      if (!c) continue;
      const ratio = ((load[k] || 0) + min) / c;
      if (ratio < bestRatio) { bestRatio = ratio; best = k; }
    }
    if (strict) flags[t.id] = 'tight';
    put(best || start, t);
  }));
}

// מחזיר { days: {key: [task]}, load: {key: {study, reg}}, flags: {id: 'late'|'tight'} }
export function plan() {
  const by = (t) => t.deadline || (t.urgent ? S.todayKey() : '9999'); // דחוף בלי תאריך: ראשון בתור
  const open = S.getTasks().filter((t) => !t.done).sort((a, b) =>
    by(a).localeCompare(by(b)) || a.created - b.created);

  const days = {};
  const flags = {};
  const study = {};
  const reg = {};
  // מה שכבר בוצע היום תופס מהזמן של היום – אחרת כל סימון היה מושך עוד משימה ממחר
  const today = S.todayKey();
  doneOn(today).forEach((t) => { const p = isStudy(t) ? study : reg; p[today] = (p[today] || 0) + sizeMin(t); });
  place(open.filter(isStudy), 'study', days, study, flags);
  place(open.filter((t) => !isStudy(t)), 'reg', days, reg, flags);

  const load = {};
  new Set([...Object.keys(days), today]).forEach((k) => { load[k] = { study: study[k] || 0, reg: reg[k] || 0 }; });
  Object.keys(days).forEach((k) => { days[k] = orderDay(days[k], k); });

  trackSlots(days);
  return { days, load, flags };
}

// "נדחה": זוכרים באיזה יום משימה הופיעה כמשימה של היום. אם היום עבר והיא לא בוצעה –
// היא עוברת הלאה עם סימון כתום. (אם היא זזה ממחר עוד באותו יום – לא נחשב דחייה)
function trackSlots(days) {
  const today = S.todayKey();
  const todayIds = new Set((days[today] || []).map((t) => t.id));
  const patches = [];
  Object.values(days).flat().forEach((t) => {
    if (todayIds.has(t.id) && !t.slotDay) patches.push([t.id, today]);
    else if (!todayIds.has(t.id) && t.slotDay === today) patches.push([t.id, null]);
  });
  S.setSlotDays(patches);
}

export const rolledFrom = (t) => (!t.done && t.slotDay && t.slotDay < S.todayKey() ? t.slotDay : null);

export function doneOn(key) {
  return S.getTasks().filter((t) => t.done && t.doneOn === key);
}
