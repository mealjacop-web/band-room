/* 베로메로 합주예약 — 설치용 서비스 워커
 * 앱 껍데기(HTML·CSS·JS·그림)만 기억해 두고, 늘 새 버전을 먼저 받아 온다(네트워크 우선).
 * 구글 시트 서버(script.google.com) 요청과 다른 사이트 요청은 건드리지 않는다. */
const CACHE = 'vm-shell-v1';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/api.js', 'js/cover.js', 'js/config.js',
  'manifest.webmanifest', 'assets/veromero.png', 'assets/veromero-dark.png', 'assets/icon-192.png', 'assets/mark.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then((m) => m || caches.match('index.html'))));
});
