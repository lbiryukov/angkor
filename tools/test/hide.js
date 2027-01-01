// Кнопка «Скрыть посещённые»: node hide.js [список|карта|место]; без слова — всё подряд. Сценарии независимы.
// Список, 3D, плоский план, расписание, меню дня; что остаётся на виду: поиск, выбранное место, храмы короля, место, где ты стоишь.
const { BASE, open, sleep, fakeGps } = require('./common');
(async () => {
  const only = process.argv[2], { b } = await open(); let bad = 0, ctx = null;
  const say = (name, ok, info) => { if (!ok) bad++; console.log((ok ? '✓ ' : '✗ ') + name + ' — ' + JSON.stringify(info)); };
  const scene = async (name, f) => { if (only && only !== name) return; console.log('— ' + name); ctx = await b.createBrowserContext(); await f(); await ctx.close(); };
  const visit = async (hash, pre) => { const p = await ctx.newPage(); p.on('pageerror', e => say('ошибка на странице', false, String(e).slice(0, 200))); await p.setViewport({ width: 390, height: 780, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); if (pre) await p.evaluateOnNewDocument(pre); await p.goto(BASE + '/index.html' + (hash || ''), { waitUntil: 'load' }); await p.bringToFront(); await sleep(700); return p; };
  const press = (p, t, root) => p.evaluate((t, root) => { const e = [...document.querySelectorAll(root + ' button')].find(e => e.textContent.startsWith(t)); if (!e) throw new Error('нет кнопки ' + t); e.click(); }, t, root);
  const rest = p => p.evaluate(() => new Promise(ok => { const t = Date.now(), f = () => (!AG.map.debug().busy || Date.now() - t > 8000 ? setTimeout(ok, 900) : setTimeout(f, 100)); setTimeout(f, 100); }));
  const seen = p => p.evaluate(() => [...new Set(AG.map.debug().shown.flat())].sort()), rows = p => p.evaluate(() => [...document.querySelectorAll('#temples-root .trow .nm')].map(e => e.textContent));
  const mark = (p, ids) => p.evaluate(ids => { ids.forEach(id => AG.store.put('visited', id, Date.now())); AG.reread(); }, ids);

  await scene('список', async () => {
    let p = await visit('#temples'); await mark(p, ['angkor-wat', 'bayon']); let r = await rows(p); say('пока не просили, видно всё', r.length === 70 && r.includes('Байон'), r.length);
    await press(p, 'Скрыть посещённые', '#temples-root'); r = await rows(p); const t = await p.evaluate(() => [document.querySelector('.hide').textContent, document.querySelector('.group-h span').textContent, document.querySelector('#temples-root .eyebrow').textContent]); say('скрыты оба, счёт прежний', r.length === 68 && !r.includes('Байон') && !r.includes('Ангкор-Ват') && /^1 из /.test(t[1]) && /посещено 2/.test(t[2]), t);
    await p.type('#find', 'байон'); r = await rows(p); say('поиск находит и скрытое', r.includes('Байон'), r); await p.close();
    p = await visit('#temples'); r = await rows(p); say('выбор запомнился', r.length === 68, r.length); await p.evaluate(() => AG.openTemple('ta-keo')); await press(p, 'Был здесь', '#sheet'); await p.evaluate(() => AG.closeSheet()); r = await rows(p); say('отметил — место ушло из списка', r.length === 67 && !r.includes('Та Кео'), r.length);
    await p.evaluate(() => { ['bayon', 'ta-som'].forEach(id => AG.store.put('wish', id, 1)); AG.reread(); document.querySelector('#wish-only').click(); }); r = await rows(p); say('вместе с «только отмеченные» — звёздочки, до которых ещё не дошли', r.join() === 'Та Сом', r); await p.evaluate(() => document.querySelector('#wish-only').click());
    await press(p, 'Показать посещённые', '#temples-root'); r = await rows(p); say('показать обратно', r.length === 70, r.length);
    await p.evaluate(() => { AG.T.forEach(t => AG.store.put('visited', t.id, Date.now())); }); await press(p, 'Скрыть посещённые', '#temples-root'); const g = await p.evaluate(() => [...document.querySelectorAll('.group-h span')].map(e => e.textContent).join()); r = await rows(p); say('посещено всё: остаются районы со счётом', !r.length && g.split(',').length === 6, g);
    /* расписание */
    await p.evaluate(() => { AG.store.set('visited', {}); AG.store.set('hideSeen', false); AG.go('day'); }); const day = () => p.evaluate(() => [...document.querySelectorAll('.stop')].map(e => e.querySelector('.tm').textContent + ' ' + e.querySelector('.nm').textContent)); const was = await day(), ids = await p.evaluate(() => AG.D.routes[0].stops.filter(s => s.id).slice(1, 3).map(s => s.id)); await mark(p, ids); await press(p, 'Скрыть посещённые', '#seen-card'); const now = await day(), gone = was.filter(x => !now.includes(x)); say('в расписании нет посещённых, время остальных то же', gone.length === 2 && now.length === was.length - 2 && now.every(x => was.includes(x)) && await p.evaluate(() => /Скрыто посещённых остановок: 2/.test(document.querySelector('#day-root').textContent)), { скрыты: gone });
    await p.close();
  });

  await scene('карта', async () => {
    const p = await visit('#map'); await rest(p); const was = await seen(p), route = await p.evaluate(() => AG.D.routes[0].stops.map(s => s.id).filter(Boolean)), two = route.filter(id => was.includes(id)).slice(1, 3).concat('angkor-wat').filter((v, i, a) => a.indexOf(v) === i); await mark(p, two); await rest(p); let q = await seen(p); say('отмечены, но видны', two.every(id => q.includes(id)), two);
    await p.tap('#day-btn'); await sleep(150); await p.tap('#hide-seen'); await sleep(100); await p.evaluate(() => document.querySelector('#day-btn').click()); await rest(p); q = await seen(p); say('3D: скрыты и подписи, и модели, и номера', two.every(id => !q.includes(id)) && q.length > 3, { было: was.length, стало: q.length });
    await p.evaluate(id => AG.map.showOn(id), two[0]); await rest(p); q = await seen(p); say('выбрали скрытое — оно появилось', q.includes(two[0]), two[0]); await p.evaluate(() => AG.map.select(null)); await rest(p); q = await seen(p); say('закрыли карточку — скрылось, меток «Что смотреть» нет', !q.includes(two[0]) && !(await p.evaluate(() => AG.map.debug().pins.length)), q.length);
    await p.evaluate(id => AG.map.showDetails(id), two[0]); await rest(p); say('попросили «Что смотреть» — метки есть', await p.evaluate(() => AG.map.debug().pins.length) > 2, await p.evaluate(() => AG.map.debug().pins.length)); await p.evaluate(() => { AG.map.select(null); AG.state.det = null; document.querySelector('#z-fit').click(); }); await rest(p);
    await p.evaluate(() => AG.map.setKing({ name: 'Король', temples: ['angkor-wat', 'thommanon'] })); await rest(p); q = await seen(p); say('храмы короля видны все', q.includes('angkor-wat'), q); await p.evaluate(() => { AG.map.setKing(null); document.querySelector('#z-fit').click(); }); await rest(p);
    await p.evaluate(() => { AG.map.setLayer('plan'); }); await rest(p); q = await seen(p); say('план: скрыты', two.every(id => !q.includes(id)) && q.length > 3, q.length); await p.tap('#day-btn'); await sleep(150); await p.tap('#hide-seen'); await sleep(300); await p.evaluate(() => document.querySelector('#day-btn').click()); await rest(p); q = await seen(p); say('план: вернулись', two.every(id => q.includes(id)), q.length); await p.close();
  });

  await scene('место', async () => {
    const p = await visit('#temples', fakeGps(13.4413, 103.8589)); await sleep(500); await p.evaluate(() => AG.store.set('hideSeen', true)); await mark(p, ['bayon', 'ta-keo', 'angkor-thom']); await sleep(200); const r = await rows(p); say('стою в Байоне: он остаётся, остальные посещённые скрыты', r.includes('Байон') && !r.includes('Та Кео'), r.length);
    await p.evaluate(() => { AG.go('map'); AG.map.center(AG.pos(), 260); }); await rest(p); const q = await p.evaluate(() => AG.map.debug().pins.length); say('и его метки «Что смотреть» на карте', q > 2, q); await p.close();
  });
  await b.close(); console.log(bad ? 'ОШИБОК: ' + bad : 'всё в порядке'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('СБОЙ', e.message); process.exit(1); });
