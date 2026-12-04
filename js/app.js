import { APP_NAME, SADHANA, SADHANA_WEEKLY_GOAL, VITAMIN_SLOTS, WATER, LIGHT, WELCOME_BACK_AFTER_DAYS } from './config.js';
import * as S from './store.js';

const ALL_VIT = VITAMIN_SLOTS.flatMap((s) => s.items);
const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const DAY_SHORT = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];

const ui = {
  view: 'today',
  key: S.todayKey(),
  weekKey: S.weekStart(S.todayKey()),
  settings: false,
  waterMore: false,
  welcome: null, // רשימת הימים שלא הוזנו, כשמוצג מסך "ברוכה השבה"
};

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

function dayStats(key) {
  const d = S.getDay(key);
  if (!d) return null;
  return {
    sad: SADHANA.filter((x) => d.sadhana[x.id]).length,
    vit: ALL_VIT.filter((x) => d.vitamins[x.id]).length,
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
  const missing = slot.items.filter((it) => !d.vitamins[it.id]);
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

  if (!SADHANA.some((x) => d.sadhana[x.id])) {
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
        יום מלא היום = תרגיל אחד מהסאדהנה, ויטמינים, וליטר מים. זה הכל, וזה מספיק 💜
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

  // vitamins
  const vitDone = ALL_VIT.filter((x) => d.vitamins[x.id]).length;
  const cur = currentSlotIndex();
  html += `<section class="card" id="vitamins"><h2>💊 ויטמינים ותוספים <span class="count">${vitDone}/${ALL_VIT.length}</span></h2>`;
  VITAMIN_SLOTS.forEach((slot, i) => {
    const allOn = slot.items.every((it) => d.vitamins[it.id]);
    html += `<div class="slot ${isToday && i === cur ? 'now' : ''}">
      <div class="slot-head">${slot.icon} ${slot.name}
        ${allOn ? '' : `<button class="btn-soft" data-action="slot-all" data-arg="${slot.id}">הכל ✓</button>`}
      </div>
      <div class="chips">${slot.items.map((it) =>
        `<button class="chip ${d.vitamins[it.id] ? 'on' : ''}" data-action="vit" data-arg="${it.id}">${it.name}</button>`).join('')}
      </div></div>`;
  });
  html += '</section>';

  // sadhana
  const sadDone = SADHANA.filter((x) => d.sadhana[x.id]).length;
  const weekN = sadhanaWeek(key);
  let dots = '';
  for (let i = 0; i < SADHANA_WEEKLY_GOAL; i++) dots += `<span class="dot ${i < weekN ? 'on' : ''}"></span>`;
  html += `
    <section class="card" id="sadhana">
      <h2>🌸 סאדהנה <span class="count">${sadDone}/${SADHANA.length}</span>
        ${sadDone < SADHANA.length ? '<button class="btn-soft" data-action="sad-all">הכל ✓</button>' : ''}</h2>
      ${light ? `<p class="muted" style="margin:-4px 0 10px">${sadDone >= LIGHT.sadhanaMin
        ? 'הסאדהנה של היום הושלמה 🌸 (כל תרגיל נוסף הוא בונוס)'
        : 'היום מספיק תרגיל אחד – איזה שבא לך 🌸'}</p>` : ''}
      <div class="practice">${SADHANA.map((x) => `
        <button class="practice-item ${d.sadhana[x.id] ? 'on' : ''}" data-action="sad" data-arg="${x.id}">
          <span class="box">${d.sadhana[x.id] ? '✓' : ''}</span>${x.name}
        </button>`).join('')}
      </div>
      <div class="weekly-goal">
        ${dots}
        <span class="muted">${weekN >= SADHANA_WEEKLY_GOAL
          ? 'יעד שבועי הושג! 🌟'
          : `השבוע: ${weekN} מתוך ${SADHANA_WEEKLY_GOAL} ימים`}</span>
      </div>
    </section>`;

  return html;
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
    ${row('🌸 סאדהנה', (s, k) => [S.isLight(k) ? Math.min(1, s.sad / LIGHT.sadhanaMin) : s.sad / SADHANA.length, s.sad || ''], 'var(--lav)')}
    ${row('💊 ויטמינים', (s) => [s.vit / ALL_VIT.length, s.vit || ''], 'var(--mint)')}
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
    SADHANA.map((x) => `<div class="rowname">${x.name}</div>` + keys.map((k) => {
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
  const vitPct = logged.length ? logged.reduce((a, s) => a + s.vit, 0) / (logged.length * ALL_VIT.length) : 0;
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

function renderSettings() {
  return `<div class="overlay" data-action="close-settings">
    <section class="card sheet" data-stop>
      <h2>⚙️ הגדרות</h2>
      <p class="muted">כרגע הנתונים נשמרים רק במכשיר הזה.</p>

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
      <div class="row" style="margin-top:16px"><button class="btn-main" data-action="close-settings">סגירה</button></div>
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
  root.innerHTML = `
    <div class="app">
      <header class="top">
        <div class="brand">${APP_NAME} <span>✨</span></div>
        <button class="icon-btn" data-action="open-settings" aria-label="הגדרות">⚙️</button>
      </header>
      ${ui.view === 'today' ? renderToday() : renderWeek()}
    </div>
    <nav class="tabs">
      <button class="tab ${ui.view === 'today' ? 'on' : ''}" data-action="tab" data-arg="today"><b>🌷</b>היום</button>
      <button class="tab ${ui.view === 'week' ? 'on' : ''}" data-action="tab" data-arg="week"><b>📅</b>השבוע</button>
    </nav>
    ${ui.settings ? renderSettings() : ''}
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
    case 'sad-all': S.setSadhana(key, SADHANA.map((x) => x.id), true); positive = true; break;
    case 'vit': positive = S.toggleVitamin(key, arg); break;
    case 'slot-all': {
      const slot = VITAMIN_SLOTS.find((s) => s.id === arg);
      S.setVitamins(key, slot.items.map((i) => i.id), true); positive = true; break;
    }
    case 'vit-all-day': S.setVitamins(key, ALL_VIT.map((i) => i.id), true); positive = true; break;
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
    case 'light-on': S.setLightMode(true); toast('יום קליל – רק המינימום 🧳'); break;
    case 'light-off': S.setLightMode(false); toast('חזרה לשגרה 🌷'); break;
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
    } else if (before.sad < SADHANA.length && after.sad === SADHANA.length) toast('כל הסאדהנה הושלמה! 🌸');
    if (before.vit < ALL_VIT.length && after.vit === ALL_VIT.length) toast('כל הוויטמינים נלקחו 💊✨');
    const goal = waterGoal(key);
    if (before.water < goal && after.water >= goal) toast('הגעת ליעד המים! 💧🎉');
  }
}

document.addEventListener('click', (ev) => {
  if (ev.target.closest('[data-stop]') && !ev.target.closest('[data-action]')) return;
  const el = ev.target.closest('[data-action]');
  if (!el || el.disabled) return;
  if (el.dataset.action === 'close-settings' && el.classList.contains('overlay') && ev.target !== el) return;
  act(el.dataset.action, el.dataset.arg, ev);
});

document.addEventListener('submit', (ev) => {
  if (ev.target.dataset.form !== 'water') return;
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
});

S.takeDailySnapshot();
checkWelcomeBack();
render();
