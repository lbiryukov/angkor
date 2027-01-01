/* Офлайн-кэш сайта. Внутри Claude его нет.
   Сайт открывается из набора: это index.html и всё, что он подключает, из одной выкладки. Сети при этом не ждём, поэтому повисшая связь и ответ «503» запуску не мешают.
   Новый набор скачивается в фоне целиком и только потом становится текущим: новая карта со старыми данными не встретится. Открытая страница остаётся на своём наборе —
   к адресам её скриптов приписан его номер, ?v=… Если страница с набором не запустилась, сайт возвращается к прежнему (сторож в начале index.html).
   Большие файлы (модель, рассказы, фотографии) лежат в отдельных кэшах и с сетью не сверяются: у нового содержания другое имя. */
'use strict';
const ROOT = new URL('./', self.location.href).href, SET = 'angkor-set-', CARD = '__set';
const BIG = [[/^ort\/|^model\/.*\.(onnx|bin)$/, 'angkor-model-v1'], [/^audio\/.*\.mp3$/, 'angkor-audio-v1'], [/^photos\/.*\.avif$/, 'angkor-photos-v1']];
const KEEP = BIG.map(b => b[1]).concat('angkor-state-v1');   /* последний — копия отметок и заметок, её ведёт app.js */
/* В набор идут скрипты и шрифты, названные в index.html, и эти файлы: их просят уже сами скрипты. Повторять список скриптов больше нигде не надо */
const EXTRA = ['model/head.json', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
const listed = html => [...new Set([...html.matchAll(/(?:src="|href="|url\()(\w[\w./-]*\.(?:js|css|woff2))/g)].map(m => m[1]).concat(EXTRA))];
const pinned = (html, v) => html.replace(/(<script src="\w[\w./-]*\.js)"/g, '$1?v=' + v + '"');
/* GitHub Pages ставит файлам одной выкладки почти одно время (Last-Modified), разброс — несколько секунд. По нему и видно, что файлы из одной выкладки */
const SAME = 30e3;

const wait = ms => new Promise(ok => setTimeout(ok, ms));
/* файл f из кэша name; undefined — его там нет или хранилище восемь секунд не отвечает */
const find = (name, f) => Promise.race([caches.match(ROOT + f, { cacheName: name }), wait(8000)]).catch(() => undefined);
const hex = async buf => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('');

/* ---------- наборы ---------- */
/* Карточка набора: v — номер, он же свёртка содержания; n — порядковый, у нового больше; tag — время выкладки, 0 — по серверу его не понять; files — что внутри; bad — страница с ним не запустилась.
   Записывается последней: нет карточки — набор не дописан и не годится. */
async function sets() {
  const out = []; for (const name of await caches.keys()) { const r = name.startsWith(SET) && await find(name, CARD); if (r) out.push(Object.assign(await r.json(), { name })); }
  return out.sort((a, b) => b.n - a.n);
}
const current = async () => (await sets()).find(s => !s.bad);
const sign = async s => (await caches.open(SET + s.v)).put(ROOT + CARD, new Response(JSON.stringify(s), { headers: { 'content-type': 'application/json' } }));

/* файл из сети, точно свежий и целиком. Медленную связь терпим, замершую — 45 секунд ни байта — бросаем и пробуем снова */
async function get(f, tries) {
  for (let i = 1; ; i++) {
    const stop = new AbortController(); let t = 0; const alive = () => { clearTimeout(t); t = setTimeout(() => stop.abort(), 45e3); };
    try {
      alive(); const r = await fetch(ROOT + f, { cache: 'no-cache', signal: stop.signal }), head = k => r.headers.get(k) || '';
      if (r.status === 404 && EXTRA.includes(f)) return null; if (!r.ok) throw new Error(f + ': ' + r.status);
      const parts = [], rd = r.body.getReader(); for (;;) { const x = await rd.read(); if (x.done) break; parts.push(x.value); alive(); }
      const body = await new Blob(parts).arrayBuffer(), tag = Date.parse(head('last-modified')) || 0, old = (/max-age=(\d+)/.exec(head('cache-control')) || [])[1] * 1e3 || 0;
      /* calm — прежних копий файла уже не встретить: дважды вышел срок, на который сервер разрешил их хранить */
      return { body, tag, sum: await hex(body), type: head('content-type'), calm: (Date.parse(head('date')) || Date.now()) - tag >= 2 * old };
    } catch (e) { if (i >= tries) throw e; await wait(1500 * i); } finally { clearTimeout(t); }
  }
}
/* по четыре сразу: в длинной очереди на слабой связи дальние файлы замирали бы */
const each = (list, f) => { const q = [...list]; return Promise.all([1, 2, 3, 4].map(async () => { try { while (q.length) await f(q.shift()); } catch (e) { q.length = 0; throw e; } })); };

/* все ли файлы набора на месте: телефон мог выключиться посреди записи */
const whole = async s => { const c = await caches.open(s.name), have = new Set((await c.keys()).map(q => q.url)); return s.files.every(f => have.has(ROOT + f)); };

/* Скачать набор, если вышла новая выкладка или из прежнего что-то пропало. Ничего нового — ничего не трогаем. again — скачать заново в любом случае. */
async function update(again) {
  const all = await sets(), was = all.find(s => !s.bad), torn = was && !await whole(was), page = await get('index.html', 2);
  if (!again && !torn && page.tag && all.some(s => s.tag >= page.tag)) return;
  const got = new Map([['index.html', page]]), html = new TextDecoder().decode(page.body);
  await each(listed(html), async f => {
    /* у шрифтов, как у фотографий, новое содержание — новое имя */
    const old = !again && was && f.startsWith('fonts/') && await find(was.name, f); if (!old) { const r = await get(f, 4); if (r) got.set(f, r); return; }
    const body = await old.arrayBuffer(); got.set(f, { body, sum: await hex(body), type: old.headers.get('content-type'), old: true });
  });
  const fresh = [...got].filter(q => !q[1].old), even = fresh.every(q => page.tag && Math.abs(q[1].tag - page.tag) <= SAME);
  /* Время разное: или выкладка ещё расходится по серверам, или сервер другой. Берём, только когда старых копий быть уже не может и за несколько секунд ничего не поменялось */
  if (!even) {
    if (!fresh.every(q => q[1].calm)) throw new Error('выкладка ещё расходится');
    await wait(4000); await each(fresh, async q => { const r = await get(q[0], 4); if (!r || r.sum !== q[1].sum) throw new Error('выкладка ещё идёт'); });
  }
  const v = (await hex(new TextEncoder().encode([...got].map(q => q[0] + ' ' + q[1].sum).sort().join('\n')))).slice(0, 10), s = { v, n: was ? was.n : 1, tag: even ? page.tag : 0, files: [...got.keys()] };
  if (!again && all.some(o => o.bad && o.v === v)) return;
  if (!again && !torn && was && was.v === v) return sign(s);   /* выкладка новая, а файлы сайта те же */
  const c = await caches.open(SET + v);
  await Promise.all([...got].map(q => c.put(ROOT + q[0], new Response(q[0] === 'index.html' ? pinned(html, v) : q[1].body, { headers: { 'content-type': q[1].type } }))));
  s.n = Math.max(0, ...all.map(o => o.n)) + 1; await sign(s);
  /* прежний набор оставляем: на нём могут стоять открытые страницы, и к нему возвращаемся, если новый не запустится */
  const prev = all.find(o => !o.bad && o.v !== v), keep = [SET + v, prev && prev.name]; for (const k of await caches.keys()) if (k.startsWith(SET) && !keep.includes(k)) await caches.delete(k);
  tell({ set: v });
}
const tell = async m => (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).forEach(w => { if (w.url.startsWith(ROOT)) w.postMessage(m); });
let busy = null;
function refresh(again) {
  if (busy && !again) return busy;
  const p = Promise.resolve(busy).catch(() => {}).then(() => update(again)).finally(() => { if (busy === p) busy = null; }); return busy = p;
}
/* страница с этим набором не запускается: возвращаемся к прежнему, а если его нет — скачиваем этот заново, вдруг он испортился в телефоне */
async function reject(v) {
  const good = (await sets()).filter(s => !s.bad), s = good.find(x => x.v === v); if (!s) return;
  if (good.length > 1) { s.bad = 1; return sign(s); }
  await refresh(true); await tell({ again: 1 });
}

/* ---------- жизнь ---------- */
/* без полного набора за дело не берёмся: пока его нет, страницу открывает прежний работник или сеть */
self.addEventListener('install', e => e.waitUntil(refresh().catch(async er => { if (!await current()) throw er; }).then(() => self.skipWaiting())));
/* чужие кэши не трогаем: на том же адресе живут и другие сайты */
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('angkor-') && !k.startsWith(SET) && !KEEP.includes(k)) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('message', e => {
  const m = e.data || {};
  if (m === 'check') e.waitUntil(refresh().catch(() => {}));
  if (m === 'again') e.waitUntil(refresh(true).catch(() => {}).then(() => tell({ again: 1 })));
  if (m.bad) e.waitUntil(reject(m.bad).catch(() => {}));
});

/* ---------- запросы ---------- */
async function stored(name, q) {
  const c = await caches.open(name).catch(() => null), hit = c && await c.match(q, { ignoreSearch: true }).catch(() => null); if (hit) return hit;
  const r = await fetch(q); if (c && r.status === 200) c.put(q, r.clone()).catch(() => {});   /* нет места — просто не сохранили */
  return r;
}
/* файл сайта: из своего набора v, иначе из текущего; нет ни там, ни там или хранилище не отвечает — из сети */
async function own(f, v, q) {
  const hit = v && await find(SET + v, f); if (hit) return hit;
  const s = await current().catch(() => null); return (s && await find(s.name, f)) || fetch(q);
}
self.addEventListener('fetch', e => {
  const q = e.request, u = new URL(q.url); if (q.method !== 'GET' || !u.href.startsWith(ROOT)) return;
  const f = u.href.slice(ROOT.length).replace(/[?#].*/, ''), big = BIG.find(b => b[0].test(f));
  if (big) return e.respondWith(stored(big[1], q));
  if (q.mode !== 'navigate') return e.respondWith(own(f, u.searchParams.get('v'), q));
  if (f && f !== 'index.html') return;
  e.respondWith(own('index.html', null, q));
  /* новую версию ищем, когда страница уже запустилась; если её обновили вручную — сразу */
  e.waitUntil(wait(q.cache === 'no-cache' ? 300 : 5000).then(() => refresh()).catch(() => {}));
});
