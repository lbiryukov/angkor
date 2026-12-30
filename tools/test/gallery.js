// Снимок из галереи (без геопозиции): node gallery.js <файл.jpg> [имя.png]
const { BASE, shot, open, sleep, verdict } = require('./common');
(async () => {
  const a = process.argv.slice(2);
  const { b, p } = await open();
  await p.goto(BASE + '/index.html#camera', { waitUntil: 'load' }); await sleep(2500);
  const inp = await p.$('#cam input[type=file]'); if (!inp) { console.log('нет поля выбора файла'); await b.close(); return; }
  await inp.uploadFile(a[0]); await sleep(4000);
  console.log(await verdict(p));
  await p.screenshot({ path: shot(a[1] || 'gallery.png') });
  await b.close();
})();
