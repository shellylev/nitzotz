// הגדרות התוכן של האפליקציה – כאן משנים רשימות ויעדים. (רשימת הסאדהנה כאן היא ברירת המחדל; עורכים אותה מתוך ההגדרות)

export const APP_NAME = 'ניצוץ';
// מספר גרסה – מוצג בהגדרות. לעדכן יחד עם CACHE ב-sw.js
export const APP_VERSION = 32;

export const SADHANA = [
  { id: 'om', name: 'אום' },
  { id: 'nabhi', name: 'נאבי דיהן' },
  { id: 'shakti', name: "שאקטי שאנצ'ר" },
  { id: 'ambuj', name: "אמבוג' מודרה" },
  { id: 'surya', name: 'ברכת השמש' },
  { id: 'shivaya', name: 'מנטרת אום נמהה שיווהיי' },
  { id: 'ganapati', name: 'מנטרת אום גם גנפטיי נמהה' },
];

// יעד שבועי: בכמה ימים בשבוע עושים לפחות תרגול אחד (יעד שבועי במקום רצף שנשבר)
export const SADHANA_WEEKLY_GOAL = 5;

// משימות שחוזרות: אחרי שסומנו, נחות restDays ימים (❄️) ואז חוזרות.
// הסימונים נשמרים ב-day.pet לפי id, אז לא לשנות id קיים
export const PET = {
  name: 'מייפל', icon: '🐾', restDays: 2, // בערך פעמיים בשבוע
  items: [
    { id: 'ears', name: 'לנקות את האוזניים', icon: '👂' },
    { id: 'bowls', name: 'לשטוף את כלי האוכל', icon: '🥣' },
  ],
};
export const PLANTS = {
  name: 'עציצים', icon: '🪴', restDays: 6, // פעם בשבוע
  items: [
    { id: 'plants-bedroom', name: 'חדר שינה', icon: '🛏️' },
    { id: 'plants-living', name: 'סלון', icon: '🛋️' },
    { id: 'plants-office', name: 'חדר עבודה', icon: '💻' },
    { id: 'plants-kitchen', name: 'מטבח', icon: '🍳' },
    { id: 'plants-bath', name: 'מקלחת שירותים', icon: '🚿' },
    { id: 'plants-balcony', name: 'מרפסת', icon: '🌿' },
  ],
};
export const WEEKLY = { name: 'משימות שבועיות', icon: '🔁', groups: [PET, PLANTS] };

export const VITAMIN_SLOTS = [
  { id: 'morning', name: 'בוקר', icon: '🌅', fromHour: 0, items: [
    { id: 'iron', name: 'ברזל', everyOtherDay: true },
    { id: 'b12', name: 'B12' },
    { id: 'creatine', name: 'קריאטין' },
  ]},
  { id: 'noon', name: 'צהריים', icon: '☀️', fromHour: 11, items: [
    { id: 'vitD', name: 'ויטמין D' },
    { id: 'omega3', name: 'אומגה 3' },
    { id: 'magMalate', name: 'מגנזיום מאלאט' },
  ]},
  { id: 'night', name: 'לילה', icon: '🌙', fromHour: 18, items: [
    { id: 'magGly', name: 'מגנזיום גליצינאט' },
  ]},
];

// מצב "שגרה שונה" (אצל אמא, טיול, יום עמוס): יום מלא = מינימום קטן ושלם
export const LIGHT = {
  sadhanaMin: 1,
  waterCups: 4, // 4 כוסות של 250 = ליטר
};

// אחרי כמה ימים רצופים בלי רישום מופיע מסך "ברוכה השבה"
export const WELCOME_BACK_AFTER_DAYS = 2;

// ---- משימות ולו"ז חכם ----
export const TASK_SIZES = [
  { id: 's', name: 'קצרה', hint: '~15 דק׳', min: 15 },
  { id: 'm', name: 'בינונית', hint: '~45 דק׳', min: 45 },
  { id: 'l', name: 'ארוכה', hint: '~1.5 שעות', min: 90 },
];
// כמה דקות של משימות בכל יום (ראשון..שבת). שבת פנויה.
export const TASK_DAY_MINUTES = [120, 120, 120, 120, 120, 60, 0];

export const WATER = {
  goalMl: 1500,
  cupMl: 250,
  otherSizes: [150, 330, 500, 750],
  // שעות היום הפעילות – לחישוב "איפה אני אמורה להיות עכשיו"
  dayStartHour: 8,
  dayEndHour: 21,
};
