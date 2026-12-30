// Меню дня в шапке: node day.js. Дата поездки здесь выдуманная: 1–5 марта 2030 года.
// Текущий день по времени Ангкора, ручной выбор и его сохранение, «Без маршрута», смена дня на открытой странице, ввод даты.
const { BASE, open, sleep } = require('./common');
(async () => {
  const { b, p } = await open(); let bad = 0;
  const say = (name, ok, info) => { if (!ok) bad++; console.log((ok ? '✓ ' : '✗ ') + name + ' — ' + info); };
  /* часы страницы: время лежит в sessionStorage и переживает перезагрузку */
  await p.evaluateOnNewDocument(() => {
    const real = Date.now, t0 = real();
    window.setNow = iso => sessionStorage.setItem('now', iso);
    Date.now = () => { const s = sessionStorage.getItem('now'); return s ? Date.parse(s) + real() - t0 : real(); };
  });
  const load = async iso => { if (iso) await p.evaluate(i => window.setNow(i), iso); await p.goto(BASE + '/index.html?' + Math.random() + '#map', { waitUntil: 'load' }); await sleep(400); };
  const put = o => p.evaluate(v => localStorage.setItem('angkor.v1', JSON.stringify(v)), o);
  const kept = () => p.evaluate(() => JSON.parse(localStorage.getItem('angkor.v1') || '{}').dayPick);
  /* что показано: надпись в шапке и маршрут на карте */
  const now = () => p.evaluate(() => ({ btn: document.querySelector('#day-btn').textContent, route: AG.map.debug().route }));
  const is = (s, btn, route) => s.btn === btn && s.route === route;
  const menu = () => p.evaluate(() => [...document.querySelectorAll('.dayopt')].map(o => (o.getAttribute('aria-pressed') === 'true' ? '✓' : '') + o.querySelector('b').textContent + (o.querySelector('span') ? ' | ' + o.querySelector('span').textContent : '')));
  const pick = async name => {
    await p.tap('#day-btn'); await sleep(100);
    const i = await p.evaluate(n => [...document.querySelectorAll('.dayopt b')].findIndex(x => x.textContent.startsWith(n)), name);
    await (await p.$$('.dayopt'))[i].tap(); await sleep(200);
  };
  const title = () => p.evaluate(() => document.querySelector('#day-root .card h3').textContent);
  let s, m;

  await load(); s = await now(); say('без даты поездки', is(s, 'День 1', 'day1'), JSON.stringify(s));
  const days = [
    ['2030-02-28T16:59:00Z', 'День 1', 'day1', 'накануне'],
    ['2030-02-28T17:01:00Z', 'День 1', 'day1', 'первый день, 0:01 в Ангкоре'],
    ['2030-03-01T16:59:00Z', 'День 1', 'day1', 'первый день, 23:59 в Ангкоре'],
    ['2030-03-01T17:01:00Z', 'День 2', 'day2', 'второй день, 0:01 в Ангкоре'],
    ['2030-03-03T03:00:00Z', 'День 3', 'day3', 'третий день'],
    ['2030-03-04T09:00:00Z', 'День 4', 'day4', 'четвёртый день'],
    ['2030-03-05T01:00:00Z', 'День 5', 'day5', 'пятый день'],
    ['2030-03-09T09:00:00Z', 'День 5', 'day5', 'после поездки']];
  for (const [iso, btn, route, name] of days) {
    await put({ tripStart: '2030-03-01', mapRoute: '', route: 0 });   /* mapRoute и route — ключи прежней версии, они не должны мешать */
    await load(iso); s = await now(); await p.tap('#day-btn'); await sleep(100); m = await menu();
    say(name, is(s, btn, route) && m[0].startsWith('✓Текущий день'), s.btn + '; ' + m[0]);
  }
  say('после касания нет рамки фокуса', await p.evaluate(() => !document.querySelector('.dayopt:focus-visible')), 'проверено');
  say('в меню на карте семь пунктов', m.length === 7, m.join(' / '));
  const aside = await p.evaluate(() => { const r = document.querySelector('#v-map').getBoundingClientRect(); return [20, r.bottom - 60]; });
  await p.touchscreen.tap(aside[0], aside[1]); await sleep(100);
  say('касание мимо закрывает меню и не трогает карту', await p.evaluate(() => document.querySelector('#daymenu').hidden && !AG.state.sel), 'проверено');

  await load('2030-03-02T05:00:00Z'); await pick('День 4'); s = await now();
  say('выбор дня', is(s, 'День 4', 'day4') && await kept() === 'day4', JSON.stringify(s));
  await load(); s = await now(); say('выбор сохранился после перезагрузки', is(s, 'День 4', 'day4'), JSON.stringify(s));
  await p.tap('[data-tab="day"]'); await sleep(200); say('вкладка «День» показывает тот же день', (await title()).startsWith('День 4'), await title());
  await pick('День 3'); say('выбор на вкладке «День»', (await title()).startsWith('День 3') && is(await now(), 'День 3', 'day3'), await title());
  await p.tap('[data-tab="map"]'); await sleep(200); await pick('Без маршрута'); await load(); s = await now();
  say('«Без маршрута» сохраняется', is(s, 'Маршрут', '') && await kept() === '', JSON.stringify(s));
  await p.tap('[data-tab="day"]'); await sleep(200); say('на вкладке «День» при этом текущий', (await title()).startsWith('День 2'), await title());
  await p.tap('[data-tab="map"]'); await sleep(200); await pick('Текущий день'); s = await now();
  say('возврат к текущему', is(s, 'День 2', 'day2') && await kept() === 'auto', JSON.stringify(s));
  await p.evaluate(() => { window.setNow('2030-03-03T00:00:00Z'); document.dispatchEvent(new Event('visibilitychange')); }); await sleep(200); s = await now();
  say('открытая страница утром переходит на новый день', is(s, 'День 3', 'day3'), JSON.stringify(s));

  await p.tap('#day-btn'); await sleep(100);
  await p.evaluate(() => { const f = document.querySelector('#trip-start'); f.value = '2030-03-03'; f.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(200);
  s = await now(); m = await menu(); say('новая дата применяется сразу', is(s, 'День 1', 'day1') && /Сегодня День.1$/.test(m[0]), m[0]);
  const where = await p.evaluate(() => ['map', 'temples', 'camera', 'timeline', 'day'].filter(t => { AG.go(t); return !document.querySelector('#day-btn').hidden; }).join(', '));
  say('кнопка меню только на картах и в расписании', where === 'map, day', where);
  console.log(bad ? 'Не прошло: ' + bad : 'Всё прошло'); await b.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('СБОЙ', e.message); process.exit(1); });
