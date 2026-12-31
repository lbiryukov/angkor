/* Офлайн-кэш для самостоятельной версии (вне Claude). */
const CACHE = 'angkor-v8', MODEL = 'angkor-model-v1', AUDIO = 'angkor-audio-v1', PHOTOS = 'angkor-photos-v1';
const CORE = ['./', 'index.html', 'data.js', 'mapdata.js', 'audio.js', 'photos.js', 'app.js', 'models.js', 'map3d.js', 'mapview.js', 'relief.js', 'camera.js', 'photoview.js', 'model/head.json', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-180.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== MODEL && k !== AUDIO && k !== PHOTOS).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const fonts = /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname);
  if (u.origin !== location.origin && !fonts) return;
  /* большие неизменяемые файлы модели: сначала кэш */
  if (u.origin === location.origin && (/\/ort\//.test(u.pathname) || /\/model\/.*\.(onnx|bin)$/.test(u.pathname))) {
    e.respondWith(caches.open(MODEL).then(c => c.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }))));
    return;
  }
  /* записи рассказов: имя файла меняется вместе с текстом, поэтому тоже сначала кэш */
  if (u.origin === location.origin && /\/audio\/.*\.mp3$/.test(u.pathname)) {
    e.respondWith(caches.open(AUDIO).then(c => c.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }))));
    return;
  }
  /* фотографии: у другого снимка другое имя файла, поэтому и они сначала из кэша */
  if (u.origin === location.origin && /\/photos\/.*\.avif$/.test(u.pathname)) {
    e.respondWith(caches.open(PHOTOS).then(c => c.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }))));
    return;
  }
  /* свои файлы: сначала сеть, при неудаче кэш; шрифты: сначала кэш */
  e.respondWith((fonts ? caches.match(e.request) : Promise.resolve(null)).then(hit => hit || fetch(e.request).then(r => {
    if (r.ok || r.type === 'opaque') { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(m => m || caches.match('index.html')))));
});
