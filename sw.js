// 電波のない所でも開けるように、アプリの部品を端末に置いておく
const V = 'app-60a68e2ae7', PARTS = 'parts-61c72bd06d';
const SHELL = ["./", "index.html", "manifest.webmanifest", "LICENSES.txt", "js/app.js", "js/logic.js", "js/reader.js", "js/worker.js", "fonts/fonts.css", "fonts/gothic-400.woff2", "fonts/gothic-700.woff2", "fonts/dot.woff2", "fonts/pen.woff2", "icons/icon-192.png", "icons/apple-touch-icon.png"];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== PARTS).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // 大きな部品は一度受け取ったら使い回す。画面は新しいものを優先し、つながらなければ控えを使う
  if (/\/(models|lib)\//.test(u.pathname)) e.respondWith(caches.open(PARTS).then(async c => { const k = u.origin + u.pathname, hit = await c.match(k); if (hit) return hit; const r = await fetch(e.request); if (r.ok) c.put(k, r.clone()).catch(() => {}); return r; }));
  else e.respondWith(fetch(e.request).then(r => { if (r.ok) { const k = r.clone(); caches.open(V).then(c => c.put(e.request, k)).catch(() => {}); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./'))));
});
