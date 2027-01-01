// Сервер для проверок, который ведёт себя как GitHub Pages: у всех файлов одной выкладки одно время, кэш браузера — 10 минут.
// node serve.js [порт]   — раздаёт корень репозитория; из проверок: const s = await require('./serve').start();
//   s.mode   'ok' | 'hang' — не отвечает | 503 — отвечает ошибкой | 'off' — обрывает связь | функция (файл) → один из этих ответов
//   s.deploy({ 'app.js': текст => текст }, часы назад)   — новая выкладка с такими правками; без правок меняется только время
//   s.old    список файлов, которые ещё отдаются из прошлой выкладки; s.log — какие файлы просили
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const ROOT = path.join(__dirname, '../..'), TYPE = { html: 'text/html; charset=utf-8', js: 'application/javascript; charset=utf-8', json: 'application/json; charset=utf-8', webmanifest: 'application/manifest+json', svg: 'image/svg+xml', png: 'image/png', avif: 'image/avif', mp3: 'audio/mpeg', woff2: 'font/woff2', wasm: 'application/wasm' };
function start(port, root) {
  const s = { mode: 'ok', log: [], old: [], maxAge: 600, url: '' }; let now = { at: Date.now() - 3600e3 * 5, edit: {} }, was = now; const held = new Set(), cache = new Map();
  s.deploy = (edit, hours) => { was = now; now = { at: Date.now() - 3600e3 * (hours == null ? 1 : hours), edit: Object.assign({}, now.edit, edit) }; s.old = []; cache.clear(); };
  const server = http.createServer((q, r) => {
    const f = decodeURIComponent(q.url.replace(/[?#].*/, '')).slice(1) || 'index.html', m = typeof s.mode === 'function' ? s.mode(f) : s.mode; s.log.push(f);
    if (m === 'hang') { held.add(r); return; } if (m === 'off') return q.socket.destroy(); if (m === 503) { r.writeHead(503); return r.end('нет'); }
    const file = path.join(root || ROOT, f), d = s.old.includes(f) ? was : now; if (!file.startsWith(root || ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { r.writeHead(404); return r.end('нет такого'); }
    const key = f + d.at; if (!cache.has(key)) { let b = fs.readFileSync(file); if (d.edit[f]) b = Buffer.from(d.edit[f](b.toString())); cache.set(key, { b, z: b.length > 800 && /\.(js|json|html|svg)$/.test(f) ? zlib.gzipSync(b, { level: 1 }) : null }); }
    const c = cache.get(key), at = Math.floor(d.at / 1e3) * 1e3 + (crypto.createHash('md5').update(f).digest()[0] % 5) * 1e3, tag = 'W/"' + (at / 1e3).toString(16) + '-' + c.b.length.toString(16) + '"';   /* разброс до 4 секунд, как у настоящих выкладок */
    const head = { 'Last-Modified': new Date(at).toUTCString(), ETag: tag, 'Cache-Control': 'max-age=' + s.maxAge, Date: new Date().toUTCString(), Vary: 'Accept-Encoding' };
    if (q.headers['if-none-match'] === tag) { r.writeHead(304, head); return r.end(); }
    head['Content-Type'] = TYPE[f.split('.').pop()] || 'application/octet-stream'; const gz = c.z && /gzip/.test(q.headers['accept-encoding'] || ''); if (gz) head['Content-Encoding'] = 'gzip'; r.writeHead(200, head); r.end(q.method === 'HEAD' ? '' : gz ? c.z : c.b);
  });
  s.close = () => { held.forEach(r => r.destroy()); server.closeAllConnections(); server.close(); };
  return new Promise((ok, no) => { server.on('error', no); server.listen(port || 0, '127.0.0.1', () => { s.url = 'http://localhost:' + server.address().port; ok(s); }); });
}
module.exports = { start };
if (require.main === module) start(+process.argv[2] || 8765).then(s => console.log('сайт открыт на ' + s.url));
