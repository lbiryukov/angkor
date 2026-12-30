// Распознавание в браузере на готовых снимках: node classify.js <путь от корня сайта> ...
// Пример: node classify.js tools/train/data/bayon/xxxx.jpg tools/train/data/ta-prohm/yyyy.jpg
const { BASE, open, sleep } = require('./common');
(async () => {
  const { b, p } = await open();
  await p.goto(BASE + '/index.html#camera', { waitUntil: 'load' }); await sleep(1500);
  const res = await p.evaluate(async (names) => {
    const out = {};
    try { await AG.cam.recogReady(); } catch (e) { return { err: String(e) }; }
    for (const n of names) {
      const img = new Image(); img.src = n; await img.decode();
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0);
      const t1 = performance.now(); const r = await AG.cam.classify(c);
      out[n] = { ms: Math.round(performance.now() - t1), top: r.slice(0, 3).map(x => x.id + ' ' + x.p.toFixed(2)) };
    }
    return out;
  }, process.argv.slice(2));
  console.log(JSON.stringify(res, null, 1));
  await b.close();
})();
