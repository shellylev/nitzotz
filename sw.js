// Service worker: קודם מנסה רשת (כדי לקבל עדכונים), ובלי רשת – מהזיכרון.
const CACHE = 'nitzotz-v31';
const SHELL = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'js/app.js', 'js/store.js', 'js/config.js', 'js/gemini.js', 'js/planner.js', 'js/sync.js', 'sheet-sync.gs',
  'icons/icon-180.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  // קבצי האפליקציה עצמה: תמיד לבדוק מול השרת (no-cache), כדי שעדכון יגיע מיד
  // ולא אחרי שהעותק הישן בזיכרון של הדפדפן יפוג (עד 10 דקות ב-GitHub Pages)
  const same = new URL(e.request.url).origin === location.origin;
  const req = same ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : e.request;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && new URL(e.request.url).origin === location.origin) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
