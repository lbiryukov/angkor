// Общие настройки проверок в эмуляторе телефона.
// Перед запуском: из корня репозитория `python3 -m http.server 8765`, здесь `npm install`.
const path = require('path'), fs = require('fs'), puppeteer = require('puppeteer-core');
const BASE = process.env.ANGKOR_URL || 'http://localhost:8765';
const SHOTS = path.join(__dirname, 'shots'); fs.mkdirSync(SHOTS, { recursive: true });
const shot = name => path.isAbsolute(name) ? name : path.join(SHOTS, name);
// gpu — с процессом видеокарты, который можно уронить (lost.js); рисует всё равно процессор.
async function open(extraArgs, gpu) {
  const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new',
    args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'].concat(gpu ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-process-crash-limit'] : '--disable-gpu', extraArgs || []) });
  const p = await b.newPage();
  await p.setViewport({ width: 390, height: 780, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  p.on('pageerror', e => console.log('PAGEERROR', String(e).slice(0, 300)));
  return { b, p };
}
// Подмена геопозиции: вызывать до загрузки страницы.
const fakeGps = (lat, lon) => `navigator.geolocation.watchPosition=function(ok){setTimeout(function(){ok({coords:{latitude:${lat},longitude:${lon},accuracy:12}})},300);return 1};try{localStorage.setItem('angkor.v1',JSON.stringify({gps:true}))}catch(e){}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const verdict = p => p.evaluate(() => { const v = document.querySelector('#cam-result .verdict'); const g = [...document.querySelectorAll('#cam-result .guess')].map(x => x.innerText.replace(/\n/g, ' ')); const d = document.querySelector('#cam-result .seen'); return (v ? v.innerText.replace(/\n/g, ' | ') : 'нет вердикта') + (d ? ' :: ' + d.querySelector('.cap').innerText + ' → ' + d.querySelector('h4').innerText + [...d.querySelectorAll('.chip')].map(x => ' / ' + x.innerText).join('') : '') + (g.length ? ' :: ' + g.join('; ') : ''); });
module.exports = { BASE, SHOTS, shot, open, fakeGps, sleep, verdict };
