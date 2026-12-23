// Cache simple para que la app abra rápido y sin señal. Los datos los maneja Firestore.
const V = 'aseo-v6';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'store.js', 'planner.js', 'config.js', 'qrcode.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'vendor/firebase-app.js', 'vendor/firebase-firestore.js'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k))))); self.clients.claim(); });
// Red primero (para recibir actualizaciones), cache si no hay señal.
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(V).then((ca) => ca.put(e.request, c)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});

// Notificaciones push enviadas por el Worker.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Aseo e insumos', body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Aseo e insumos', {
    body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', tag: d.tag, data: { url: d.url || './' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    for (const c of cs) if ('focus' in c) return c.focus();
    return self.clients.openWindow(url);
  }));
});
