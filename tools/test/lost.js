// Телефон отобрал у страницы видеопамять или усыпил её: node lost.js [мигнуло|надолго|подписи|фон|нет|срыв]; без слова — всё подряд.
// После любого сбоя на карте должны быть подписи: сначала на плане, потом снова в 3D. Сценарии независимы, их можно запускать одновременно.
const { BASE, shot, open, sleep } = require('./common');
(async () => {
  const only = process.argv[2]; let bad = 0;
  const say = (name, ok, info) => { if (!ok) bad++; console.log((ok ? '✓ ' : '✗ ') + name + ' — ' + JSON.stringify(info)); };
  const scene = async (name, f, pre, args) => {
    if (only && only !== name) return; console.log('— ' + name); const { b, p } = await open(args, true); await p.setViewport({ width: 390, height: 780, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); if (pre) await p.evaluateOnNewDocument(pre);
    await p.goto(BASE + '/index.html#map', { waitUntil: 'load' }); let n = 0, last = -1; await until(p, q => { n = q.labels > 2 && q.ink === last ? n + 1 : 0; last = q.ink; return n > 4; }, 20000); await f(p, b); await b.close();   /* подписи проявились, карта успокоилась */
  };
  /* что на карте: слой, сколько подписей и сколько точек закрашено на холсте подписей */
  const look = p => p.evaluate(() => { const d = AG.map.debug(), c = document.querySelector('#map'), x = document.createElement('canvas'); x.width = c.width / 2; x.height = c.height / 2; const g = x.getContext('2d', { willReadFrequently: true }); g.drawImage(c, 0, 0, x.width, x.height); const a = g.getImageData(0, 0, x.width, x.height).data; let n = 0; for (let i = 3; i < a.length; i += 4) if (a[i] > 60) n++; return { layer: d.layer, down: d.down, labels: d.shown.length, ink: n, view: Object.values(d.view).map(v => +v.toPrecision(5)).join(' '), log: (JSON.parse(localStorage.getItem('angkor.log')) || []).map(e => e.w + ': ' + e.m) }; });
  const until = async (p, f, ms) => { let q = null; for (const t = Date.now(); Date.now() - t < ms; await sleep(200)) { q = await look(p).catch(() => null); if (q && f(q)) return Object.assign(q, { ms: Date.now() - t }); } return Object.assign(q || {}, { late: true }); };
  /* нарисована ли земля под подписями: сколько разных цветов на снимке экрана */
  const colors = async p => p.evaluate(async s => { const im = new Image(); im.src = 'data:image/png;base64,' + s; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0); const d = g.getImageData(0, 60, im.width, im.height - 160).data, set = new Set(); for (let i = 0; i < d.length; i += 4) set.add(d[i] << 16 | d[i + 1] << 8 | d[i + 2]); return set.size; }, await p.screenshot({ encoding: 'base64' }));
  const crash = async (b, ms) => { const c = await b.target().createCDPSession(); for (const t = Date.now(); ;) { await c.send('Browser.crashGpuProcess').catch(() => {}); if (Date.now() - t >= ms) return; await sleep(60); } };
  const good = (q, was) => !q.late && q.layer === '3d' && !q.down && q.labels > 2 && q.ink > was.ink * 0.7 && q.view === was.view;

  await scene('мигнуло', async (p, b) => {
    const was = await look(p), c0 = await colors(p); await crash(b, 0); await sleep(300); let q = await until(p, q => good(q, was), 9000); await sleep(1500); q = await look(p); const c = await colors(p); say('видеокарта отвалилась на миг: 3D и подписи вернулись', good(q, was) && c > c0 * 0.5, { ...q, цветов: c0 + ' → ' + c });
  });
  await scene('надолго', async (p, b) => {
    const down = crash(b, 4500); await sleep(3800); let q = await look(p); say('видеокарта падает четыре секунды подряд: вместо 3D план с подписями', q.layer === 'plan' && q.labels > 2, q); await down; await sleep(2500); q = await look(p); say('успокоилась: подписи на экране', q.labels > 2 && q.ink > 1000, q); await p.screenshot({ path: shot('lost.png') });
  });
  /* После такого Chrome минуты две не даёт WebGL, поэтому возвращение 3D проверяем отдельно: контекст потерян, а новый шесть секунд не выдают */
  await scene('надолго', async p => {
    const was = await look(p), c0 = await colors(p); await p.evaluate(() => { const g = HTMLCanvasElement.prototype.getContext, t = Date.now() + 6000; document.querySelector('#gl').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(); HTMLCanvasElement.prototype.getContext = function (k, o) { return /webgl/.test(k) && Date.now() < t ? null : g.call(this, k, o); }; });
    await sleep(3000); let q = await look(p); say('видеокарту не отдают: план с подписями', q.layer === 'plan' && q.labels > 2, q); q = await until(p, q => good(q, was), 15000); await sleep(1500); const c = await colors(p); say('отдали: снова 3D, вид прежний', good(q, was) && c > c0 * 0.5, { ...q, было: was.view, цветов: c0 + ' → ' + c });
  });
  await scene('подписи', async p => {
    const was = await look(p); let empty = 1; for (let i = 0; i < 8 && empty; i++) { await p.evaluate(() => { const c = document.querySelector('#map'); c.width = c.width; }); await sleep(400); empty = (await look(p)).ink; }   /* последний запоздавший кадр мог всё вернуть сам */
    await p.evaluate(() => document.querySelector('#map').dispatchEvent(new Event('contextrestored'))); await sleep(400); let q = await look(p); say('холст подписей вернули пустым: подписи нарисованы заново', !empty && q.ink > was.ink * 0.7, { было: was.ink, пропало: empty, стало: q.ink });
    await p.evaluate(() => { const g = document.querySelector('#map').getContext('2d'); let n = 0; window.__lost = true; g.isContextLost = () => window.__lost; AG.map.redraw(); setTimeout(() => { window.__lost = false; }, 2000); const c = document.querySelector('#map'); c.width = c.width; }); await sleep(3500); q = await look(p); say('холст отобрали на 2 секунды и вернули молча: тоже', q.ink > was.ink * 0.7, { было: was.ink, стало: q.ink });
  });
  await scene('фон', async (p, b) => {
    const was = await look(p), w = await b.newPage(); await w.goto('about:blank'); await w.bringToFront(); await sleep(400); const hid = await p.evaluate(() => document.hidden), blank = () => p.evaluate(() => ['#map', '#gl'].forEach(s => { const c = document.querySelector(s); c.width = c.width; })); await blank();
    await p.bringToFront(); let q = await until(p, q => good(q, was), 6000); await sleep(1700); say('вернулся в приложение, а холсты пустые: карта нарисована заново', hid && good(q, was) && await colors(p) > 500, { скрывалась: hid, ...q, цветов: await colors(p) });
    await p.evaluate(() => document.querySelector('#gl').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()); await w.bringToFront(); await sleep(300); await p.bringToFront(); q = await until(p, q => good(q, was), 12000); await sleep(800); say('видеокарту отобрали в фоне и не вернули: 3D заведено заново', good(q, was) && await colors(p) > 500, { ...q, цветов: await colors(p) });
  });
  await scene('нет', async p => {
    let q = await look(p); say('браузер без WebGL2: план с подписями', q.layer === 'plan' && q.labels > 2 && q.ink > 1000, q); const tries = await p.evaluate(() => window.__asked); await sleep(12000); q = await p.evaluate(() => [window.__asked, document.querySelector('#z-layer').hidden, AG.failed]); say('3D пробуем завести ещё несколько раз, кнопки «3D» нет', q[0] > tries && q[0] < 9 && q[1] && !q[2].length, { проб: q[0], кнопкаСпрятана: q[1] });
  }, 'window.__asked=0;const g=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,o){if(/webgl/.test(t)){window.__asked++;return null}return g.call(this,t,o)}');
  await scene('срыв', async p => {
    const was = await look(p); await p.evaluate(() => { const f = WebGL2RenderingContext.prototype.drawElements; let left = 1; WebGL2RenderingContext.prototype.drawElements = function () { if (left) { left--; throw new Error('проба'); } return f.apply(this, arguments); }; AG.map.redraw(); }); await sleep(600); let q = await look(p); say('ошибка в 3D-сцене: сразу план с подписями, ошибка записана', q.layer === 'plan' && q.labels > 2 && q.log.some(m => /проба/.test(m)), q);
    q = await until(p, q => good(q, was), 9000); say('через несколько секунд снова 3D с того же места', good(q, was), q);
  });
  console.log(bad ? 'ОШИБОК: ' + bad : 'всё в порядке'); process.exit(bad ? 1 : 0);
})();
