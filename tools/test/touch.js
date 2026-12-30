// Жесты на карте настоящими касаниями: node touch.js [жесты|выбор|детали] [имя.png]; без слова — всё подряд. Три части независимы, их можно запускать одновременно.
// Жесты: сдвиг, приближение, поворот и наклон двумя пальцами, двойное касание, компас. Выбор: карточка на карте, описание, слои.
// Детали: когда видны метки «Что смотреть», карточка детали, слипшиеся метки, переход из описания и обратно.
const { BASE, shot, open, sleep } = require('./common');
(async () => {
  const only = ['жесты', 'выбор', 'детали'].includes(process.argv[2]) ? process.argv[2] : null, name = process.argv[only ? 3 : 2] || 'touch.png';
  const { b, p } = await open(); const cdp = await p.createCDPSession(); let bad = 0; await p.setViewport({ width: 390, height: 780, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await p.goto(BASE + '/index.html#map', { waitUntil: 'load' });
  const calm = () => p.waitForFunction(() => { const d = AG.map.debug(); return !d.busy && (!d.stats || d.stats.ready); }, { timeout: 90000, polling: 100 });
  const view = () => p.evaluate(() => { const d = AG.map.debug(); return Object.assign({ layer: d.layer }, d.view); });
  const top = await p.evaluate(() => document.querySelector('#map').getBoundingClientRect().top);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((q, i) => ({ x: q[0], y: q[1] + top, id: i })) });
  const move = async (from, path, n = 14) => { await touch('touchStart', from); for (let i = 1; i <= n; i++) { await touch('touchMove', path(i / n)); await sleep(16); } await sleep(120); await touch('touchEnd', []); await sleep(60); await calm(); };
  const tap = async (x, y, n = 1) => { for (let i = 0; i < n; i++) { await touch('touchStart', [[x, y]]); await sleep(30); await touch('touchEnd', []); await sleep(70); } await sleep(150); await calm(); };
  const line = (a, z) => t => a.map((q, k) => [q[0] + (z[k][0] - q[0]) * t, q[1] + (z[k][1] - q[1]) * t]);
  const under = (x, y) => p.evaluate((x, y) => { const d = AG.map.debug(), S = AG.scene; return S.unproject(S.camera(d.view, d.W, d.H), x, y); }, x, y);
  const onScreen = id => p.evaluate(id => { const d = AG.map.debug(), S = AG.scene, m = AG.models.M[id]; return S.project(S.camera(d.view, d.W, d.H), m.at[0], m.at[1], 0); }, id);
  const near = (a, z, e) => Math.abs(a - z) <= e, say = (name, ok, info) => { if (!ok) bad++; console.log((ok ? '✓ ' : '✗ ') + name + ' — ' + info); };
  await calm(); let v = await view(), w, g, q;
  say('слой по умолчанию', v.layer === '3d', v.layer);
  const button = async sel => { const r = await p.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, sel); return [r[0], r[1] - top]; };

  if (!only || only === 'жесты') {
  g = await under(200, 420); await move([[200, 420]], line([[200, 420]], [[120, 340]])); q = await under(120, 340); w = await view();
  say('сдвиг одним пальцем', Math.hypot(g[0] - q[0], g[1] - q[1]) * w.z < 14 && near(v.rot, w.rot, .01), 'точка под пальцем ушла на ' + (Math.hypot(g[0] - q[0], g[1] - q[1]) * w.z).toFixed(1) + ' px');

  v = await view(); g = await under(180, 380); await move([[150, 380], [210, 380]], line([[150, 380], [210, 380]], [[90, 380], [270, 380]])); w = await view(); q = await under(180, 380);
  say('разведение пальцев втрое', near(w.z / v.z, 2.75, .35) && near(w.rot, v.rot, .5) && near(w.tilt, v.tilt, .5), 'масштаб ×' + (w.z / v.z).toFixed(2) + ', середина ушла на ' + (Math.hypot(g[0] - q[0], g[1] - q[1]) * w.z).toFixed(1) + ' px');

  v = await view(); const arc = t => { const a = t * Math.PI / 3; return [[180 - 80 * Math.cos(a), 380 - 80 * Math.sin(a)], [180 + 80 * Math.cos(a), 380 + 80 * Math.sin(a)]]; };
  await move(arc(0), arc, 24); w = await view(); q = ((v.rot - w.rot + 540) % 360) - 180;
  say('поворот двумя пальцами на 60°', near(q, 60, 14) && near(w.z / v.z, 1, .06), 'карта повернулась на ' + q.toFixed(0) + '°');

  v = await view(); await move([[130, 480], [230, 480]], line([[130, 480], [230, 480]], [[130, 420], [230, 420]])); w = await view();
  say('наклон: два пальца вверх', w.tilt > v.tilt + 8 && near(w.z, v.z, v.z * .01) && near(w.rot, v.rot, .01), v.tilt.toFixed(0) + '° → ' + w.tilt.toFixed(0) + '°');
  v = w; await move([[130, 300], [230, 300]], line([[130, 300], [230, 300]], [[130, 440], [230, 440]])); w = await view();
  say('наклон: два пальца вниз', w.tilt < v.tilt - 20, v.tilt.toFixed(0) + '° → ' + w.tilt.toFixed(0) + '°');

  v = await view(); await tap(200, 300, 2); w = await view(); say('двойное касание', near(w.z / v.z, 2, .1), 'масштаб ×' + (w.z / v.z).toFixed(2));
  v = await view(); await touch('touchStart', [[150, 400]]); await touch('touchStart', [[150, 400], [240, 400]]); await sleep(60); await touch('touchEnd', [[150, 400]]); await sleep(20); await touch('touchEnd', []); await sleep(200); await calm(); w = await view(); say('касание двумя пальцами', near(w.z / v.z, .5, .05), 'масштаб ×' + (w.z / v.z).toFixed(2));

  q = await button('#z-north'); await move([q], line([q], [[q[0] - 60, q[1]]])); v = await view(); await tap(q[0], q[1]); await sleep(700); await calm(); w = await view();
  say('компас', near(w.rot, 0, .2), 'поворот ' + v.rot.toFixed(0) + '° → ' + w.rot.toFixed(0) + '°');
  }

  if (!only || only === 'выбор') {
  /* маршрут, где после Ангкор-Вата есть ещё остановка: какая именно, берём из данных */
  const next = await p.evaluate(() => { for (const r of AG.D.routes) { const s = r.stops.filter(q => q.id), i = s.findIndex(q => q.id === 'angkor-wat'); if (i >= 0 && s[i + 1]) { AG.map.setRoute(r.id); const t = AG.D.temples.find(q => q.id === s[i + 1].id); return { id: t.id, t: t.short || t.name }; } } });
  await p.evaluate(() => { const v = AG.map.debug().view; Object.assign(v, { cx: 400, cy: -1500, z: .09, rot: -18, tilt: 52 }); AG.map.redraw(); }); await sleep(500); await calm();
  q = await onScreen('angkor-wat'); await tap(q[0], q[1] - 8); await sleep(500); await calm();
  const card = () => p.evaluate(() => { const c = document.querySelector('#mapcard'); return c.hidden ? null : { t: c.querySelector('h3').textContent, h: Math.round(c.getBoundingClientRect().height) }; });
  g = await card(); say('касание храма открывает карточку', g && g.t === 'Ангкор-Ват', JSON.stringify(g)); await p.screenshot({ path: shot(name) });
  q = await onScreen('angkor-wat'); await tap(q[0], q[1] - 8); await sleep(450); g = await p.evaluate(() => { const o = AG.state.open; AG.closeSheet(); return o; }); say('второе касание того же храма открывает описание', g === 'angkor-wat', JSON.stringify(g)); await sleep(300);
  q = await button('#mapcard h3'); await move([q], line([q], [[q[0] - 90, q[1]]]), 6); await sleep(600); await calm(); g = await card(); say('карточка: в сторону — следующая остановка', g && g.t === next.t, JSON.stringify(g));
  q = await button('#mapcard .btn.primary'); await tap(q[0], q[1]); g = await p.evaluate(() => ({ open: AG.state.open, title: (document.querySelector('#sheet .title') || {}).textContent, txt: Math.round((document.querySelector('#sheet .txt') || document.body).getBoundingClientRect().top) }));
  say('«Описание» открывает полную карточку', g.open === next.id, JSON.stringify(g));
  await p.evaluate(() => AG.closeSheet()); await sleep(300); q = await button('#mapcard h3'); await move([q], line([q], [[q[0], q[1] + 60]]), 6); g = await card(); say('карточка: вниз — закрыть', !g, JSON.stringify(g)); await sleep(400);   /* кнопки плавно опускаются на место */

  q = await button('#z-layer'); await tap(q[0], q[1]); await sleep(900); await calm(); w = await view(); say('переключение на план', w.layer === 'plan' && w.rot === 0 && w.tilt === 0, JSON.stringify(w));
  q = await button('#z-layer'); await tap(q[0], q[1]); await sleep(900); await calm(); w = await view(); say('и обратно в 3D', w.layer === '3d' && w.tilt > 40, JSON.stringify(w));
  }
  if (!only || only === 'детали') {
  const map = () => p.evaluate(() => { const d = AG.map.debug(); return { z: d.view.z, live: d.live && d.live.id, chip: d.chip, pt: AG.state.pt, at: d.at, one: d.pins.filter(q => !Array.isArray(q[1])).length, many: d.pins.filter(q => Array.isArray(q[1])) }; });
  const put = async v => { await p.evaluate(v => { Object.assign(AG.map.debug().view, v); AG.map.redraw(); }, v); await sleep(400); await calm(); await sleep(150); };
  const at = await p.evaluate(() => AG.models.M.bayon.at), lone = () => p.evaluate(() => { const d = AG.map.debug(), q = d.at.find(q => q[1] >= 6 && q[1] < 21 && q[2] > 40 && q[2] < d.W - 80 && q[3] > 160 && q[3] < d.H - 80); return q && q.slice(1); });
  await put({ cx: at[0], cy: at[1], z: .7, rot: 0, tilt: 50 }); g = await map(); say('храм в четверть экрана: меток нет', !g.live && !g.one, JSON.stringify([g.z, g.live, g.one]));
  await put({ cx: at[0], cy: at[1] - 10, z: 2.4, rot: 0, tilt: 50 }); g = await map(); say('храм во весь экран: метки есть', g.live === 'bayon' && g.one >= 12, JSON.stringify([g.z, g.live, g.one, g.many])); await p.screenshot({ path: shot(name.replace('.png', '-pins.png')) });
  const [n, px, py] = await lone(); await tap(px, py); await sleep(500); await calm(); g = await map(); w = await p.evaluate(() => document.querySelector('#mapcard h3').textContent); say('касание метки открывает деталь', g.pt && g.pt.id === 'bayon' && g.pt.n === n, JSON.stringify(g.pt) + ' ' + w);
  q = await button('#mapcard h3 span'); await move([q], line([q], [[q[0] - 90, q[1]]]), 6); await sleep(600); await calm(); g = await map(); say('карточка: в сторону — следующая деталь', g.pt && g.pt.n === n + 1, JSON.stringify(g.pt)); await p.screenshot({ path: shot(name) });
  q = await button('#mapcard .btn'); await tap(q[0], q[1]); await sleep(300); g = await p.evaluate(() => { const e = document.querySelector('#sheet .pt.hit'), r = e && e.getBoundingClientRect(); return { open: AG.state.open, n: e && e.dataset.n, y: r && Math.round(r.top) }; }); say('«Описание» открывает карточку на этом пункте', g.open === 'bayon' && g.n === String(n + 1) && g.y > 0 && g.y < 500, JSON.stringify(g));
  /* свёрнутый пункт раскрывается касанием названия, и только тогда у него видна метка */
  const spot = (n, sel) => p.evaluate((n, sel) => { const e = document.querySelector('#sheet .pt[data-n="' + n + '"] ' + sel); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.width]; }, n, sel), shut = n => p.evaluate(n => document.querySelector('#sheet .pt[data-n="' + n + '"]').classList.contains('shut'), n);
  const m3 = await p.evaluate(hit => AG.byId.bayon.pts.findIndex((q, i) => q.r === 3 && i !== hit), n + 1); w = [await shut(m3), (await spot(m3, '.pin'))[2]]; q = await spot(m3, 'h4 button'); await tap(q[0], q[1] - top); await sleep(200); w.push(await shut(m3));
  await tap(q[0], q[1] - top); await sleep(200); w.push(await shut(m3)); q = await spot(m3, '.why'); await tap(q[0], q[1] - top); await sleep(200); w.push(await shut(m3));
  say('что можно пропустить, свёрнуто; касание названия раскрывает и сворачивает, касание причины раскрывает', w[0] && !w[1] && !w[2] && w[3] && !w[4], JSON.stringify([m3 + 1, ...w]));
  if (await shut(n)) { q = await spot(n, 'h4 button'); await tap(q[0], q[1] - top); await sleep(200); }
  q = await spot(n, '.pin'); await tap(q[0], q[1] - top); await sleep(700); await calm(); g = await map(); say('метка в описании ведёт на карту', g.pt && g.pt.n === n && await p.evaluate(() => !AG.state.open && AG.state.tab === 'map'), JSON.stringify(g.pt));
  q = await button('#mapcard h3 span'); await move([q], line([q], [[q[0], q[1] + 70]]), 6); await sleep(300); g = await map(); say('карточка: вниз — закрыть', !g.pt, JSON.stringify(g.pt)); await sleep(400);
  await put({ cx: at[0], cy: at[1] - 10, z: 2.2, rot: 0, tilt: 50 }); g = await map(); const pack = g.many.slice().sort((a, b) => b[1].length - a[1].length)[0]; if (pack) { q = await p.evaluate(k => { const q = AG.map.debug().at.find(q => Array.isArray(q[1]) && q[1].join() === k); return [q[2], q[3]]; }, pack[1].join()); await tap(q[0], q[1]); await sleep(700); await calm(); w = await map(); say('слипшиеся метки: касание приближает', w.z > g.z * 1.4 && w.live === 'bayon', JSON.stringify(pack[1].map(n => n + 1)) + ', масштаб ' + g.z.toFixed(1) + ' → ' + w.z.toFixed(1)); } else say('слипшиеся метки', false, 'не нашлись');
  /* высота карты с панелями браузера (Galaxy S24 Ultra) и телефон боком; самое длинное описание */
  const long = await p.evaluate(() => { let b = null; AG.T.forEach(t => t.pts.forEach((q, n) => { if (!q.o && (!b || q.d.length > b[2])) b = [t.id, n, q.d.length]; })); return b; });
  for (const [W, H, what, need] of [[384, 631, 'телефон с панелями браузера', 260], [780, 384, 'телефон боком', 90]]) {
    await p.setViewport({ width: W, height: H, deviceScaleFactor: 1, isMobile: true, hasTouch: true, isLandscape: W > H }); await sleep(400); await p.evaluate((id, n) => AG.map.showPt(id, n), long[0], long[1]); await sleep(900); await calm();
    g = await p.evaluate(() => {
      const box = e => { const r = e.getBoundingClientRect(); return r.width ? [r.left, r.top, r.right, r.bottom] : null; }, m = box(document.querySelector('#v-map')), c = box(document.querySelector('#mapcard')), d = AG.map.debug(), L = [c].concat([...document.querySelectorAll('#full-btn,.mapui button')].map(box)).filter(Boolean);
      const cross = L.filter((a, i) => L.some((b, j) => j > i && a[0] < b[2] - 1 && b[0] < a[2] - 1 && a[1] < b[3] - 1 && b[1] < a[3] - 1)).length, out = L.filter(a => a[1] < m[1] || a[3] > m[3]).length, q = AG.state.pt && d.at.find(q => q[0] === AG.state.pt.id && q[1] === AG.state.pt.n); return { free: Math.round(c[1] - m[1]), cross, out, pin: q ? Math.round(q[3]) : null, buttons: L.length - 1 };
    });
    say(what + ': карточка не закрывает карту, кнопки не налезают', g.free >= need && !g.cross && !g.out && g.pin > 0 && g.pin < g.free, JSON.stringify(g));
  }
  await p.setViewport({ width: 384, height: 631, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(900); await calm(); w = await map(); q = await button('#mapcard p'); await move([q], line([[q[0] + 45, q[1]]], [[q[0] - 45, q[1]]]), 6); await sleep(500); await calm(); g = await map(); say('свайп по тексту листает детали', g.pt && w.pt && g.pt.n === w.pt.n + 1, JSON.stringify([w.pt, g.pt]));
  }
  console.log(bad ? 'Не прошло: ' + bad : 'Всё прошло'); await b.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('СБОЙ', e.message); process.exit(1); });
