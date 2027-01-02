// База посещённых мест и звёздочек: node cloud.js [вход|ссылка|два|звёздочки|сбои|чужие]; без слова — всё подряд. Сценарии независимы, их можно запускать одновременно.
// Вместо серверов Google — эмулятор Firebase с теми же правилами доступа. Запустить его в tools/cloud (нужна Java 21 или новее):
//   npx firebase-tools@15 emulators:start --project demo-angkor --only auth,firestore
// Вместо страницы Google — маленький сервер: он впускает того, кого назовёт проверка, или отказывает.
const http = require('http'), { BASE, open, sleep } = require('./common');
const ID = 'demo-angkor', AUTH = 'http://127.0.0.1:9099', DB = 'http://127.0.0.1:8085', DOCS = '/v1/projects/' + ID + '/databases/(default)/documents/angkor';
const ask = async (url, o) => { const r = await fetch(url, o); return { s: r.status, b: await r.json().catch(() => null) }; }, json = (v, head) => ({ method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, head), body: JSON.stringify(v) });
const admin = { authorization: 'Bearer owner' };                                  /* в эмуляторе это хозяин проекта: правила для него не действуют */
const idp = v => json({ requestUri: 'http://localhost', postBody: new URLSearchParams({ access_token: v, providerId: 'google.com' }).toString(), returnSecureToken: true });
const person = async (tag, home) => { const email = tag + Date.now() + Math.random().toString(36).slice(2, 7) + '@' + (home || 'example.com'), pass = JSON.stringify({ sub: email, email, email_verified: true }), r = await ask(AUTH + '/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=x', idp(pass)); return { email, pass, uid: r.b.localId, id: r.b.idToken }; };
/* страница Google и выдача её адреса: этого эмулятор Firebase не умеет, остальное он делает сам */
const guest = { who: null, seen: null }, google = http.createServer(async (q, s) => {
  const u = new URL(q.url, 'http://x'), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' }; if (q.method === 'OPTIONS') return s.writeHead(200, cors).end();
  if (u.pathname === '/google') { const g = guest.seen = Object.fromEntries(u.searchParams), to = new URLSearchParams(guest.who ? { state: guest.state || g.state, access_token: guest.who.pass, token_type: 'Bearer', expires_in: 3599 } : { error: 'access_denied', state: g.state }); return s.writeHead(302, { location: g.redirect_uri + '#' + to }).end(); }
  let b = ''; for await (const c of q) b += c;
  if (/createAuthUri/.test(u.pathname)) return s.writeHead(200, cors).end(JSON.stringify({ authUri: 'https://accounts.google.com/o/oauth2/auth?response_type=id_token&client_id=7-demo.apps.googleusercontent.com&redirect_uri=' + JSON.parse(b).continueUri, providerId: 'google.com', sessionId: 'x' }));
  const r = await fetch(AUTH + '/identitytoolkit.googleapis.com' + q.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: b }); s.writeHead(r.status, cors).end(await r.text());
});
const inBase = async u => { const r = await ask(DB + DOCS + '/' + u.uid, { headers: admin }), ids = k => Object.keys((r.b.fields[k] || { mapValue: {} }).mapValue.fields || {}).sort().join(); return r.s === 404 ? null : { keys: Object.keys(r.b.fields).sort().join(), v: ids('visited'), w: ids('wish'), f: (r.b.fields.visited || { mapValue: {} }).mapValue.fields || {} }; };
(async () => {
  const up = await ask(DB + '/').catch(() => null); if (!up) { console.log('Эмулятор Firebase не запущен: команда в начале этого файла'); process.exit(1); }
  await new Promise(ok => google.listen(0, '127.0.0.1', ok)); const GOOGLE = 'http://127.0.0.1:' + google.address().port;
  const only = process.argv[2], { b } = await open(); let bad = 0, ctx = [];
  const say = (name, ok, info) => { if (!ok) bad++; console.log((ok ? '✓ ' : '✗ ') + name + ' — ' + JSON.stringify(info)); };
  const scene = async (name, f) => { if (only && only !== name) return; console.log('— ' + name); ctx = []; await f(); for (const c of ctx) await c.close(); };
  const phone = async () => { const c = await b.createBrowserContext(); ctx.push(c); return c; };
  const visit = async (c, hash, bare) => {
    const p = await c.newPage(); p.on('pageerror', e => say('ошибка на странице', false, String(e).slice(0, 200))); await p.setViewport({ width: 390, height: 780, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await p.evaluateOnNewDocument(`window.ANGKOR_CLOUD={${bare ? '' : `key:'x',id:'${ID}',`}login:'${GOOGLE}',ask:'${GOOGLE}/google',token:'${AUTH}/securetoken.googleapis.com',db:'${DB}'}`);
    await p.goto(BASE + '/index.html' + (hash || '#day'), { waitUntil: 'load' }); await p.bringToFront(); await sleep(900); return p;
  };
  const text = p => p.evaluate(() => (e => e ? e.innerText.replace(/\s+/g, ' ') : null)(document.querySelector('#seen-card'))), here = p => p.evaluate(() => Object.keys(AG.visited).sort().join());
  /* ждём саму страницу: событие загрузки puppeteer иногда упускает, потому что адрес чистится раньше */
  const press = (p, t) => p.evaluate(t => [...document.querySelectorAll('#seen-card button')].find(e => e.textContent === t).click(), t);
  const enter = async (p, u) => { guest.who = u; await p.evaluate(() => { window.before = 1; }); await press(p, 'Войти через Google'); await wait(() => p.evaluate(() => !window.before && window.AG && AG.ready).catch(() => false), v => v); await sleep(600); await calm(p); };
  const calm = async p => { await sleep(300); for (let i = 0; i < 40 && /Сверяю|Вхожу/.test(await text(p) || ''); i++) await sleep(150); };
  const tap = async (p, id) => { await p.evaluate(id => { AG.openTemple(id); [...document.querySelectorAll('#sheet button')].find(e => /Был здесь/.test(e.textContent)).click(); AG.closeSheet(); }, id); };
  const wait = async (f, ok) => { let v; for (let i = 0; i < 40; i++) { v = await f(); if (ok(v)) break; await sleep(150); } return v; };

  await scene('вход', async () => {
    const u = await person('a'), A = await phone(); let p = await visit(A); let q = await text(p); say('без входа — кнопка и отметки в браузере', /закрытой базе/.test(q) && /Войти/.test(q), q);
    await tap(p, 'bayon'); await tap(p, 'ta-prohm'); await p.evaluate(() => { AG.store.put('notes', 'bayon', 'секретная заметка'); AG.store.set('tripStart', '2030-03-01'); });
    await enter(p, null); q = await text(p); say('на странице Google передумали', /Вход отменён/.test(q) && /Войти через Google/.test(q) && await here(p) === 'bayon,ta-prohm', q);
    guest.state = 'чужой'; await enter(p, u); guest.state = ''; q = await text(p); say('ответ на чужой вход не принимается', /начинали не здесь/.test(q) && await p.evaluate(() => !AG.store.get('cloud', null)) && !await inBase(u), q);
    await enter(p, u); q = await text(p); let d = await inBase(u); say('вошли: прежние отметки ушли в базу', /Сохранено в закрытой базе: 2 места/.test(q) && d && d.v === 'bayon,ta-prohm', { карточка: q, база: d && d.v });
    say('в базе только посещённые места и время', d.keys === 'visited' && Object.values(d.f).every(v => Math.abs(Date.parse(v.timestampValue) - Date.now()) < 6e4) && !/секрет|2030/.test(JSON.stringify(d)), d.f.bayon);
    const g = guest.seen; say('у Google просим только почту, возвращаемся на свою страницу', g.scope === 'openid email' && g.redirect_uri === BASE + '/' && g.response_type === 'token' && g.client_id === '7-demo.apps.googleusercontent.com', g);
    say('ключ Google не остался ни в адресе, ни в браузере', await p.evaluate(() => location.hash === '#day' && !/access_token|email_verified/.test(JSON.stringify(localStorage) + location.href)), await p.evaluate(() => location.href));
    await tap(p, 'pre-rup'); d = await wait(() => inBase(u), v => /pre-rup/.test(v.v)); say('новая отметка ушла сама', d.v === 'bayon,pre-rup,ta-prohm', d.v);
    await tap(p, 'bayon'); d = await wait(() => inBase(u), v => !/bayon/.test(v.v)); say('снятая снята и в базе', d.v === 'pre-rup,ta-prohm', d.v);
    await p.close(); p = await visit(A); await calm(p); q = await text(p); say('открыли снова: вход помнится', /2 места/.test(q) && !/Войти/.test(q), q);
    /* браузер очищен: и хранилище, и копия в кэше */
    await p.evaluate(async () => { AG.store.flush(); await new Promise(ok => setTimeout(ok, 500)); for (const k of await caches.keys()) await caches.delete(k); }); await p.close(); const z = await A.newPage(); await z.goto(BASE + '/icon.svg'); await z.evaluate(async () => { localStorage.clear(); for (const k of await caches.keys()) await caches.delete(k); }); await z.close();
    p = await visit(A); const none = await here(p); await enter(p, u); q = await here(p); say('браузер очищен: после входа отметки вернулись', none === '' && q === 'pre-rup,ta-prohm', { до: none, после: q });
    await p.evaluate(() => { const f = t => [...document.querySelectorAll('#seen-card button')].find(e => t.test(e.textContent)); f(/Сбросить/).click(); }); q = await text(p); await p.evaluate(() => [...document.querySelectorAll('#seen-card button')].find(e => /Точно/.test(e.textContent)).click()); d = await wait(() => inBase(u), v => !v.v); say('сброс предупреждает о базе и стирает там тоже', /и в базе тоже/.test(q) && d.v === '', d.v);
    await tap(p, 'bayon'); await wait(() => inBase(u), v => v.v); await p.evaluate(() => [...document.querySelectorAll('#seen-card button')].find(e => e.textContent === 'Выйти').click()); await sleep(200); q = await text(p); say('вышли: отметки остались в телефоне, пропуска нет', await here(p) === 'bayon' && /Войти/.test(q) && await p.evaluate(() => AG.store.get('cloud', 1)) === null, q);
  });

  await scene('ссылка', async () => {
    const u = await person('l'), KEY = 'AIza' + 'x'.repeat(35), link = '#base=' + ID + '/' + KEY, A = await phone(); let p = await visit(A, '#day', true), q = await text(p); say('без ссылки базы нет', /только в этом браузере/.test(q) && !/Войти/.test(q), q); await tap(p, 'bayon');
    await p.evaluate(h => { location.hash = h; }, '#base=' + ID); await sleep(300); q = await p.evaluate(() => document.querySelector('#toast').hidden ? '' : document.querySelector('#toast-t').textContent); say('обрезанная ссылка', /неполная/.test(q) && !/Войти/.test(await text(p)), q);
    await p.evaluate(h => { AG.go('map'); location.hash = h; }, link); await sleep(300); q = await text(p); say('ссылка в открытой странице: появилась кнопка, адрес чистый', /Войти через Google/.test(q) && await p.evaluate(() => location.hash) === '#day', q); await p.close();
    p = await visit(A, '#temples', true); await p.evaluate(() => AG.go('day')); await enter(p, u); q = await text(p); const d = await inBase(u); say('подключение помнится, вход работает', /1 место/.test(q) && d && d.v === 'bayon', q);
    await p.evaluate(h => { location.hash = h; }, '#base=chuzhoy-proekt/' + KEY); await sleep(300); q = await p.evaluate(() => AG.store.get('cloudTo').id); say('чужая ссылка вошедшего не переключает', q === ID && /1 место/.test(await text(p)), q);
    const B = await phone(), b2 = await visit(B, link, true); q = await text(b2); say('ссылка на новом телефоне сразу открывает вкладку с кнопкой', /Войти через Google/.test(q) && await b2.evaluate(() => location.hash) === '#day', q); await enter(b2, u); say('и отметки приходят', await here(b2) === 'bayon', await here(b2));
  });

  await scene('два', async () => {
    const u = await person('b'), A = await phone(), B = await phone(), a = await visit(A), c = await visit(B, '#temples'); await tap(a, 'bayon'); await tap(a, 'ta-som'); await enter(a, u);
    await tap(c, 'ta-keo'); await c.evaluate(() => AG.go('day')); await enter(c, u); let d = await inBase(u); say('второй телефон: его отметки добавились к прежним', await here(c) === 'bayon,ta-keo,ta-som' && d.v === 'bayon,ta-keo,ta-som', { телефон: await here(c), база: d.v });
    await tap(c, 'bayon'); await wait(() => inBase(u), v => !/bayon/.test(v.v)); await a.bringToFront(); await a.evaluate(() => { AG.openTemple('bayon'); return AG.cloud.sync(); });
    const btn = await a.evaluate(() => [...document.querySelectorAll('#sheet button')].find(e => /Был здесь/.test(e.textContent)).textContent); say('снято на втором — снялось и на первом, кнопка в открытой карточке тоже', await here(a) === 'ta-keo,ta-som' && btn === 'Был здесь', { отметки: await here(a), кнопка: btn }); await a.evaluate(() => AG.closeSheet());
    /* оба без связи меняют разное, потом возвращаются */
    await a.setOfflineMode(true); await c.setOfflineMode(true); await tap(a, 'pre-rup'); await tap(a, 'ta-som'); await tap(c, 'bakong'); await tap(c, 'neak-pean'); await sleep(1500); let q = await text(a); say('без связи отметка стоит и ждёт', await here(a) === 'pre-rup,ta-keo' && /Ждёт отправки: 2 места/.test(q), q);
    await Promise.all([a.setOfflineMode(false), c.setOfflineMode(false)]); const all = 'bakong,neak-pean,pre-rup,ta-keo'; d = await wait(() => inBase(u), v => v.v === all); await a.evaluate(() => AG.cloud.sync()); await c.evaluate(() => AG.cloud.sync()); say('связь вернулась: изменения обоих сошлись', d.v === all && await here(a) === all && await here(c) === all, { база: d.v, первый: await here(a), второй: await here(c) });
    /* одновременно, десять правок вперемешку */
    await Promise.all([a, c].map((p, n) => p.evaluate(async n => { const L = AG.T.map(t => t.id).filter((_, i) => i % 7 === n && !['bakong', 'neak-pean', 'pre-rup', 'ta-keo'].includes(AG.T[i].id)); for (const id of L) { AG.store.put('visited', id, Date.now()); await AG.cloud.sync(); } }, n))); await a.evaluate(() => AG.cloud.sync()); await c.evaluate(() => AG.cloud.sync()); d = await inBase(u); say('правят одновременно: ничего не потеряно', d.v === await here(a) && d.v === await here(c) && d.v.split(',').length > 20, d.v.split(',').length);
  });

  await scene('звёздочки', async () => {
    const u = await person('s'), A = await phone(), B = await phone(), a = await visit(A), stars = p => p.evaluate(() => AG.T.filter(t => AG.wish[t.id]).map(t => t.id).sort().join()), star = (p, id) => p.evaluate(id => { AG.openTemple(id); document.querySelector('#sheet .star').click(); AG.closeSheet(); }, id), sync = p => p.evaluate(() => AG.cloud.sync());
    await tap(a, 'bayon'); await star(a, 'ta-prohm'); await star(a, 'pre-rup'); await a.evaluate(() => AG.go('day')); let q = await text(a); say('без входа карточка предлагает хранить и звёздочки', /Отметки и звёздочки можно хранить в закрытой базе/.test(q), q);
    await enter(a, u); q = await text(a); let d = await inBase(u); say('вошли: звёздочки ушли вместе с отметками', /Сохранено в закрытой базе: 1 место, 2 звёздочки\./.test(q) && d && d.keys === 'visited,wish' && d.v === 'bayon' && d.w === 'pre-rup,ta-prohm', { карточка: q, база: d && [d.keys, d.v, d.w] });
    q = await a.evaluate(() => document.querySelector('#v-day').innerText); say('в «О приложении» только в браузере остались заметки', /Звёздочек: 2\. Заметок: 0, они хранятся только в этом браузере/.test(q), true);
    await star(a, 'ta-som'); d = await wait(() => inBase(u), v => /ta-som/.test(v.w)); say('новая звёздочка ушла сама, посещённые целы', d.w === 'pre-rup,ta-prohm,ta-som' && d.v === 'bayon', [d.v, d.w]); await star(a, 'pre-rup'); d = await wait(() => inBase(u), v => !/pre-rup/.test(v.w)); say('снятая снята и в базе', d.w === 'ta-prohm,ta-som', d.w);
    /* второй телефон: свои звёздочки и ни одного посещённого места */
    const c = await visit(B); await star(c, 'bakong'); await c.evaluate(() => AG.go('day')); await enter(c, u); d = await inBase(u); say('второй телефон: звёздочки обоих сложились', await stars(c) === 'bakong,ta-prohm,ta-som' && d.w === 'bakong,ta-prohm,ta-som' && await here(c) === 'bayon', { телефон: await stars(c), база: d.w });
    await a.bringToFront(); await a.evaluate(() => { AG.go('temples'); return AG.cloud.sync(); }); q = await a.evaluate(() => [...document.querySelectorAll('#temples-root .star.on')].map(e => e.dataset.id).sort().join()); say('и появились в открытом списке на первом', q === 'bakong,ta-prohm,ta-som', q);
    /* без связи каждый меняет своё */
    await a.setOfflineMode(true); await c.setOfflineMode(true); await star(a, 'bakong'); await star(a, 'neak-pean'); await tap(a, 'ta-keo'); await star(c, 'preah-khan'); await star(c, 'ta-som'); await a.evaluate(() => AG.go('day')); await sleep(1500); q = await text(a); say('без связи: ждут и место, и звёздочки', /Ждёт отправки: 1 место, 2 звёздочки\./.test(q), q);
    await Promise.all([a.setOfflineMode(false), c.setOfflineMode(false)]); const all = 'neak-pean,preah-khan,ta-prohm'; d = await wait(() => inBase(u), v => v.w === all && /ta-keo/.test(v.v)); await sync(a); await sync(c); say('связь вернулась: сошлось у всех', d.w === all && await stars(a) === all && await stars(c) === all && await here(c) === 'bayon,ta-keo', { база: d.w, первый: await stars(a), второй: await stars(c) });
    /* посещённые сбросили — звёздочки остаются */
    await a.evaluate(() => { AG.go('day'); const f = t => [...document.querySelectorAll('#seen-card button')].find(e => t.test(e.textContent)).click(); f(/Сбросить/); f(/Точно/); }); d = await wait(() => inBase(u), v => !v.v); q = await text(a); say('сброс посещённых звёздочек не трогает', d.v === '' && d.w === all && await stars(a) === all && /базе: 3 звёздочки\./.test(q), q);
    /* последнюю сняли на другом телефоне */
    await a.evaluate(() => { AG.store.set('onlyWish', true); AG.go('map'); }); const mark = () => a.evaluate(() => !!document.querySelector('#day-btn svg')); const on = await mark(); for (const id of all.split(',')) await star(c, id); await wait(() => inBase(u), v => !v.w); await sync(a); say('последнюю сняли на другом телефоне: «только избранное» выключилось', on && !(await mark()) && await stars(a) === '' && await a.evaluate(() => AG.store.get('onlyWish')) === false, { было: on, стало: await mark() });
    /* вошли ещё до звёздочек в базе: у телефона нет baseWish, в документе нет wish */
    await ask(DB + DOCS + '/' + u.uid, Object.assign(json({ fields: { visited: { mapValue: { fields: { angkor: { timestampValue: '2027-01-01T00:00:00Z' } } } } } }, admin), { method: 'PATCH' })); await a.evaluate(() => { const s = AG.store.get('cloud'); delete s.baseWish; AG.store.set('cloud', s); }); await star(a, 'bayon'); d = await wait(() => inBase(u), v => v.w === 'bayon'); say('вход прежней версии: звёздочки добавились, вход не слетел', d.w === 'bayon' && /angkor/.test(d.v) && await a.evaluate(() => !!AG.store.get('cloud').rt), [d.v, d.w]);
    const n = await person('n'), C = await phone(), e = await visit(C); await star(e, 'bakong'); await e.evaluate(() => AG.go('day')); await enter(e, n); d = await inBase(n); q = await text(e); say('одни звёздочки, ни одного посещённого места', d && d.keys === 'wish' && d.w === 'bakong' && /базе: 1 звёздочка\./.test(q), { q, d: d && d.keys });
  });

  await scene('сбои', async () => {
    const u = await person('c'), A = await phone(), p = await visit(A); await tap(p, 'bayon'); await tap(p, 'ta-prohm'); await enter(p, u); let q, d;
    await ask(DB + DOCS + '/' + u.uid, { method: 'DELETE', headers: admin }); await p.evaluate(() => AG.cloud.sync()); d = await inBase(u); say('документ в базе стёрли: телефон ничего не забыл и записал заново', await here(p) === 'bayon,ta-prohm' && d && d.v === 'bayon,ta-prohm', d && d.v);
    /* вместо базы отвечает страница входа в Wi-Fi, ошибка сервера, тишина */
    await p.setRequestInterception(true); let how = 'html'; const f = r => { if (!r.url().startsWith(DB)) return r.continue(); const head = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (r.method() === 'OPTIONS') return r.respond({ status: 200, headers: head }); return how === 'html' ? r.respond({ status: 200, headers: head, contentType: 'text/html', body: '<h1>Wi-Fi</h1>' }) : how === 'deny' ? r.respond({ status: 403, headers: head, contentType: 'application/json', body: '{"error":{"code":403,"message":"Missing or insufficient permissions.","status":"PERMISSION_DENIED"}}' }) : r.respond({ status: 503, headers: head, body: '' }); }; p.on('request', f);
    for (how of ['html', '503', 'deny']) { await tap(p, how === 'html' ? 'pre-rup' : how === '503' ? 'ta-som' : 'bakong'); await p.evaluate(() => AG.cloud.sync()); q = await text(p); say('вместо базы ' + how + ': отметки на месте и ждут', /bayon.*ta-prohm/.test(await here(p)) && /Ждёт отправки/.test(q) && (how !== 'deny' || /не пускает/.test(q)), q); }
    p.off('request', f); await p.setRequestInterception(false); await p.evaluate(() => AG.cloud.wake()); d = await wait(() => inBase(u), v => v.v.split(',').length === 5); say('база ожила: всё дошло', d.v === 'bakong,bayon,pre-rup,ta-prohm,ta-som', d.v);
    /* запрос завис, связь вернулась, и только потом он оборвался: ждать минуту нельзя */
    await p.setRequestInterception(true); const held = [], hold = r => { if (r.url().startsWith(DB)) held.push(r); else r.continue(); }; p.on('request', hold); await tap(p, 'ta-keo'); await wait(async () => held.length, n => n > 0); await p.evaluate(() => { window.dispatchEvent(new Event('online')); }); p.off('request', hold); const t0 = Date.now(); await Promise.all(held.map(r => r.abort())); await p.setRequestInterception(false); d = await wait(() => inBase(u), v => /ta-keo/.test(v.v)); say('запрос завис на границе связи: отметка дошла сразу, как она вернулась', /ta-keo/.test(d.v) && Date.now() - t0 < 4000, Date.now() - t0 + ' мс'); await tap(p, 'ta-keo'); await wait(() => inBase(u), v => !/ta-keo/.test(v.v));
    /* вход отозван: учётную запись отключили, потом вернули */
    const off = v => ask(AUTH + '/identitytoolkit.googleapis.com/v1/projects/' + ID + '/accounts:update', json({ localId: u.uid, disableUser: v }, admin)); await off(true); await p.evaluate(() => { const n = Date.now; Date.now = () => n() + 2 * 3600e3; return AG.cloud.sync(); }); await sleep(200);
    const toast = await p.evaluate(() => !document.querySelector('#toast').hidden && document.querySelector('#toast-t').textContent); q = await text(p); say('вход отозван: сообщение, кнопка, отметки на месте', /войти заново/.test(toast) && /больше не действует/.test(q) && (await here(p)).split(',').length === 5, { toast, q }); await tap(p, 'bayon'); await off(false); await enter(p, u); d = await inBase(u); say('вошли снова: снятое без входа снялось и в базе', d.v === 'bakong,pre-rup,ta-prohm,ta-som', d.v);
  });

  await scene('чужие', async () => {
    const u = await person('d'), x = await person('e'), y = await person('f', 'example.org'), w0 = await (async () => { const r = await ask(AUTH + '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=x', json({ email: 'g' + Date.now() + '@example.com', password: 'parol-parol', returnSecureToken: true })); return { uid: r.b.localId, id: r.b.idToken }; })(), body = { fields: { visited: { mapValue: { fields: { bayon: { timestampValue: new Date().toISOString() } } } } } }, as = (w, o) => Object.assign({}, o, { headers: Object.assign({ 'content-type': 'application/json' }, w ? { authorization: 'Bearer ' + w.id } : {}) }), put = { method: 'PATCH', body: JSON.stringify(body) }, del = { method: 'DELETE' }, url = DB + DOCS + '/' + u.uid;
    const st = async (w, o, to) => (await ask(to || url, as(w, o))).s; const own = [await st(u, put), await st(u)]; say('хозяин пишет и читает', own.join() === '200,200', own);
    const wish = v => ({ method: 'PATCH', body: JSON.stringify({ fields: { wish: v } }) }), set = n => ({ mapValue: { fields: Object.fromEntries([...Array(n)].map((_, i) => ['m' + i, { timestampValue: new Date().toISOString() }])) } }), masked = url + '?updateMask.fieldPaths=wish';
    const star = [await st(u, wish(set(3)), masked), await st(u, put, url + '?updateMask.fieldPaths=visited')], both = await inBase(u); say('звёздочки рядом; прежняя версия сайта пишет посещённые и их не задевает', star.join() === '200,200' && both.keys === 'visited,wish' && both.w === 'm0,m1,m2', star);
    const r = { 'без входа читать': await st(null), 'без входа писать': await st(null, put), 'чужой читает': await st(x), 'чужой пишет': await st(x, put), 'чужой стирает': await st(x, del), 'хозяин стирает документ целиком': await st(u, del), 'чужой берёт весь список': await st(x, {}, DB + DOCS), 'хозяин берёт весь список': await st(u, {}, DB + DOCS), 'другая папка': await st(u, put, DB + DOCS.replace(/angkor$/, 'other/') + u.uid),
      'посторонний с Google пишет свой документ': await st(y, put, DB + DOCS + '/' + y.uid), 'посторонний читает свой': await st(y, {}, DB + DOCS + '/' + y.uid), 'почта не подтверждена': await st(w0, put, DB + DOCS + '/' + w0.uid), 'звёздочки не словарём': await st(u, wish({ stringValue: 'x' }), masked), 'звёздочек слишком много': await st(u, wish(set(500)), masked), 'чужой пишет звёздочки': await st(x, wish(set(1)), masked), 'лишнее поле': await st(u, { method: 'PATCH', body: JSON.stringify({ fields: Object.assign({ notes: { stringValue: 'x' } }, body.fields) }) }) };
    say('остальным отказано', Object.values(r).every(v => v === 403), r);
  });
  await scene('чужие', async () => {
    const y = await person('h', 'example.org'), A = await phone(), p = await visit(A); await tap(p, 'bayon'); await enter(p, y); const q = await text(p); say('вошёл посторонний: база не пускает, отметка на месте', /не пускает/.test(q) && await here(p) === 'bayon' && !await inBase(y), q);
  });
  google.close(); await b.close(); console.log(bad ? 'ОШИБОК: ' + bad : 'всё в порядке'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('СБОЙ', e.message); process.exit(1); });
