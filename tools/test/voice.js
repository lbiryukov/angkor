// Рассказы голосом: node voice.js [видео.mjpeg]
// Карточка: кнопка ▶ играет записи названия и текста выбранной длины, ■ останавливает, «Подробно» и изменённый текст
// уходят к голосу телефона. С видео (make_mjpeg.py) проверяет ещё камеру: рассказ начинается сам после снимка,
// второй раз о том же месте не начинается, выключатель «Читать сразу» его отключает.
const { BASE, open, fakeGps, sleep } = require('./common');
(async () => {
  const v = process.argv[2];
  const { b, p } = await open(['--autoplay-policy=no-user-gesture-required'].concat(v ? ['--use-file-for-fake-video-capture=' + v] : []));
  const mp3 = []; p.on('request', r => { if (/\/audio\/.*\.mp3$/.test(r.url())) mp3.push(r.url().split('/').pop().replace(/-[0-9a-f]{8}\.mp3$/, '')); });
  const take = () => mp3.splice(0).join(' ') || '—';
  const st = () => p.evaluate(() => ({ on: AG.Voice.on, file: AG.Voice.file, id: AG.Voice.id, t: AG.Voice.el ? +AG.Voice.el.currentTime.toFixed(1) : null, paused: AG.Voice.el ? AG.Voice.el.paused : null }));
  let bad = 0; const ok = (name, cond, extra) => { if (!cond) bad++; console.log((cond ? 'да   ' : 'НЕТ  ') + name + (extra ? '  ' + extra : '')); };
  await p.evaluateOnNewDocument(fakeGps(13.4413, 103.8589));
  // голос телефона в эмуляторе молчит: подменяем, чтобы видеть, что читать попросили именно его
  await p.evaluateOnNewDocument(`window.__tts=[];window.speechSynthesis.speak=function(u){window.__tts.push(u.text.slice(0,24))};window.speechSynthesis.cancel=function(){}`);
  await p.goto(BASE + '/index.html#bayon', { waitUntil: 'load' }); await sleep(1500);
  const play = '#sheet [data-listen]';
  ok('записи подключены', await p.evaluate(() => !!window.ANGKOR_AUDIO && Object.keys(window.ANGKOR_AUDIO.clips).length === AG.T.length));
  ok('кнопка ▶ видна', await p.$eval(play, e => !e.hidden && e.textContent === '▶'));

  await p.evaluate(() => document.querySelector('#sheet .seg [data-d=s]').click());
  await p.click(play); await sleep(1200);
  let s = await st();
  ok('30 секунд: играют записи названия и короткого текста', s.on && s.file && !s.paused, take() + ' ' + JSON.stringify(s));
  ok('кнопка стала ■', await p.$eval(play, e => e.textContent === '■'));
  await sleep(3500); const s2 = await st();
  ok('после названия пошёл текст', s2.on && !s2.paused && s2.t > 0.5, JSON.stringify(s2));
  await p.click(play); await sleep(300); s = await st();
  ok('■ останавливает', !s.on && s.paused && await p.$eval(play, e => e.textContent === '▶'));

  await p.evaluate(() => document.querySelector('#sheet .seg [data-d=m]').click());
  await p.click(play); await sleep(1200); s = await st();
  ok('3 минуты: запись среднего текста', s.on && s.file, take());
  await p.evaluate(() => document.querySelector('#sheet .seg [data-d=l]').click()); await sleep(200);
  ok('смена длины останавливает рассказ', !(await st()).on);
  await p.click(play); await sleep(500); s = await st();
  ok('«Подробно» читает голос телефона', s.on && !s.file && take() === '—', JSON.stringify(await p.evaluate(() => window.__tts.splice(0))));
  await p.click(play);

  const was = await p.evaluate(() => { const t = AG.byId.bayon.s; AG.byId.bayon.s += ' Новая фраза.'; document.querySelector('#sheet .seg [data-d=s]').click(); return t; });
  await p.click(play); await sleep(500); s = await st();
  ok('текст изменился — запись не играет, читает голос телефона', s.on && !s.file && take() === '—', JSON.stringify(await p.evaluate(() => window.__tts.splice(0))));
  await p.click(play);
  await p.evaluate(t => { AG.byId.bayon.s = t; }, was);

  if (v) {
    await p.evaluate(() => { AG.closeSheet(); location.hash = '#camera'; }); await sleep(3500);
    await p.click('.shutter'); await sleep(4500); s = await st();
    const head = await p.$eval('#cam-result .verdict b', e => e.textContent);
    ok('камера: рассказ начался сам', s.on && s.file && s.id === 'bayon' && !s.paused, head + '  ' + take() + ' ' + JSON.stringify(s));
    ok('камера: ■ стоит наверху, рядом с вердиктом', await p.evaluate(() => { const e = document.querySelector('#cam-result .verdict [data-listen]'), r = e.getBoundingClientRect(); return !e.hidden && e.textContent === '■' && r.top > 0 && r.bottom < innerHeight - 60; }));
    await p.screenshot({ path: require('./common').shot('voice.png') });
    ok('камера: кнопка «Остановить» и выключатель видны', await p.evaluate(() => { const l = document.querySelector('#cam-result .row-btns [data-listen]'), a = document.querySelector('#cam-result [data-voice]'); return !l.hidden && l.textContent === 'Остановить' && !a.hidden && a.textContent === '✓ Читать сразу'; }));
    await p.evaluate(() => [...document.querySelectorAll('#cam-result .btn')].find(x => x.textContent === 'Снять ещё').click()); await sleep(2500);
    ok('«Снять ещё» останавливает рассказ', !(await st()).on);
    await p.click('.shutter'); await sleep(4500);
    ok('камера: о том же месте второй раз сам не рассказывает', !(await st()).on, take());
    await p.evaluate(() => document.querySelector('#cam-result .row-btns [data-listen]').click()); await sleep(1200);
    ok('камера: «Слушать» играет записи', (await st()).on && (await st()).file, take());
    await p.evaluate(() => { document.querySelector('#cam-result .verdict [data-listen]').click(); document.querySelector('#cam-result [data-voice]').click(); });
    ok('выключатель снят и запомнен', await p.evaluate(() => AG.store.get('autoVoice') === false && document.querySelector('#cam-result [data-voice]').textContent === 'Читать сразу'));
    await p.evaluateOnNewDocument(`try{localStorage.setItem('angkor.v1',JSON.stringify({gps:true,autoVoice:false}))}catch(e){}`);   // fakeGps при загрузке стирает настройки
    await p.reload({ waitUntil: 'load' }); await sleep(3500);
    await p.click('.shutter'); await sleep(4500);
    ok('с выключенным «Читать сразу» камера молчит', !(await st()).on, take());
    await p.evaluate(() => document.querySelector('#cam-result [data-voice]').scrollIntoView({ block: 'center' })); await sleep(300);
    await p.screenshot({ path: require('./common').shot('voice2.png') });
  }
  console.log(bad ? 'ОШИБОК: ' + bad : 'всё в порядке');
  await b.close(); process.exit(bad ? 1 : 0);
})();
