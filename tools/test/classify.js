// Распознавание в браузере на готовых снимках: node classify.js <снимок.jpg> ...   (путь от текущей папки)
// Печатает храмы, узнанные рельефы (ключ образца, сколько точек совпало) и сколько миллисекунд ушло.
const fs = require('fs'), { BASE, open, sleep } = require('./common');
(async () => {
  const { b, p } = await open(), out = {};
  await p.goto(BASE + '/index.html#camera', { waitUntil: 'load' }); await sleep(1500);
  for (const f of process.argv.slice(2)) {
    out[f] = await p.evaluate(async src => {
      try { await AG.cam.recogReady(); } catch (e) { return { err: String(e) }; }
      const img = new Image(); img.src = src; await img.decode();
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0);
      const t0 = performance.now(), hits = await AG.cam.reliefs(c), t1 = performance.now(), r = await AG.cam.look(c), t2 = performance.now();
      const det = r.det ? [...r.det].map(([k, v]) => [k, v.p]).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0] + ' ' + x[1].toFixed(2)) : undefined;
      return { ms: Math.round(t2 - t0) - Math.round(t1 - t0), reliefMs: Math.round(t1 - t0), top: r.all.slice(0, 3).map(x => x.id + ' ' + x.p.toFixed(2)), det, reliefs: hits.slice(0, 3).map(x => x.key + ' ' + x.n) };
    }, 'data:image/jpeg;base64,' + fs.readFileSync(f).toString('base64'));
  }
  console.log(JSON.stringify(out, null, 1));
  await b.close();
})();
