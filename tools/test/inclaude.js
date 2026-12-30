// Режим «внутри Claude» с заглушкой window.claude: node inclaude.js <файл.jpg>
// Проверяет, что распознавание идёт через Claude, названная им деталь (заглушка отвечает: пункт 21) попадает в карточку, а файлы модели и записи рассказов не запрашиваются.
const { BASE, shot, open, sleep, verdict } = require('./common');
(async () => {
  const { b, p } = await open();
  await p.evaluateOnNewDocument(`window.__calls=[];window.claude={hot:null,use:async function(n){ if(n==='sample'){ var f=async function(prompt,opts){ window.__calls.push({len:prompt.length,img:!!(opts&&opts.images&&opts.images.length)}); return {text:'{"temple_id":"bayon","confidence":0.86,"point":21,"spot":"верхняя терраса","what":"Башня с четырьмя ликами."}'}; }; f.limits=async function(){return {images:true}}; return f;} return null; }};`);
  await p.goto(BASE + '/index.html#camera', { waitUntil: 'load' }); await sleep(2000);
  console.log('среда', await p.evaluate(() => ({ inClaude: AG.IN_CLAUDE, ai: AG.AI.kind, images: AG.AI.images })));
  const inp = await p.$('#cam-bar label.shutter input[type=file]'); if (!inp) { console.log('нет кнопки съёмки с файлом'); await b.close(); return; }
  await inp.uploadFile(process.argv[2]); await sleep(2500);
  console.log('вердикт', await verdict(p), await p.evaluate(() => window.__calls));
  console.log('запросы модели внутри Claude:', await p.evaluate(() => performance.getEntriesByType('resource').map(r => r.name.split('/').slice(-2).join('/')).filter(n => /ort\/|model\/|audio\//.test(n))));
  console.log('записи внутри Claude не используются:', await p.evaluate(() => { AG.openTemple('bayon'); document.querySelector('#sheet [data-listen]').click(); return !AG.Voice.file; }));
  await sleep(500);
  console.log('запросы записей внутри Claude:', await p.evaluate(() => performance.getEntriesByType('resource').map(r => r.name.split('/').slice(-2).join('/')).filter(n => /audio\//.test(n))));
  await p.screenshot({ path: shot('inclaude.png') });
  await b.close();
})();
