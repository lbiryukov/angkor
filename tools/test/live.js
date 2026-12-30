// Живая камера с подставным видео и геопозицией: node live.js <видео.mjpeg> <широта> <долгота> [имя.png]
// Видео делает make_mjpeg.py из любого снимка. Печатает вердикт после кнопки «Снять».
const { BASE, shot, open, fakeGps, sleep, verdict } = require('./common');
(async () => {
  const a = process.argv.slice(2);
  const { b, p } = await open(['--use-file-for-fake-video-capture=' + a[0]]);
  await p.evaluateOnNewDocument(fakeGps(a[1], a[2]));
  await p.goto(BASE + '/index.html#camera', { waitUntil: 'load' }); await sleep(3500);
  await p.click('.shutter'); await sleep(4000);
  console.log(await verdict(p));
  await p.screenshot({ path: shot(a[3] || 'live.png') });
  await b.close();
})();
