// Снимок экрана: node shot.js <#вкладка или путь> <имя.png> [--dark] [--eval "js"] [--pre "js"] [--wait мс] [--wait2 мс] [--full]
// Пример: node shot.js "#bayon" bayon.png   → tools/test/shots/bayon.png
const { BASE, shot, open, sleep } = require('./common');
(async () => {
  const a = process.argv.slice(2), opt = k => { const i = a.indexOf(k); return i >= 0 ? (a[i + 1] || true) : null; };
  const { b, p } = await open();
  if (a.includes('--dark')) await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  const errs = [];
  p.on('console', m => { if (m.type() === 'error' && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) errs.push(m.text().slice(0, 300)); });
  const pre = opt('--pre'); if (pre) await p.evaluateOnNewDocument(pre);
  const url = /^https?:/.test(a[0]) ? a[0] : BASE + '/index.html' + (a[0] || '');
  await p.goto(url, { waitUntil: 'load', timeout: 60000 }).catch(e => errs.push('goto ' + e.message));
  await sleep(+(opt('--wait') || 1200));
  const ev = opt('--eval'); if (ev) { try { const r = await p.evaluate(ev); if (r !== undefined) console.log('EVAL', typeof r === 'string' ? r : JSON.stringify(r)); } catch (e) { errs.push('eval ' + e.message.slice(0, 300)); } await sleep(+(opt('--wait2') || 600)); }
  await p.screenshot({ path: shot(a[1] || 'shot.png'), fullPage: a.includes('--full') });
  if (errs.length) console.log('ERRORS:\n' + errs.join('\n'));
  await b.close();
})();
