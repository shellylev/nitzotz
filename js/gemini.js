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

// בקשה שנתקעת מתבטלת אחרי זמן קצוב, וגם אפשר לבטל ידנית (signal מבחוץ)
const TIMEOUT_MS = 30000;
let current = null;
export function cancel() { if (current) current.abort('cancel'); }

async function call(path, body) {
  const ctrl = new AbortController();
  current = ctrl;
  const timer = setTimeout(() => ctrl.abort('timeout'), TIMEOUT_MS);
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
      ? `⏱️ אין תשובה אחרי ${TIMEOUT_MS / 1000} שניות – בוטל`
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
    step(`❌ שגיאה מ-Google: ${detail || '(בלי פירוט)'}`);
    throw err;
  }
  return res.json();
}

// בוחרים לבד את מודל ה-Flash היציב החדש ביותר, כדי שהאפליקציה לא תישבר כשגוגל מחליפים גרסאות
async function pickModel() {
  const cached = localStorage.getItem(MODEL_STORE);
  if (cached) { step(`מודל (שמור מקודם): ${cached}`); return cached; }
  step('בוחרת מודל – מבקשת מ-Google את רשימת המודלים');
  let chosen = FALLBACK_MODEL;
  try {
    const { models = [] } = await call('models?pageSize=200');
    const usable = models.filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'));
    const ver = (n) => parseFloat((n.match(/gemini-([\d.]+)/) || [])[1] || 0);
    const stable = usable.filter((m) => /^models\/gemini-[\d.]+-flash$/.test(m.name));
    const loose = usable.filter((m) => /flash/.test(m.name) && !/preview|exp|image|tts|live|audio|thinking/.test(m.name));
    const list = (stable.length ? stable : loose).sort((a, b) => ver(b.name) - ver(a.name));
    step(`ברשימה ${models.length} מודלים, ${usable.length} מתאימים`);
    if (list.length) chosen = list[0].name;
  } catch (e) {
    if (e.status === 400 || e.status === 401 || e.status === 403) throw e; // מפתח לא תקין
  }
  step(`מודל שנבחר: ${chosen}`);
  localStorage.setItem(MODEL_STORE, chosen);
  return chosen;
}

export async function testKey() {
  startLog('בדיקת חיבור');
  localStorage.removeItem(MODEL_STORE);
  const model = await pickModel();
  await call(`${model}:generateContent`, {
    contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
    generationConfig: { maxOutputTokens: 5 },
  });
  step('✅ החיבור עובד');
  return model.replace('models/', '');
}

// מודלים מסדרה 2.5 "חושבים" לפני שהם עונים – לא צריך את זה להערכת ארוחה, וזה מאט מאוד
function speed(model) {
  return /gemini-2\.5-flash/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {};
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
  let model = await pickModel();
  const send = (m, fast) => call(`${m}:generateContent`,
    { ...body, generationConfig: { ...body.generationConfig, ...(fast ? speed(m) : {}) } });
  let data;
  try {
    data = await send(model, true);
  } catch (e) {
    if (e.status === 404) { // המודל הוסר – בוחרים מחדש פעם אחת
      localStorage.removeItem(MODEL_STORE);
      model = await pickModel();
      data = await send(model, true);
    } else if (e.status === 400 && Object.keys(speed(model)).length) {
      step('מנסה שוב בלי הגדרת המהירות');
      data = await send(model, false); // המודל לא מכיר את הגדרת המהירות – בלעדיה
    } else throw e;
  }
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
