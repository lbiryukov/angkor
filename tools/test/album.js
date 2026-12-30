// Альбом моделей: node album.js <имя.png> [id,id,…|all] [поворот] [наклон] [--dark]
// Все модели из models.js на одном листе, чтобы проверить форму после правок. Пример: node album.js album.png bayon,ta-keo -30 60
const { BASE, shot, open, sleep } = require('./common');
(async () => {
  const a = process.argv.slice(2).filter(x => x !== '--dark'), dark = process.argv.includes('--dark');
  const { b, p } = await open(); await p.setViewport({ width: 1240, height: 900, deviceScaleFactor: 1 });
  if (dark) await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await p.goto(BASE + '/index.html#day', { waitUntil: 'load' }); await sleep(600);
  const r = await p.evaluate((list, rot, tilt) => {
    const all = Object.keys(AG.models.M), ids = !list || list === 'all' ? all : list.split(','), W = 206, H = 160, bad = [];
    document.body.textContent = ''; document.body.style.cssText = 'display:grid;grid-template-columns:repeat(6,206px);height:auto;overflow:auto';
    ids.forEach(id => { const c = document.createElement('canvas'), d = document.createElement('div'); c.width = W * 2; c.height = H * 2; c.style.cssText = 'width:' + W + 'px;height:' + H + 'px;display:block'; d.style.cssText = 'font-size:11px;text-align:center'; d.append(c, id); document.body.append(d); if (!AG.map.portrait(id, c, { rot, tilt })) bad.push(id); });
    return { моделей: ids.length, 'не нарисовались': bad, 'мест без своей модели': AG.T.filter(t => AG.models.M[t.id].plain).map(t => t.id) };
  }, a[1], a[2] === undefined ? -28 : +a[2], +(a[3] || 60));
  console.log(JSON.stringify(r)); await p.screenshot({ path: shot(a[0] || 'album.png'), fullPage: true }); await b.close();
})().catch(e => { console.log('СБОЙ', e.message); process.exit(1); });
