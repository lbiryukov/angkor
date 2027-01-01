// Полный офлайн-сценарий: кэшируем сайт, модель и записи рассказов, отключаем сеть, перезагружаем, снимаем кадр, слушаем рассказ.
// node offline.js [видео.mjpeg]
const { BASE, shot, open, sleep, verdict } = require('./common');
(async () => {
  const v = process.argv[2];
  const { b, p } = await open(['--autoplay-policy=no-user-gesture-required'].concat(v ? ['--use-file-for-fake-video-capture=' + v] : []));
  await p.goto(BASE + '/index.html', { waitUntil: 'load' });
  console.log('с сетью:', await p.evaluate(async () => {
    await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready;
    await new Promise(r => setTimeout(r, 1500));
    return { prefetch: await AG.cam.prefetch(), voice: await AG.voicePack(), records: (await (await caches.open('angkor-audio-v1')).keys()).length, controlled: !!navigator.serviceWorker.controller, caches: await caches.keys() };
  }));
  await p.setOfflineMode(true);
  const failed = []; p.on('requestfailed', r => failed.push(r.url().replace(BASE + '/', '')));
  await p.reload({ waitUntil: 'load' }).catch(e => console.log('перезагрузка не удалась', e.message));
  await sleep(1500);
  console.log('без сети:', await p.evaluate(() => ({ title: document.title, places: (window.AG && AG.T || []).length, map: !!window.ANGKOR_MAP, layer: window.AG && AG.map.debug().layer })));
  await p.evaluate(() => { location.hash = '#camera'; }); await sleep(3500);
  await p.click('.shutter'); await sleep(4000);
  console.log('вердикт без сети:', await verdict(p));
  await p.evaluate(() => { AG.openTemple('ta-prohm'); document.querySelector('#sheet .seg [data-d=s]').click(); document.querySelector('#sheet [data-listen]').click(); }); await sleep(2500);
  console.log('рассказ без сети:', await p.evaluate(() => ({ on: AG.Voice.on, file: AG.Voice.file, t: +AG.Voice.el.currentTime.toFixed(1), paused: AG.Voice.el.paused })));
  await p.evaluate(() => { AG.stopVoice(); AG.closeSheet(); });
  console.log('неудачные запросы без сети:', failed.filter(u => !/fonts/.test(u)));
  console.log('журнал сбоев:', await p.evaluate(() => localStorage.getItem('angkor.log') || 'пуст'));
  await p.screenshot({ path: shot('offline.png') });
  await b.close();
})();
