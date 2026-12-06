// הערכת ערכים תזונתיים מתיאור חופשי של ארוחה, דרך Gemini (שכבת חינם של Google).
// המפתח נשמר רק במכשיר, בנפרד מהנתונים – כדי שלא ייכנס לקבצי הגיבוי.

const KEY_STORE = 'nitzotz.gemini';
const MODEL_STORE = 'nitzotz.geminiModel';
const API = 'https://generativelanguage.googleapis.com/v1beta';
const FALLBACK_MODEL = 'models/gemini-2.5-flash';

export const getKey = () => localStorage.getItem(KEY_STORE) || '';
export const hasKey = () => !!getKey();
export function setKey(k) {
  if (k) localStorage.setItem(KEY_STORE, k.trim());
  else localStorage.removeItem(KEY_STORE);
  localStorage.removeItem(MODEL_STORE);
  localStorage.removeItem('nitzotz.geminiModels2');
}

// ---- יומן אבחון: מה קרה בכל שלב של הבקשה האחרונה (בלי המפתח) ----
const LOG_STORE = 'nitzotz.geminiLog';
let log = null;
function startLog(title) {
  log = { at: new Date().toLocaleString('he-IL'), t0: Date.now(), steps: [] };
  step(title);
}
function step(msg) {
  if (!log) return;
  log.steps.push({ ms: Date.now() - log.t0, msg: String(msg).slice(0, 700) });
  try { localStorage.setItem(LOG_STORE, JSON.stringify(log)); } catch (e) { /* ignore */ }
}
export function lastLog() {
  try { return JSON.parse(localStorage.getItem(LOG_STORE)); } catch (e) { return null; }
}

// בקשה שנתקעת מתבטלת אחרי זמן קצוב, וגם אפשר לבטל ידנית
const TIMEOUT_MS = 20000;
let current = null;
export function cancel() { if (current) current.abort('cancel'); }

async function call(path, body, timeoutMs = TIMEOUT_MS) {
  const ctrl = new AbortController();
  current = ctrl;
  const timer = setTimeout(() => ctrl.abort('timeout'), timeoutMs);
  let res;
  step(`שולחת: ${body ? 'POST' : 'GET'} ${path}`);
  try {
    res = await fetch(`${API}/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-goog-api-key': getKey(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch (e) {
    const err = new Error('network');
    err.reason = ctrl.signal.aborted ? String(ctrl.signal.reason || 'timeout') : 'network';
    step(err.reason === 'cancel' ? '⛔ בוטל ידנית' : err.reason === 'timeout'
      ? `⏱️ אין תשובה אחרי ${timeoutMs / 1000} שניות`
      : `❌ שגיאת רשת: ${e.name}: ${e.message}`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
  step(`התקבלה תשובה: HTTP ${res.status}`);
  if (!res.ok) {
    const err = new Error(`gemini ${res.status}`);
    err.status = res.status;
    let detail = '';
    try { detail = (await res.json())?.error?.message || ''; } catch (e) { /* ignore */ }
    err.detail = detail;
    step(`❌ שגיאה מ-Google: ${detail || '(בלי פירוט)'}`);
    throw err;
  }
  return res.json();
}

// ---- בחירת מודל ----
// מדרגים לפי מהירות: 2.5 Flash (בלי "חשיבה") ו-Flash-Lite קודם, ורק אחריהם ה-Flash החדש ביותר.
// (באבחון: מודלי 3.x בשכבת החינם לא ענו גם אחרי 20 שניות.) אם מודל לא עונה בזמן –
// עוברים לבא בתור, וזוכרים את המודל שעבד כדי להתחיל ממנו בפעם הבאה.
const MODELS_STORE = 'nitzotz.geminiModels2'; // שם חדש = דירוג חדש גם למי שכבר שמר רשימה
const MAX_TRIES = 3;

async function rankedModels() {
  try {
    const cached = JSON.parse(localStorage.getItem(MODELS_STORE));
    if (Array.isArray(cached) && cached.length) return cached;
  } catch (e) { /* ignore */ }
  step('מבקשת מ-Google את רשימת המודלים');
  let ranked = [];
  try {
    const { models = [] } = await call('models?pageSize=200');
    const usable = models.filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name);
    const ver = (n) => parseFloat((n.match(/gemini-([\d.]+)/) || [])[1] || 0);
    const desc = (a, b) => ver(b) - ver(a);
    const flash = usable.filter((n) => /^models\/gemini-[\d.]+-flash$/.test(n)).sort(desc);
    const lite = usable.filter((n) => /^models\/gemini-[\d.]+-flash-lite$/.test(n)).sort(desc);
    const fast = usable.filter((n) => n === FALLBACK_MODEL);
    const others = flash.filter((n) => n !== FALLBACK_MODEL);
    ranked = [...fast, ...lite.slice(0, 1), ...others.slice(0, 1), ...lite.slice(1), ...others.slice(1)];
    step(`ברשימה ${models.length} מודלים; לפי הסדר: ${ranked.slice(0, 4).map((n) => n.replace('models/', '')).join(', ') || '(אין)'}`);
  } catch (e) {
    if ([400, 401, 403].includes(e.status)) throw e; // מפתח לא תקין
  }
  if (!ranked.includes(FALLBACK_MODEL)) ranked.unshift(FALLBACK_MODEL);
  localStorage.setItem(MODELS_STORE, JSON.stringify(ranked));
  return ranked;
}

async function candidates() {
  const ranked = await rankedModels();
  const pref = localStorage.getItem(MODEL_STORE);
  const list = pref ? [pref, ...ranked.filter((m) => m !== pref)] : ranked;
  return list.slice(0, MAX_TRIES);
}

// מודלים "חושבים" לפני שהם עונים – להערכת ארוחה לא צריך את זה, וזה מאט מאוד
function speed(model) {
  if (/gemini-2\.5/.test(model)) return { thinkingConfig: { thinkingBudget: 0 } };
  if (/gemini-([3-9]|\d\d)/.test(model)) return { thinkingConfig: { thinkingLevel: 'low' } };
  return {};
}

async function sendTo(model, body, timeoutMs) {
  const fast = speed(model);
  const withFast = { ...body, generationConfig: { ...(body.generationConfig || {}), ...fast } };
  try {
    return await call(`${model}:generateContent`, withFast, timeoutMs);
  } catch (e) {
    if (e.status === 400 && Object.keys(fast).length && /thinking/i.test(e.detail || '')) {
      step('המודל לא מכיר את הגדרת המהירות – שולחת בלעדיה');
      return call(`${model}:generateContent`, body, timeoutMs);
    }
    throw e;
  }
}

// מנסה מודל אחרי מודל עד שאחד עונה
async function generate(body) {
  const list = await candidates();
  let last;
  for (let i = 0; i < list.length; i++) {
    const model = list[i];
    step(`מודל: ${model.replace('models/', '')}${i ? ' (ניסיון חלופי)' : ''}`);
    try {
      // בניסיון האחרון מחכים יותר – אולי המודל פשוט איטי
      const data = await sendTo(model, body, i === list.length - 1 ? 45000 : TIMEOUT_MS);
      if (localStorage.getItem(MODEL_STORE) !== model) {
        localStorage.setItem(MODEL_STORE, model);
        step(`מעכשיו מתחילים מהמודל ${model.replace('models/', '')}`);
      }
      return data;
    } catch (e) {
      last = e;
      const fatal = e.reason === 'cancel' || [400, 401, 403].includes(e.status);
      if (fatal || i === list.length - 1) throw e;
      if (e.status === 404) localStorage.removeItem(MODELS_STORE); // הרשימה התיישנה
      step('עוברת למודל הבא');
    }
  }
  throw last;
}

export async function testKey() {
  startLog('בדיקת חיבור');
  localStorage.removeItem(MODEL_STORE);
  localStorage.removeItem(MODELS_STORE);
  await generate({ contents: [{ role: 'user', parts: [{ text: 'ping' }] }], generationConfig: { maxOutputTokens: 20 } });
  step('✅ החיבור עובד');
  return localStorage.getItem(MODEL_STORE).replace('models/', '');
}

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          portion: { type: 'STRING' },
          kcal: { type: 'NUMBER' },
          protein: { type: 'NUMBER' },
          carbs: { type: 'NUMBER' },
          fat: { type: 'NUMBER' },
          fiber: { type: 'NUMBER' },
        },
        required: ['name', 'portion', 'kcal', 'protein', 'carbs', 'fat', 'fiber'],
      },
    },
  },
  required: ['items'],
};

export const INSTRUCTIONS = `את/ה עוזר/ת תזונה שמעריך/ה ערכים תזונתיים של ארוחות מתיאור חופשי בעברית.
המשתמשת טבעונית: הניחו תמיד גרסה טבעונית של כל מאכל (למשל "שניצל" = שניצל טבעוני/סויה, "חלב" = משקה צמחי).
פרקו את הארוחה לרכיבים. כשהכמות לא צוינה – הניחו מנה ביתית רגילה של אישה בוגרת.
אם כתוב שזה במסעדה או בחוץ – הניחו מנה גדולה יותר ויותר שמן.
החזירו לכל רכיב: שם קצר בעברית, תיאור מנה קצר בעברית (למשל "כוס", "2 כפות"), קלוריות, וגרמים של חלבון, פחמימות, שומן וסיבים.
מספרים שלמים או עם ספרה אחת אחרי הנקודה. בלי הסברים.`;

export async function estimateMeal(text) {
  startLog(`הערכת ארוחה: "${text}"`);
  const body = {
    systemInstruction: { parts: [{ text: INSTRUCTIONS }] },
    contents: [{ role: 'user', parts: [{ text }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.2 },
  };
  const data = await generate(body);
  const cand = data?.candidates?.[0];
  const raw = cand?.content?.parts?.map((p) => p.text || '').join('') || '';
  step(`סיבת סיום: ${cand?.finishReason || '(אין)'}${data?.promptFeedback?.blockReason ? ` · נחסם: ${data.promptFeedback.blockReason}` : ''}`);
  step(`הטקסט שחזר מ-Gemini: ${raw || '(ריק)'}`);
  let parsed;
  try { parsed = JSON.parse(raw); } catch (e) {
    step(`❌ לא הצלחתי לקרוא את התשובה כ-JSON: ${e.message}`);
    throw new Error('parse');
  }
  const num = (v) => Math.max(0, Math.round((Number(v) || 0) * 10) / 10);
  const items = (parsed.items || []).map((it) => ({
    name: String(it.name || '').slice(0, 60),
    portion: String(it.portion || '').slice(0, 40),
    kcal: Math.round(num(it.kcal)),
    protein: num(it.protein), carbs: num(it.carbs), fat: num(it.fat), fiber: num(it.fiber),
  }));
  if (!items.length) { step('❌ התשובה לא כללה אף רכיב'); throw new Error('empty'); }
  step(`✅ פוענחו ${items.length} רכיבים, סה״כ ${items.reduce((a, i) => a + i.kcal, 0)} קק״ל`);
  return items;
}
