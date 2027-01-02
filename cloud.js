/* Посещённые места и звёздочки в закрытой базе: Firebase Firestore, вход через Google. Библиотек Firebase здесь нет, хватает обычных запросов.
   Главная копия для работы — в телефоне (store в app.js): отметка ставится сразу и без сети, а база догоняет. Туда уходят только посещённые места и звёздочки: ни заметок, ни снимков, ни геопозиции.

   Сверка в три стороны, у посещённых и у звёздочек своя. cloud.base и cloud.baseWish — какой база была в прошлый раз. Место, которое с тех пор поменялось только здесь, уходит в базу; только там — приходит сюда;
   и тут и там — отметка сильнее её отсутствия, из двух дат берём раннюю. Поэтому вход с нового телефона ничего не стирает, а снятая отметка снимается везде.
   Настройки, правила доступа и проверка описаны в CLAUDE.md, раздел «База посещённых мест». */
(function () {
  'use strict';
  const AG = window.AG, { store, h } = AG;
  /* Какой это проект Firebase, сайт не знает: репозиторий публичный, а проект у владельца общий с другими страницами. Имя проекта приносит личная ссылка #base=<имя>/<ключ>,
     телефон помнит его в cloudTo. Ссылка даёт только кнопку «Войти»: читать и писать пускают вход через Google и правила доступа. ANGKOR_CLOUD подставляют проверки: там эмулятор */
  const at = () => Object.assign({ key: '', id: '', ask: 'https://accounts.google.com/o/oauth2/v2/auth', login: 'https://identitytoolkit.googleapis.com', token: 'https://securetoken.googleapis.com', db: 'https://firestore.googleapis.com' }, store.get('cloudTo', null), window.ANGKOR_CLOUD);
  const ready = () => { const p = at(); return !AG.IN_CLAUDE && !!(p.key && p.id); };

  /* что уходит в базу: словарь в store, он же поле документа, → под каким именем в cloud лежит его прошлый вид. Словарь — место → когда отмечено.
     Новый словарь надо разрешить и в правилах доступа, причём раньше, чем выложить сайт: иначе база откажет всему документу, и посещённым тоже */
  const BOOKS = { visited: 'base', wish: 'baseWish' }, KINDS = Object.keys(BOOKS);
  /* cloud: uid, email, rt — пропуск, по которому выдают часовые ключи (пустой — пора войти заново), base и baseWish — что было в базе */
  const who = () => { const s = ready() && store.get('cloud', null); return s && s.uid ? s : null; };
  const known = (s, k) => s[BOOKS[k]] || {}, marks = k => store.get(k, {});
  /* что ещё не дошло до базы: [словарь, место] */
  const diff = s => [].concat(...KINDS.map(k => { const a = marks(k), b = known(s, k); return [...new Set(Object.keys(a).concat(Object.keys(b)))].filter(id => +a[id] !== b[id] && (a[id] || b[id])).sort().map(id => [k, id]); }));
  let key = null, trouble = '', busy = null, more = false, soon = 0, retry = 0, fails = 0, last = 0, box = null;   /* key — часовой ключ, trouble — почему не вышло: 'net' — нет связи, 'deny' — правила не пускают, иначе ответ сервера */

  /* запрос; ошибка: net — ответа нет, code — что сказал сервер */
  async function call(url, o) {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), 20e3); let r, b = null;
    try { r = await fetch(url, Object.assign({ cache: 'no-store', signal: stop.signal }, o)); const s = await r.text(); try { b = JSON.parse(s); } catch (e) { b = null; } }
    catch (e) { throw Object.assign(new Error('нет ответа'), { net: true }); } finally { clearTimeout(t); }
    if (r.ok && b) return b; if (r.ok || r.status >= 500) throw Object.assign(new Error('сервер отвечает ' + r.status), { net: true });   /* вместо базы ответила чужая страница, например вход в Wi-Fi отеля */
    const e = b && b.error || {}; throw Object.assign(new Error(String(e.message || e.status || 'ответ').slice(0, 120) + ' (' + r.status + ')'), { http: r.status, code: e.status || '', say: String(e.message || '').split(/[ :]/)[0] });
  }
  const post = (v, type) => ({ method: 'POST', headers: { 'content-type': type || 'application/json' }, body: type ? new URLSearchParams(v) : JSON.stringify(v) });
  const keep = (uid, id, sec) => { key = { uid, id, till: Date.now() + (+sec || 3600) * 1e3 - 300e3 }; };
  async function pass(s) {
    if (key && key.uid === s.uid && Date.now() < key.till) return key.id;
    const r = await call(at().token + '/v1/token?key=' + at().key, post({ grant_type: 'refresh_token', refresh_token: s.rt }, 'application/x-www-form-urlencoded')); keep(s.uid, r.id_token, r.expires_in); return key.id;
  }

  /* ---------- база ---------- */
  /* один документ на человека: visited — место → время посещения, wish — место → когда поставлена звёздочка */
  const root = () => 'projects/' + at().id + '/databases/(default)/documents', name = s => root() + '/angkor/' + s.uid;
  async function doc(s, path, o) {
    const go = async () => call(at().db + '/v1/' + path, Object.assign({}, o, { headers: { authorization: 'Bearer ' + await pass(s), 'content-type': 'application/json' } }));
    try { return await go(); } catch (e) { if (e.http !== 401 || !key) throw e; key = null; return go(); }   /* часы телефона спешат или отстают: ключ кончился раньше, чем мы думали */
  }
  const dates = (d, k) => { const f = d.fields && d.fields[k] && d.fields[k].mapValue.fields || {}, out = {}; Object.keys(f).sort().forEach(id => { out[id] = Date.parse(f[id].timestampValue) || 1; }); return out; };
  const pull = s => doc(s, name(s)).then(d => ({ visited: dates(d, 'visited'), wish: dates(d, 'wish'), at: d.updateTime }), e => { if (e.http === 404) return null; throw e; });
  /* пишем только то, что поменялось, и только если с чтения базу никто не тронул; false — тронули, надо прочитать снова */
  async function push(s, far, todo) {
    const fields = {}, sent = []; todo.forEach(([k, id]) => { const t = +marks(k)[id] || 0, f = fields[k] = fields[k] || { mapValue: { fields: {} } }; sent.push([k, id, t]); if (t) f.mapValue.fields[id] = { timestampValue: new Date(t).toISOString() }; });
    const w = { update: { name: name(s), fields }, updateMask: { fieldPaths: todo.map(([k, id]) => k + '.`' + id + '`') }, currentDocument: far ? { updateTime: far.at } : { exists: false } };
    try { await doc(s, root() + ':commit', { method: 'POST', body: JSON.stringify({ writes: [w] }) }); }
    catch (e) { if (e.http === 409 || e.code === 'FAILED_PRECONDITION') return false; throw e; }
    return sent;
  }
  /* то, что пришло из базы, складываем с отметками телефона. Документа нет — его стёрли или ещё не было: тогда ничего не снимаем, а отправляем всё, что есть */
  function meet(s, far) {
    const next = Object.assign({}, s); let any = false;
    KINDS.forEach(k => {
      const B = far ? known(s, k) : {}, F = far ? far[k] : {}, L = marks(k), out = {}; let news = false;
      new Set(Object.keys(L).concat(Object.keys(F))).forEach(id => { const l = +L[id] || 0, b = B[id] || 0, f = F[id] || 0, v = l === b ? f : f === b ? l : l && f ? Math.min(l, f) : l || f; if (v) out[id] = v; if (v !== l) news = true; });
      if (news) { store.set(k, out); any = true; } next[BOOKS[k]] = F;
    });
    store.set('cloud', next); if (any) AG.reread();
  }
  const same = uid => { store.pull(); const s = who(); return s && s.rt && s.uid === uid ? s : null; };   /* за время запроса могли выйти или войти под другим именем */
  async function round() {
    let s = who(); if (!s || !s.rt) return; const uid = s.uid;
    for (let n = 0; n < 6; n++) {
      const far = await pull(s); if (!(s = same(uid))) return; meet(s, far); s = who(); const todo = diff(s); if (!todo.length) return;
      const sent = await push(s, far, todo); if (!(s = same(uid))) return; if (!sent) continue;
      const next = Object.assign({}, s); KINDS.forEach(k => { next[BOOKS[k]] = Object.assign({}, known(s, k)); }); sent.forEach(([k, id, t]) => { const b = next[BOOKS[k]]; if (t) b[id] = t; else delete b[id]; }); store.set('cloud', next); if (!diff(who()).length) return;
    }
    throw Object.assign(new Error('базу всё время меняют'), { net: true });   /* попробуем через минуту */
  }
  const GONE = ['TOKEN_EXPIRED', 'USER_DISABLED', 'USER_NOT_FOUND', 'INVALID_REFRESH_TOKEN', 'MISSING_REFRESH_TOKEN'];
  function sync() {
    clearTimeout(soon); clearTimeout(retry); soon = retry = 0; const s = who(); if (!s || !s.rt) return Promise.resolve(); if (busy) { more = true; return busy; }
    busy = (async () => { do { more = false; await round(); } while (more); trouble = ''; fails = 0; last = Date.now(); })().catch(e => {
      trouble = e.net ? 'net' : e.code === 'PERMISSION_DENIED' ? 'deny' : e.message; const s = who();
      if (GONE.includes(e.say) && s) { trouble = ''; key = null; store.set('cloud', Object.assign({}, s, { rt: '' })); AG.toast('База отметок просит войти заново.', 'Войти', () => AG.go('day')); }
      /* пробуем снова через 5, 15 и дальше через 60 секунд; если за это время просили сверку (связь вернулась, пока прежний запрос висел), — почти сразу */
      else { if (!e.net) AG.log('база', e); retry = setTimeout(() => { if (!document.hidden) sync(); }, more ? 400 : [5e3, 15e3, 60e3][Math.min(fails++, 2)]); more = false; }
    }).finally(() => { busy = null; paint(); }); paint(); return busy;
  }
  /* отметку поставили или сняли: даём секунду передумать и отправляем; уходят со страницы — сразу */
  function touch() { if (!who()) return; clearTimeout(soon); soon = setTimeout(sync, 800); paint(); }
  const flush = () => { if (soon) sync(); }, wake = () => { if (trouble || Date.now() - last > 60e3) sync(); };

  /* ---------- вход через Google ---------- */
  /* Уходим на страницу Google и возвращаемся сюда с разовым ключом в адресе, по нему база выдаёт свой пропуск. Страница целиком, а не всплывающее окно: его режут и браузеры, и запуск с домашнего экрана.
     ticket — этот ключ: не хватило связи обменять его — он ещё пригодится; hint — что сказать под кнопкой; going — вход идёт */
  const PAGE = location.origin + location.pathname.replace(/index\.html$/, ''), ENTER = 'angkor.enter'; let ticket = null, hint = '', going = false, word = '';
  async function enter() {
    if (going) return; going = true; hint = ''; paint();
    try {
      if (ticket && Date.now() < ticket.till) return await finish();
      const r = await call(at().login + '/v1/accounts:createAuthUri?key=' + at().key, post({ providerId: 'google.com', continueUri: PAGE })), id = new URL(r.authUri).searchParams.get('client_id'), old = store.get('cloud', null);
      const state = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join(''); localStorage.setItem(ENTER, JSON.stringify({ state, till: Date.now() + 15 * 60e3 }));
      const q = { client_id: id, redirect_uri: PAGE, response_type: 'token', scope: 'openid email', state }; if (old && old.email) q.login_hint = old.email; else q.prompt = 'select_account';
      store.flush(); location.assign(at().ask + '?' + new URLSearchParams(q)); setTimeout(() => { going = false; paint(); }, 8e3);   /* страница Google так и не открылась — кнопка снова живая */
    } catch (e) { fell(e); }
  }
  async function finish() {
    const r = await call(at().login + '/v1/accounts:signInWithIdp?key=' + at().key, post({ requestUri: 'http://localhost', postBody: new URLSearchParams({ access_token: ticket.v, providerId: 'google.com' }).toString(), returnSecureToken: true })), old = store.get('cloud', null);
    ticket = null; if (!r.idToken) throw new Error('вход не подтверждён'); keep(r.localId, r.idToken, r.expiresIn); trouble = ''; going = false;
    const s = { uid: r.localId, email: r.email || '', rt: r.refreshToken }; KINDS.forEach(k => { s[BOOKS[k]] = old && old.uid === s.uid ? known(old, k) : {}; }); store.set('cloud', s); return sync();
  }
  function fell(e) { going = false; if (!e.net) { ticket = null; AG.log('вход в базу', e); } hint = e.net ? 'Нет связи с базой. Попробуй ещё раз.' : e.say === 'USER_DISABLED' ? 'Этот вход отключён в консоли Firebase.' : e.say === 'INVALID_IDP_RESPONSE' ? 'Google не подтвердил вход. Попробуй ещё раз.' : 'Войти не получилось: ' + e.message + '.'; paint(); }
  /* что принёс адрес страницы: ссылка подключения или ответ Google. Сразу убираем это из адреса: там ключ */
  function take() {
    const q = new URLSearchParams(location.hash.slice(1)), to = q.get('base'), state = q.get('state'); if (AG.IN_CLAUDE || !(to || (state && (q.has('access_token') || q.has('error'))))) return false;
    try { history.replaceState(null, '', '#day'); } catch (e) { location.hash = 'day'; }
    if (to) {
      const [id, key] = to.split('/'), s = who();
      if (!/^[a-z][a-z0-9-]{3,29}$/.test(id) || !/^AIza[\w-]{35}$/.test(key || '')) word = 'Ссылка на базу неполная. Скопируй её целиком.';
      else if (s && at().id !== id) word = 'Этот телефон подключён к другой базе. Сначала выйди из неё.';
      else store.set('cloudTo', { id, key });
      return true;
    }
    let was = null; try { was = JSON.parse(localStorage.getItem(ENTER)); localStorage.removeItem(ENTER); } catch (e) { was = null; }
    if (!was || was.state !== state || Date.now() > was.till) hint = 'Этот вход начинали не здесь или слишком давно. Попробуй ещё раз.';
    else if (q.has('error')) hint = q.get('error') === 'access_denied' ? 'Вход отменён.' : 'Google не пустил: ' + q.get('error').slice(0, 60) + '.';
    else { ticket = { v: q.get('access_token'), till: Date.now() + (+q.get('expires_in') || 3600) * 1e3 - 60e3 }; going = true; }
    return true;
  }
  function arrive() { if (word) AG.toast(word, 'Понятно', () => {}); word = ''; if (ticket) finish().catch(fell); }
  take();
  function logout() { clearTimeout(soon); soon = 0; key = null; trouble = ''; hint = ''; store.set('cloud', null); paint(); }

  /* ---------- карточка на вкладке «День» ---------- */
  const many = (n, a, b, c) => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? b : c);
  const sum = (v, w) => (v || !w ? many(v, 'место', 'места', 'мест') : '') + (v && w ? ', ' : '') + (w ? many(w, 'звёздочка', 'звёздочки', 'звёздочек') : '');
  const gate = () => [hint ? h('p', { class: 'small bad', role: 'alert', text: hint }) : null, h('div', { class: 'row-btns' }, h('button', { class: 'btn primary', type: 'button', disabled: going, onclick: enter }, going ? 'Вхожу…' : 'Войти через Google'))];
  function paint() {
    if (!box) return; const s = who(); box.textContent = '';
    if (!s) return box.append(h('p', { class: 'small muted', text: 'Отметки и звёздочки можно хранить в закрытой базе. Они не пропадут, если очистить браузер или сменить телефон, и видны только тому, кто вошёл.' }), ...gate().filter(Boolean));
    if (!s.rt) return box.append(h('p', { class: 'small bad', text: 'Вход в базу больше не действует. Новые отметки пока лежат только в телефоне.' }), ...gate().filter(Boolean));
    const left = diff(s), n = left.length, w = left.filter(x => x[0] === 'wish').length, size = k => Object.keys(known(s, k)).length, wait = n ? 'Ждёт отправки: ' + sum(n - w, w) + '. ' : '';
    const text = trouble === 'net' ? wait + (n ? 'Отправлю, когда появится связь.' : 'Сейчас нет связи с базой. Неотправленных отметок нет.') : trouble === 'deny' ? wait + 'База не пускает этот вход: в правилах доступа его нет.' : trouble ? wait + 'База не приняла запрос: ' + trouble + '.' : busy || n ? 'Сверяю с базой…' : 'Сохранено в закрытой базе: ' + sum(size('visited'), size('wish')) + '.';
    box.append(h('p', { class: 'small' + (trouble && trouble !== 'net' ? ' bad' : ''), role: 'status', text }), h('p', { class: 'small muted', text: 'Вход: ' + s.email }),
      h('div', { class: 'row-btns' }, trouble ? h('button', { class: 'btn', type: 'button', onclick: sync }, 'Повторить') : null, h('button', { class: 'btn quiet', type: 'button', onclick: logout }, 'Выйти')));
  }
  function card() { if (!ready()) return null; box = h('div', { class: 'cloud' }); paint(); return box; }

  Object.assign(AG.cloud, {
    init() { if (AG.IN_CLAUDE) return; arrive(); window.addEventListener('hashchange', () => { if (take()) { AG.go('day'); arrive(); } }); window.addEventListener('online', sync); document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); }); window.addEventListener('pagehide', flush); },
    sync, touch, wake, card, on: () => !!who()
  });
})();
