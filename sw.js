// オフラインでも起動できるようにアプリ本体をキャッシュする。動画はここを通らない（IndexedDBから直接再生）。
const PREFIX = 'kura-shell-';
const CACHE = `${PREFIX}v2`;
const SHELL = [
  './',
  'index.html',
  'styles.css',
  'manifest.webmanifest',
  'js/app.js',
  'js/db.js',
  'js/player.js',
  'js/store.js',
  'js/ui.js',
  'icons/icon.svg',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      // 同じオリジンに他のアプリがあっても巻き込まないよう、KURA自身の旧キャッシュだけを消す
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (url.origin !== location.origin && !isFont) return;

  const store = (res) => {
    const copy = res.clone();
    e.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}));
    return res;
  };
  const cached = () => caches.open(CACHE).then((c) => c.match(req, { ignoreSearch: true }));

  // フォントは変わらないのでキャッシュ優先
  if (isFont) {
    e.respondWith(cached().then((hit) => hit || fetch(req).then(store)));
    return;
  }

  // アプリ本体はネットワーク優先（更新をすぐ反映）。つながらない・サーバーエラーのときは保存済みのものを使う
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) return store(res);
        return res.status >= 500 ? cached().then((hit) => hit || res) : res;
      })
      .catch(async () => {
        const hit = await cached();
        if (hit) return hit;
        // 画面遷移のときだけ index.html で代用する（JSやCSSにHTMLを返さない）
        if (req.mode === 'navigate') {
          const shell = await caches.open(CACHE).then((c) => c.match('index.html'));
          if (shell) return shell;
        }
        return Response.error();
      })
  );
});
