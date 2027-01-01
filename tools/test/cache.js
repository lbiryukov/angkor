// Кэш сайта (sw.js) и сторож запуска (начало index.html): node cache.js [сеть|обновление|смесь|брак|файл|память]; без слова — всё подряд.
// Сервер поднимает сам (serve.js), python не нужен. Сценарии независимы, их можно запускать одновременно.
const { shot, open, sleep } = require('./common'), { start } = require('./serve');
(async () => {
  const only = process.argv[2], s = await start(), { b, p: blank } = await open(); let bad = 0, ctx = b.defaultBrowserContext(), log = [];
  const say = (name, ok, info) => { if (!ok) bad++; console.log((ok ? '✓ ' : '✗ ') + name + (info == null ? '' : ' — ' + (typeof info === 'string' ? info : JSON.stringify(info)))); };
  /* модель, рассказы и снимки к этим проверкам не относятся, пусть их «нет» */
  const net = m => f => (/^(audio|ort|photos)\/|\.(onnx|bin)$/.test(f) ? 503 : typeof m === 'function' ? m(f) : m), edit = code => ({ 'app.js': t => t.replace("'use strict';", "'use strict'; " + code) });
  const visit = async (hash, old) => {
    const p = old || await ctx.newPage(); if (!old) { await p.setViewport({ width: 390, height: 780, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await p.evaluateOnNewDocument('window.ANGKOR_SW = true'); } await p.bringToFront(); s.log.length = 0; p.t0 = Date.now();
    await p.goto(s.url + '/' + (hash || ''), { waitUntil: 'load', timeout: 40000 }).catch(e => say('страница открылась', false, e.message)); return p;
  };
  const ready = async (p, ms) => { try { await p.waitForFunction(() => window.AG && AG.ready && (AG.state.tab !== 'map' || AG.map.debug().shown.length > 2), { timeout: ms || 20000, polling: 100 }); return Date.now() - p.t0; } catch (e) { return 0; } };
  const look = p => p.evaluate(() => ({ set: window.AG ? AG.SET : 'нет AG', news: window.NEWS || 0, layer: window.AG && AG.ready ? AG.map.debug().layer : null, labels: window.AG && AG.ready ? AG.map.debug().shown.length : 0, failed: window.AG && AG.failed, toast: document.querySelector('#toast').hidden ? '' : document.querySelector('#toast-t').textContent, trouble: document.querySelector('#trouble').hidden ? '' : document.querySelector('#trouble-t').textContent }));
  const sets = p => p.evaluate(async () => { const out = []; for (const k of await caches.keys()) { const r = k.startsWith('angkor-set-') && await caches.match('__set', { cacheName: k }); if (r) out.push(await r.json()); } return out.sort((a, b) => b.n - a.n); });
  const until = async (f, ms) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(250)) { const r = await f().catch(() => null); if (r) return r; } return null; };
  const first = async () => { const p = await visit(); await ready(p); const list = await until(async () => { const l = await sets(p); return l.length && await p.evaluate(() => !!navigator.serviceWorker.controller) && l; }, 30000); return { p, set: list && list[0] }; };
  const toast = (p, ms) => until(async () => (await look(p)).toast, ms || 20000), press = async (p, sel) => { await p.bringToFront(); await p.evaluate(q => document.querySelector(q).click(), sel); };
  const scene = async (name, f) => { if (only && only !== name) return; console.log('— ' + name); ctx = await b.createBrowserContext(); s.mode = net('ok'); s.deploy({ 'app.js': t => t }, 5); await f(); await ctx.close(); };

  await scene('сеть', async () => {
    const asked = new Set(); const { p, set } = await first(); s.log.forEach(f => asked.add(f)); let q = await look(p);
    say('первое открытие: сайт из сети, набор скачан', q.set === null && !!set, { файлов: set && set.files.length, подписей: q.labels });
    say('в наборе всё, что просила страница', set && [...asked].every(f => f === 'sw.js' || f === 'index.html' || set.files.includes(f) || net('ok')(f) === 503), [...asked].filter(f => set && !set.files.includes(f) && net('ok')(f) !== 503 && f !== 'sw.js'));
    await p.close(); const asks = () => s.log.filter(f => f !== 'index.html' && set.files.includes(f));   /* за index.html ходит сам sw.js, когда ищет новую версию */
    for (const [name, mode] of [['сеть есть', 'ok'], ['сеть повисла', 'hang'], ['связи нет', 'off'], ['сервер отвечает 503', 503]]) {
      s.mode = net(mode); const w = await visit(), ms = await ready(w); q = await look(w);
      say(name + ': сайт открылся из набора', ms && q.set === set.v && q.layer === '3d' && !q.failed.length && !q.toast && !q.trouble && !asks().length, ms + ' мс, подписей ' + q.labels + ', из сети до запуска: ' + (asks().join() || 'ничего')); await w.close();
    }
  });

  await scene('обновление', async () => {
    const { p, set } = await first(); await p.close(); s.deploy(edit('window.NEWS = 1;'), 1);
    let w = await visit('#temples'); await ready(w); let q = await look(w); say('вышла новая версия: сначала открывается сохранённая', q.set === set.v && !q.news, q);
    say('потом предлагает обновиться', /новая версия/.test(await toast(w)), (await look(w)).toast); await w.screenshot({ path: shot('toast.png') }); q = (await sets(w)).length; say('прежний набор остаётся рядом', q === 2, q + ' набора');
    w.t0 = Date.now(); await press(w, '#toast-b'); await until(async () => (await look(w)).news, 15000); await ready(w); q = await look(w); say('«Обновить» открывает новую', q.news === 1 && q.set !== set.v && !q.toast && await w.evaluate(() => AG.state.tab === 'temples'), q); await w.close();
    s.deploy({}, 0.9); w = await visit(); await ready(w); const was = q.set; await sleep(9000); q = await look(w); const l = await sets(w); say('выкладка без перемен в файлах: молчит и запоминает её время', !q.toast && l[0].v === was && Date.now() - l[0].tag < 3600e3, { toast: q.toast, v: l[0].v });
    s.log.length = 0; await w.evaluate(() => navigator.serviceWorker.controller.postMessage('check')); await sleep(1500); say('повторная проверка — один запрос', s.log.join() === 'index.html', s.log.join());
    s.deploy(edit('window.NEWS = 2;'), 0.8); await w.evaluate(() => navigator.serviceWorker.controller.postMessage('check')); say('открытая страница узнаёт о новой версии при проверке', !!(await toast(w)), (await look(w)).toast); await press(w, '#toast-x'); say('крестик закрывает новость', !(await look(w)).toast); await w.close();
  });

  await scene('смесь', async () => {
    const { p, set } = await first(); await p.close(); s.deploy(edit('window.NEWS = 1;'), 0.01); s.old = ['mapview.js', 'data.js'];
    let w = await visit(); await ready(w); await sleep(12000); let q = await look(w), l = await sets(w); say('часть файлов ещё из прошлой выкладки: набор не берём', l.length === 1 && l[0].v === set.v && !q.toast, { наборов: l.length, toast: q.toast }); await w.close();
    s.old = []; w = await visit(); await ready(w); say('разошлась вся — предлагает обновиться', !!(await toast(w)), (await look(w)).toast); await w.close();
  });

  await scene('брак', async () => {
    const { p, set } = await first(); await p.close(); s.deploy(edit('throw new Error("брак");'), 1);
    let w = await visit(); await ready(w); await toast(w); await press(w, '#toast-b'); await sleep(1500); const back = await until(async () => { const q = await look(w); return q.set === set.v && q.labels > 2 && q; }, 30000), l = await sets(w);
    say('новая версия не запускается: сайт сам вернулся к прежней', !!back && !back.trouble, back || await look(w)); say('и запомнил, что та негодная', l.some(x => x.bad) && !l.find(x => x.v === set.v).bad, l.map(x => x.v + (x.bad ? ' негодный' : ''))); await w.close();
    w = await visit(); await ready(w); await sleep(9000); let q = await look(w); say('больше её не предлагает', q.set === set.v && !q.toast, q); await w.close();
    s.deploy(Object.assign(edit('window.NEWS = 3;')), 0.5); w = await visit(); await ready(w); await toast(w); await press(w, '#toast-b'); q = await until(async () => { const x = await look(w); return x.news === 3 && x.labels > 2 && x; }, 20000); say('исправленную берёт', !!q, q); await w.close();
  });

  await scene('файл', async () => {
    const fail = (f, times) => { let n = 0; s.mode = net(x => (x === f && n++ < times ? 503 : 'ok')); return () => n; }, fresh = async () => { await ctx.close(); ctx = await b.createBrowserContext(); };
    let n = fail('map3d.js', 1), w = await visit(); let q = await until(async () => { const x = await look(w); return x.layer === '3d' && x.labels > 2 && x; }, 20000); say('скрипт не пришёл с первого раза: страница открылась заново сама', !!q && n() > 1, q || await look(w)); await fresh();
    fail('map3d.js', 1e9); w = await visit(); q = await until(async () => { const x = await look(w); return x.labels > 2 && x; }, 30000); say('нет 3D-сцены: план с подписями', q && q.layer === 'plan' && !q.trouble, q || await look(w)); await fresh();
    fail('camera.js', 1e9); w = await visit(); q = await until(async () => { const x = await look(w); return x.toast && x.labels > 2 && x; }, 30000); say('нет камеры: карта работает, о камере сказано', !!q, q || await look(w)); await fresh();
    fail('app.js', 1e9); w = await visit(); q = await until(async () => { const x = await look(w); return /app\.js/.test(x.trouble) && x; }, 30000); say('нет ядра: сказано словами, есть кнопка', !!q, q || await look(w)); await w.screenshot({ path: shot('trouble.png') });
    s.mode = net('ok'); w.t0 = Date.now(); await press(w, '#trouble-b'); await sleep(500); say('«Повторить» открывает сайт, когда связь вернулась', !!(await ready(w)), await look(w)); await fresh();
    s.mode = net(f => (f === 'mapdata.js' ? 'hang' : 'ok')); w = await ctx.newPage(); await w.evaluateOnNewDocument('window.ANGKOR_SW = true'); w.goto(s.url + '/', { timeout: 60000 }).catch(() => {}); await sleep(13000); q = await w.evaluate(() => document.querySelector('#trouble').hidden).catch(() => 'нет страницы'); await sleep(4000); say('загрузка повисла: через 15 секунд об этом сказано', q === true && /медленная/.test((await look(w)).trouble), (await look(w)).trouble); s.close2 = 1;
  });

  await scene('память', async () => {
    const { p, set } = await first(); await p.evaluate(() => { AG.store.put('visited', 'bayon', 1); AG.store.put('notes', 'bayon', 'проба'); }); await sleep(800); await p.evaluate(() => { localStorage.clear(); }); await p.close();
    let w = await visit(); await ready(w); await sleep(600); let q = await w.evaluate(() => [Object.keys(AG.visited), AG.store.get('notes'), JSON.parse(localStorage.getItem('angkor.v1') || '{}').visited]); say('хранилище стёрто: отметки и заметки вернулись из копии', q[0].join() === 'bayon' && q[1].bayon === 'проба' && !!q[2].bayon, q);
    await w.evaluate(async v => { const c = await caches.open('angkor-set-' + v); for (const r of await c.keys()) if (/mapview\.js/.test(r.url)) await c.delete(r); }, set.v); await w.close();
    w = await visit(); say('из набора пропал файл: берём его из сети', !!(await ready(w)), await look(w)); await sleep(7000); q = await w.evaluate(async v => { const c = await caches.open('angkor-set-' + v); return (await c.keys()).filter(r => /mapview\.js/.test(r.url)).length; }, set.v); say('и кладём обратно в набор', q === 1, q); await w.close();
    s.mode = net(503); w = await visit(); say('после этого сайт снова открывается без сети', !!(await ready(w)), await look(w)); s.mode = net('ok');
    await w.evaluate(async () => { for (const k of await caches.keys()) await caches.delete(k); }); await w.close(); w = await visit(); say('кэш стёрт целиком: сайт открылся из сети', !!(await ready(w)), await look(w)); say('и снова сохранился', !!(await until(async () => (await sets(w)).length, 20000))); await w.close();
  });

  await b.close(); s.close(); console.log(bad ? 'ОШИБОК: ' + bad : 'всё в порядке'); process.exit(bad ? 1 : 0);
})();
