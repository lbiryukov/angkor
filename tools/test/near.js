// Метки «Что смотреть» и геопозиция: node near.js
// Правило владельца: метки видны, когда храм занял почти весь экран или ты рядом с ним. Точки берём из данных: стоим прямо у детали.
const { BASE, open, sleep, fakeGps } = require('./common');
(async () => {
  const { b, p } = await open(); let bad = 0;
  const say = (name, ok, info) => { if (!ok) bad++; console.log((ok ? '✓ ' : '✗ ') + name + ' — ' + JSON.stringify(info)); };
  await p.goto(BASE + '/index.html#map', { waitUntil: 'load' });
  const at = (id, title) => p.evaluate((id, title) => { const q = AG.byId[id].pts.find(q => (title ? q.t === title : q.s && !q.o)), M = window.ANGKOR_MAP || {}, O = M.origin || [103.859, 13.4412], K = M.k || [108271, 110574], g = q.s[0].g; return { t: q.t, lat: g[1] / K[1] + O[1], lon: g[0] / K[0] + O[0] }; }, id, title);
  /* новый читатель: телефон стоит в этой точке; без точки — геопозиция выключена. У каждого своё хранилище, иначе карта откроется там, где её закрыл прежний */
  const stand = async g => { const q = await (await b.createBrowserContext()).newPage(); await q.setViewport({ width: 390, height: 780, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await q.evaluateOnNewDocument(g ? fakeGps(g.lat, g.lon) : 'try{localStorage.clear()}catch(e){}'); await q.goto(BASE + '/index.html#map', { waitUntil: 'load' }); await sleep(1500); return q; };
  const pins = q => q.evaluate(() => { const d = AG.map.debug(), c = document.querySelector('#ptchip'); return { live: d.live ? d.live.id : null, pins: d.pins.length, chip: c.hidden ? '' : c.innerText.replace(/\n/g, '') }; });
  const look = async (q, id, z) => { await q.evaluate((id, z) => { const m = AG.models.M[id].at; Object.assign(AG.map.debug().view, { cx: m[0], cy: m[1], z, rot: 0, tilt: 45 }); AG.map.redraw(); }, id, z); await sleep(900); return pins(q); };
  let q = await stand(null), v = await look(q, 'bayon', 0.8);
  say('геопозиции нет, храм в четверть экрана: меток нет', !v.live && !v.pins, v);
  v = await look(q, 'bayon', 2.2); say('храм во весь экран: метки есть', v.live === 'bayon' && v.pins > 0, v); await q.close();
  q = await stand(await at('bayon', 'Рынок')); v = await look(q, 'bayon', 0.8); say('стою в Байоне: метки есть и при меньшем увеличении', v.live === 'bayon' && v.pins > 0, v);
  v = await look(q, 'bayon', 0.2); say('издали меток нет, даже если стою рядом', !v.live && !v.pins, v);
  v = await look(q, 'ta-prohm', 0.6); say('у других храмов для меня ничего не меняется', !v.live && !v.pins, v); await q.close();
  /* детали, которые лежат далеко от точки своего места: окраины Кох Кера, ров Ангкор-Тома, дамба барая */
  for (const [id, title] of [['koh-ker', 'Прасат Прам'], ['angkor-thom', 'Ров'], ['west-baray', 'Южная дамба']]) {
    const g = await at(id, title); q = await stand(g); v = await pins(q); const chip = v.chip.startsWith('Рядом: ' + g.t);
    await q.evaluate(() => document.querySelector('#z-me').click()); await sleep(3500); v = { ...(await pins(q)), chip: v.chip }; say('стою у детали «' + title + '»: плашка и метки', chip && v.live === id && v.pins > 0, v); await q.close();
  }
  /* плоский план кончается раньше дальних храмов: «моё место» переключает на 3D, а не уводит к краю плана */
  q = await stand(await at('beng-mealea')); await q.evaluate(() => AG.map.setLayer('plan', true)); await sleep(500); await q.evaluate(() => document.querySelector('#z-me').click()); await sleep(3500); v = { layer: await q.evaluate(() => AG.map.debug().layer), ...(await pins(q)) }; say('включён план, а я в Бенг Меалеа: храм и метки на экране', v.layer === '3d' && v.live === 'beng-mealea' && v.pins > 0, v); await q.close();
  for (const [name, lat, lon] of [['в Сием-Рипе', 13.356, 103.856], ['в другой стране', 48.857, 2.352]]) { q = await stand({ lat, lon }); v = await pins(q); say('я ' + name + ': ни плашки, ни меток', !v.live && !v.pins && !v.chip, v); await q.close(); }
  console.log(bad ? 'Не прошло: ' + bad : 'Всё прошло'); await b.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('СБОЙ', e.message); process.exit(1); });
