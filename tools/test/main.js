// Попадает ли главное в вид, с которого открывается «Что смотреть»: node main.js [ширина высота]
// По умолчанию телефон с панелями браузера, 384×631. Печатает главные пункты, которые оказались за краем экрана или под кнопками.
// Проходит, если в каждом месте видно хотя бы один главный пункт, а за краем осталось не больше десятой части.
const { BASE, open, sleep } = require('./common');
(async () => {
  const { b, p } = await open(), [w, h] = [+process.argv[2] || 384, +process.argv[3] || 631];
  await p.setViewport({ width: w, height: h, deviceScaleFactor: 1, isMobile: true, hasTouch: true, isLandscape: w > h });
  await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);   /* без плавного перелёта: важен конечный вид */
  await p.goto(BASE + '/index.html#map', { waitUntil: 'load' }); await sleep(900); await p.evaluate(() => AG.map.setRoute('', false));
  const ids = await p.evaluate(() => AG.T.filter(t => t.pts.some(q => q.r === 1 && q.s && !q.o)).map(t => t.id)); let all = 0, miss = 0, blind = 0;
  for (const id of ids) {
    await p.evaluate(id => AG.map.showDetails(id), id); await p.waitForFunction(() => !AG.map.debug().busy, { polling: 30 }); await sleep(550);   /* метки проявились */
    const r = await p.evaluate(id => {
      const d = AG.map.debug(), top = document.querySelector('.mapui').offsetTop, at = new Map(); d.at.forEach(q => [].concat(q[1]).forEach(n => at.set(n, [q[2], q[3]])));
      const main = AG.byId[id].pts.map((q, n) => ({ q, n, s: at.get(n) })).filter(o => o.q.r === 1 && o.q.s && !o.q.o), seen = s => s && s[0] > 8 && s[0] < d.W - 8 && s[1] > 8 && s[1] < d.H - 20 && !(s[0] > d.W - 56 && s[1] > top);
      return { all: main.length, out: main.filter(o => !seen(o.s)).map(o => (o.n + 1) + ' ' + o.q.t) };
    }, id);
    all += r.all; miss += r.out.length; if (r.out.length === r.all) blind++; if (r.out.length) console.log('  ' + id + ' — не видно: ' + r.out.join('; ') + ' (всего главных ' + r.all + ')');
  }
  const ok = !blind && miss <= all * 0.1; console.log((ok ? '✓ ' : '✗ ') + w + '×' + h + ': мест ' + ids.length + ', главных пунктов ' + all + ', за краем ' + miss + (blind ? ', мест без единого главного на экране ' + blind : ''));
  await b.close(); process.exit(ok ? 0 : 1);
})().catch(e => { console.log('СБОЙ', e.message); process.exit(1); });
