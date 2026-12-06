// לו"ז חכם: מחלק משימות פתוחות לימים לפי דדליין, גודל וכמה זמן יש בכל יום.
// התוכנית מחושבת מחדש בכל פתיחה – לכן משימה שלא בוצעה "עוברת" לבד ליום הבא, בלי אשמה.
import * as S from './store.js';
import { TASK_SIZES, TASK_DAY_MINUTES, TASK_LIGHT_MINUTES } from './config.js';

const HORIZON = 60; // כמה ימים קדימה מחפשים מקום למשימה בלי דדליין

export const sizeMin = (t) => (TASK_SIZES.find((s) => s.id === t.size) || TASK_SIZES[1]).min;

export function dayCapacity(key) {
  const custom = S.getSetting('taskDayMinutes', null);
  const cap = (custom || TASK_DAY_MINUTES)[S.fromKey(key).getDay()];
  if (key === S.todayKey() && S.isLight(key)) return Math.min(cap, TASK_LIGHT_MINUTES);
  return cap;
}

// מחזיר { days: {key: [task]}, flags: {id: 'late'|'tight'} }
export function plan() {
  const today = S.todayKey();
  const open = S.getTasks().filter((t) => !t.done).sort((a, b) =>
    (a.deadline || '9999').localeCompare(b.deadline || '9999') || a.created - b.created);

  const days = {};
  const load = {};
  const flags = {};
  const put = (k, t) => { (days[k] = days[k] || []).push(t); load[k] = (load[k] || 0) + sizeMin(t); };

  // משימות שהועברו ידנית ליום מסוים ("להעביר להיום/למחר") – נשארות בו, גם אם הוא מלא.
  // אם היום הזה עבר והמשימה לא בוצעה – היא חוזרת לשיבוץ האוטומטי.
  const pinned = (t) => t.pinDay && t.pinDay >= today;
  open.filter(pinned).forEach((t) => {
    if (t.deadline && t.deadline < t.pinDay) flags[t.id] = 'late';
    put(t.pinDay, t);
  });

  open.filter((t) => !pinned(t)).forEach((t) => {
    const start = t.notBefore && t.notBefore > today ? t.notBefore : today;
    const min = sizeMin(t);

    if (t.deadline && t.deadline < start) { // הדדליין כבר עבר – הכי מוקדם שאפשר
      flags[t.id] = 'late';
      put(start, t);
      return;
    }
    const last = t.deadline || S.addDays(start, HORIZON);

    // היום הראשון שיש בו מספיק מקום
    for (let k = start; k <= last; k = S.addDays(k, 1)) {
      const free = dayCapacity(k) - (load[k] || 0);
      if (free >= min || (dayCapacity(k) > 0 && !load[k] && min > dayCapacity(k))) { put(k, t); return; }
    }

    // אין מספיק מקום לפני הדדליין: היום הכי פנוי (יחסית) עד הדדליין
    let best = null;
    let bestRatio = Infinity;
    for (let k = start; k <= last; k = S.addDays(k, 1)) {
      const cap = dayCapacity(k);
      if (!cap) continue;
      const ratio = ((load[k] || 0) + min) / cap;
      if (ratio < bestRatio) { bestRatio = ratio; best = k; }
    }
    if (t.deadline) flags[t.id] = 'tight';
    put(best || start, t);
  });

  return { days, load, flags };
}

export function doneOn(key) {
  return S.getTasks().filter((t) => t.done && t.doneOn === key);
}
