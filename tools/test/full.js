// Кнопка «во весь экран» на карте: node full.js [имя.png]
// Панелей браузера в эмуляторе нет, поэтому их место изображает высота окна: 631 px с панелями, 832 px без них (Galaxy S24 Ultra).
const { BASE, shot, open, sleep } = require('./common');
(async () => {
  const { b, p } = await open(); let bad = 0; const name = process.argv[2] || 'full.png';
  const say = (name, ok, info) => { if (!ok) bad++; console.log((ok ? '✓ ' : '✗ ') + name + ' — ' + JSON.stringify(info)); };
  const size = h => p.setViewport({ width: 384, height: h, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const now = () => p.evaluate(() => { const b = document.querySelector('#full-btn'), d = AG.map.debug(); return { full: document.fullscreenElement === document.documentElement, label: b.getAttribute('aria-label'), icon: [...b.querySelectorAll('path')].filter(x => getComputedStyle(x).display !== 'none').map(x => x.getAttribute('class')).join(), map: d.H, tabs: Math.round(document.querySelector('.tabs').getBoundingClientRect().bottom) }; });
  const isOff = s => !s.full && s.label === 'Во весь экран' && s.icon === 'out', isOn = s => s.full && s.label === 'Показать панели браузера' && s.icon === 'in';
  await size(631); await p.goto(BASE + '/index.html#map', { waitUntil: 'load' }); await sleep(2500);
  let s = await now(), v; const h0 = s.map; say('сначала панели на месте', isOff(s) && s.tabs === 631, s);
  await p.tap('#full-btn'); await sleep(300); await size(832); await sleep(1500); s = await now();
  say('касание открывает во весь экран', isOn(s), s); say('карта заняла место панелей', s.map - h0 === 201 && s.tabs === 832, h0 + ' → ' + s.map); await p.screenshot({ path: shot(name) });
  for (const t of ['temples', 'camera', 'timeline', 'day', 'map']) { await p.tap('[data-tab="' + t + '"]'); await sleep(200); v = await p.evaluate(() => !!document.fullscreenElement); say('вкладка ' + t + ': режим держится', v, v); }
  v = await p.evaluate(() => { AG.map.setKing({ name: 'Удаядитьяварман II и его брат', temples: ['baphuon', 'west-mebon'] }); const q = s => document.querySelector(s).getBoundingClientRect(), f = q('#full-btn'), k = q('#kingchip'), u = q('.mapui'); const r = { chip: k.width > 0, right: Math.round(f.left - k.right), below: Math.round(u.top - f.bottom) }; AG.map.setKing(null); return r; });
  say('кнопка не задевает плашку короля и остальные кнопки', v.right >= 0 && v.below >= 0, v);
  /* плашка «Что смотреть» слева сверху: рядом с кнопкой, а при подсвеченном короле — строкой ниже */
  const plates = () => p.evaluate(() => { const q = s => document.querySelector(s).getBoundingClientRect(), hit = (a, b) => a.width && b.width && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom, f = q('#full-btn'), k = q('#kingchip'), d = q('#ptchip'); return { shown: d.width > 0, king: k.width > 0, over: hit(d, f) || hit(d, k), top: Math.round(d.top) }; });
  const near = () => p.evaluate(() => { const m = AG.models.M.bayon.at; Object.assign(AG.map.debug().view, { cx: m[0], cy: m[1], z: 2.4, rot: 0, tilt: 50 }); AG.map.redraw(); });
  await sleep(1500);   /* карта долетает после прошлой проверки */
  await near(); await sleep(1200); v = await plates(); say('плашка «Что смотреть» не задевает кнопку', v.shown && !v.king && !v.over, v);
  await p.evaluate(() => AG.map.setKing({ name: 'Джаяварман VII', temples: ['bayon', 'ta-prohm', 'preah-khan'] })); await sleep(1500); await near(); await sleep(1200); v = await plates(); say('и плашку короля', v.shown && v.king && !v.over, v); await p.screenshot({ path: shot(name.replace(/\.png$/, '-chips.png')) }); await p.evaluate(() => AG.map.setKing(null)); await sleep(300);
  await p.tap('#full-btn'); await sleep(300); await size(631); await sleep(600); s = await now(); say('второе касание возвращает панели', isOff(s) && s.map === h0, s);
  await p.tap('#full-btn'); await sleep(300); await p.evaluate(() => document.exitFullscreen()); await sleep(300); s = await now(); say('после выхода жестом «назад» кнопка снова предлагает весь экран', isOff(s), s);
  await p.evaluate(() => { AG.map.setKing({ name: 'Джаяварман VII', temples: ['bayon', 'ta-prohm', 'preah-khan'] }); }); await sleep(1500); await p.screenshot({ path: shot(name.replace(/\.png$/, '-king.png')) });
  const seen = async code => { const q = await b.newPage(); await q.evaluateOnNewDocument(code); await q.goto(BASE + '/index.html#map', { waitUntil: 'load' }); const r = await q.evaluate(() => ({ hidden: document.querySelector('#full-btn').hidden, places: AG.T.length })); await q.close(); return r; };
  v = await seen("Object.defineProperty(Document.prototype,'fullscreenEnabled',{get:()=>undefined})"); say('браузер не умеет (iPhone): кнопки нет, страница работает', v.hidden && v.places > 0, v);
  v = await seen("const m=window.matchMedia.bind(window);window.matchMedia=q=>/standalone/.test(q)?{matches:true,addEventListener(){}}:m(q)"); say('открыто с домашнего экрана: кнопки нет', v.hidden && v.places > 0, v);
  console.log(bad ? 'Не прошло: ' + bad : 'Всё прошло'); await b.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('СБОЙ', e.message); process.exit(1); });
