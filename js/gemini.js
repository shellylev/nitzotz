// הערכת ערכים תזונתיים מתיאור חופשי של ארוחה, דרך Gemini (שכבת חינם של Google).
// המפתח נשמר רק במכשיר, בנפרד מהנתונים – כדי שלא ייכנס לקבצי הגיבוי.

const KEY_STORE = 'nitzotz.gemini';
const MODEL_STORE = 'nitzotz.geminiModel'; // המודל האחרון שענה – מתחילים ממנו
const MODELS_STORE = 'nitzotz.geminiModels3'; // רשימת המודלים, מדורגת
const API = 'https://generativelanguage.googleapis.com/v1beta';

// ניקוי שאריות מגרסאות קודמות (יומן האבחון, דירוגים ישנים)
['nitzotz.geminiLog', 'nitzotz.geminiModels', 'nitzotz.geminiModels2'].forEach((k) => localStorage.removeItem(k));

export const getKey = () => localStorage.getItem(KEY_STORE) || '';
export const hasKey = () => !!getKey();
export function setKey(k) {
  if (k) localStorage.setItem(KEY_STORE, k.trim());
  else localStorage.removeItem(KEY_STORE);
  localStorage.removeItem(MODEL_STORE);
  localStorage.removeItem(MODELS_STORE);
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
    throw err;
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const err = new Error(`gemini ${res.status}`);
    err.status = res.status;
    try { err.detail = (await res.json())?.error?.message || ''; } catch (e) { /* ignore */ }
    throw err;
  }
  return res.json();
}

// ---- בחירת מודל ----
// מה שלמדנו מהאבחון (דצמבר 2026, שכבת חינם): Flash-Lite עונה תוך שנייה-שתיים,
// ה-Flash הרגיל לפעמים עמוס (503) או לא עונה, ו-2.5 כבר לא זמין לחשבונות חדשים.
// לכן: Flash-Lite החדש קודם, אחריו ה-Flash החדש, ואם מודל לא עונה – הבא בתור.
const MAX_TRIES = 3;

async function rankedModels() {
  try {
    const cached = JSON.parse(localStorage.getItem(MODELS_STORE));
    if (Array.isArray(cached) && cached.length) return cached;
  } catch (e) { /* ignore */ }
  let ranked = [];
  try {
    const { models = [] } = await call('models?pageSize=200');
    const usable = models.filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name);
    const ver = (n) => parseFloat((n.match(/gemini-([\d.]+)/) || [])[1] || 0);
    const desc = (a, b) => ver(b) - ver(a);
    const lite = usable.filter((n) => /^models\/gemini-[\d.]+-flash-lite$/.test(n)).sort(desc);
    const flash = usable.filter((n) => /^models\/gemini-[\d.]+-flash$/.test(n)).sort(desc);
    ranked = [...lite.slice(0, 1), ...flash.slice(0, 1), ...lite.slice(1), ...flash.slice(1)];
  } catch (e) {
    if ([400, 401, 403].includes(e.status)) throw e; // מפתח לא תקין
  }
  if (ranked.length) localStorage.setItem(MODELS_STORE, JSON.stringify(ranked));
  return ranked;
}

async function candidates() {
  const ranked = await rankedModels();
  const pref = localStorage.getItem(MODEL_STORE);
  const list = pref ? [pref, ...ranked.filter((m) => m !== pref)] : ranked;
  if (!list.length) throw Object.assign(new Error('no models'), { reason: 'network' });
  return list.slice(0, MAX_TRIES);
}

// מודלים "חושבים" לפני שהם עונים – להערכת ארוחה לא צריך את זה, וזה מאט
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
    // המודל לא מכיר את הגדרת המהירות – שולחים בלעדיה
    if (e.status === 400 && Object.keys(fast).length && /thinking/i.test(e.detail || '')) {
      return call(`${model}:generateContent`, body, timeoutMs);
    }
    throw e;
  }
}

// מנסה מודל אחרי מודל עד שאחד עונה, וזוכר את מי שענה
async function generate(body) {
  const list = await candidates();
  let last;
  for (let i = 0; i < list.length; i++) {
    const model = list[i];
    try {
      // בניסיון האחרון מחכים יותר – אולי המודל פשוט איטי
      const data = await sendTo(model, body, i === list.length - 1 ? 45000 : TIMEOUT_MS);
      localStorage.setItem(MODEL_STORE, model);
      return data;
    } catch (e) {
      last = e;
      if (e.reason === 'cancel' || [400, 401, 403].includes(e.status)) throw e;
      if (e.status === 404) { // המודל הוסר – לא לנסות אותו שוב
        if (localStorage.getItem(MODEL_STORE) === model) localStorage.removeItem(MODEL_STORE);
        localStorage.removeItem(MODELS_STORE);
      }
    }
  }
  throw last;
}

export async function testKey() {
  localStorage.removeItem(MODEL_STORE);
  localStorage.removeItem(MODELS_STORE);
  await generate({ contents: [{ role: 'user', parts: [{ text: 'ping' }] }], generationConfig: { maxOutputTokens: 20 } });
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

const INSTRUCTIONS = `את/ה עוזר/ת תזונה שמעריך/ה ערכים תזונתיים של ארוחות מתיאור חופשי בעברית.
המשתמשת טבעונית: הניחו תמיד גרסה טבעונית של כל מאכל (למשל "שניצל" = שניצל טבעוני/סויה, "חלב" = משקה צמחי).
פרקו את הארוחה לרכיבים. כשהכמות לא צוינה – הניחו מנה ביתית רגילה של אישה בוגרת.
אם כתוב שזה במסעדה או בחוץ – הניחו מנה גדולה יותר ויותר שמן.
החזירו לכל רכיב: שם קצר בעברית, תיאור מנה קצר בעברית (למשל "כוס", "2 כפות"), קלוריות, וגרמים של חלבון, פחמימות, שומן וסיבים.
מספרים שלמים או עם ספרה אחת אחרי הנקודה. בלי הסברים.`;

export async function estimateMeal(text) {
  const body = {
    systemInstruction: { parts: [{ text: INSTRUCTIONS }] },
    contents: [{ role: 'user', parts: [{ text }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.2 },
  };
  const data = await generate(body);
  const raw = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  const parsed = JSON.parse(raw);
  const num = (v) => Math.max(0, Math.round((Number(v) || 0) * 10) / 10);
  const items = (parsed.items || []).map((it) => ({
    name: String(it.name || '').slice(0, 60),
    portion: String(it.portion || '').slice(0, 40),
    kcal: Math.round(num(it.kcal)),
    protein: num(it.protein), carbs: num(it.carbs), fat: num(it.fat), fiber: num(it.fiber),
  }));
  if (!items.length) throw new Error('empty');
  return items;
}
