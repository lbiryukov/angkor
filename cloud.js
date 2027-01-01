/* Посещённые места в закрытой базе: Firebase Firestore, вход по почте и паролю. Библиотек Firebase здесь нет, хватает обычных запросов.
   Главная копия для работы — в телефоне (store в app.js): отметка ставится сразу и без сети, а база догоняет. Туда уходят только посещённые места: ни заметок, ни снимков, ни геопозиции.

   Сверка в три стороны. cloud.base — какой база была в прошлый раз. Место, которое с тех пор поменялось только здесь, уходит в базу; только там — приходит сюда;
   и тут и там — отметка сильнее её отсутствия, из двух дат берём раннюю. Поэтому вход с нового телефона ничего не стирает, а снятая отметка снимается везде.
   Настройки, правила доступа и проверка описаны в CLAUDE.md, раздел «База посещённых мест». */
(function () {
  'use strict';
  const AG = window.AG, { store, h } = AG;
  /* Проект Firebase. Это не секрет: key только называет проект, а читать и писать не даёт. Пускают пароль и правила доступа (tools/cloud/firestore.rules). Пусто — базы нет, отметки живут в браузере.
     ANGKOR_CLOUD подставляют проверки: там вместо серверов Google эмулятор */
  const P = Object.assign({ key: '', id: '', login: 'https://identitytoolkit.googleapis.com', token: 'https://securetoken.googleapis.com', db: 'https://firestore.googleapis.com' }, window.ANGKOR_CLOUD);
  const ready = !AG.IN_CLAUDE && !!(P.key && P.id);

  /* cloud: uid, email, rt — пропуск, по которому выдают часовые ключи (пустой — пора войти заново), base — место → когда посещено, как было в базе. Пароль не храним */
  const who = () => { const s = ready && store.get('cloud', null); return s && s.uid ? s : null; };
  const marks = () => store.get('visited', {}), diff = s => { const a = marks(), b = s.base || {}; return [...new Set(Object.keys(a).concat(Object.keys(b)))].filter(id => +a[id] !== b[id] && (a[id] || b[id])).sort(); };
  let key = null, trouble = '', busy = null, more = false, soon = 0, retry = 0, fails = 0, last = 0, box = null;   /* key — часовой ключ, trouble — почему не вышло: 'net' — нет связи, иначе ответ сервера */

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
    const r = await call(P.token + '/v1/token?key=' + P.key, post({ grant_type: 'refresh_token', refresh_token: s.rt }, 'application/x-www-form-urlencoded')); keep(s.uid, r.id_token, r.expires_in); return key.id;
  }

  /* ---------- база ---------- */
  /* один документ на человека: visited — место → время посещения */
  const ROOT = 'projects/' + P.id + '/databases/(default)/documents', name = s => ROOT + '/angkor/' + s.uid;
  async function doc(s, path, o) {
    const go = async () => call(P.db + '/v1/' + path, Object.assign({}, o, { headers: { authorization: 'Bearer ' + await pass(s), 'content-type': 'application/json' } }));
    try { return await go(); } catch (e) { if (e.http !== 401 || !key) throw e; key = null; return go(); }   /* часы телефона спешат или отстают: ключ кончился раньше, чем мы думали */
  }
  const dates = d => { const f = d.fields && d.fields.visited && d.fields.visited.mapValue.fields || {}, out = {}; Object.keys(f).sort().forEach(id => { out[id] = Date.parse(f[id].timestampValue) || 1; }); return out; };
  const pull = s => doc(s, name(s)).then(d => ({ v: dates(d), at: d.updateTime }), e => { if (e.http === 404) return null; throw e; });
  /* пишем только то, что поменялось, и только если с чтения базу никто не тронул; false — тронули, надо прочитать снова */
  async function push(s, far, ids) {
    const a = marks(), fields = {}, sent = {}; ids.forEach(id => { sent[id] = a[id] ? +a[id] : 0; if (a[id]) fields[id] = { timestampValue: new Date(+a[id]).toISOString() }; });
    const w = { update: { name: name(s), fields: { visited: { mapValue: { fields } } } }, updateMask: { fieldPaths: ids.map(id => 'visited.`' + id + '`') }, currentDocument: far ? { updateTime: far.at } : { exists: false } };
    try { await doc(s, ROOT + ':commit', { method: 'POST', body: JSON.stringify({ writes: [w] }) }); }
    catch (e) { if (e.http === 409 || e.code === 'FAILED_PRECONDITION') return false; throw e; }
    return sent;
  }
  /* то, что пришло из базы, складываем с отметками телефона. Документа нет — его стёрли или ещё не было: тогда ничего не снимаем, а отправляем всё, что есть */
  function meet(s, far) {
    const B = far ? s.base || {} : {}, F = far ? far.v : {}, L = marks(), out = {}; let news = false;
    new Set(Object.keys(L).concat(Object.keys(F))).forEach(id => { const l = +L[id] || 0, b = B[id] || 0, f = F[id] || 0, v = l === b ? f : f === b ? l : l && f ? Math.min(l, f) : l || f; if (v) out[id] = v; if (v !== l) news = true; });
    if (news) store.set('visited', out); store.set('cloud', Object.assign({}, s, { base: F })); if (news) AG.reread();
  }
  const same = uid => { store.pull(); const s = who(); return s && s.rt && s.uid === uid ? s : null; };   /* за время запроса могли выйти или войти под другим именем */
  async function round() {
    let s = who(); if (!s || !s.rt) return; const uid = s.uid;
    for (let n = 0; n < 6; n++) {
      const far = await pull(s); if (!(s = same(uid))) return; meet(s, far); s = who(); const ids = diff(s); if (!ids.length) return;
      const sent = await push(s, far, ids); if (!(s = same(uid))) return; if (!sent) continue;
      const base = Object.assign({}, s.base); ids.forEach(id => { if (sent[id]) base[id] = sent[id]; else delete base[id]; }); store.set('cloud', Object.assign({}, s, { base })); if (!diff(who()).length) return;
    }
    throw Object.assign(new Error('базу всё время меняют'), { net: true });   /* попробуем через минуту */
  }
  const GONE = ['TOKEN_EXPIRED', 'USER_DISABLED', 'USER_NOT_FOUND', 'INVALID_REFRESH_TOKEN', 'MISSING_REFRESH_TOKEN'];
  function sync() {
    clearTimeout(soon); clearTimeout(retry); soon = retry = 0; const s = who(); if (!s || !s.rt) return Promise.resolve(); if (busy) { more = true; return busy; }
    busy = (async () => { do { more = false; await round(); } while (more); trouble = ''; fails = 0; last = Date.now(); })().catch(e => {
      trouble = e.net ? 'net' : e.message; const s = who();
      if (GONE.includes(e.say) && s) { trouble = ''; key = null; store.set('cloud', Object.assign({}, s, { rt: '' })); AG.toast('База посещённых мест просит войти заново.', 'Войти', () => AG.go('day')); }
      /* пробуем снова через 5, 15 и дальше через 60 секунд; если за это время просили сверку (связь вернулась, пока прежний запрос висел), — почти сразу */
      else { if (!e.net) AG.log('база', e); retry = setTimeout(() => { if (!document.hidden) sync(); }, more ? 400 : [5e3, 15e3, 60e3][Math.min(fails++, 2)]); more = false; }
    }).finally(() => { busy = null; paint(); }); paint(); return busy;
  }
  /* отметку поставили или сняли: даём секунду передумать и отправляем; уходят со страницы — сразу */
  function touch() { if (!who()) return; clearTimeout(soon); soon = setTimeout(sync, 800); paint(); }
  const flush = () => { if (soon) sync(); }, wake = () => { if (trouble || Date.now() - last > 60e3) sync(); };

  async function login(email, word) {
    const r = await call(P.login + '/v1/accounts:signInWithPassword?key=' + P.key, post({ email, password: word, returnSecureToken: true })), old = store.get('cloud', null);
    keep(r.localId, r.idToken, r.expiresIn); trouble = ''; store.set('cloud', { uid: r.localId, email: r.email || email, rt: r.refreshToken, base: old && old.uid === r.localId ? old.base || {} : {} }); return sync();
  }
  function logout() { clearTimeout(soon); soon = 0; key = null; trouble = ''; store.set('cloud', null); paint(); }

  /* ---------- карточка на вкладке «День» ---------- */
  const places = n => n + (n % 10 === 1 && n % 100 !== 11 ? ' место' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? ' места' : ' мест');
  const WHY = { INVALID_LOGIN_CREDENTIALS: 'Почта или пароль не подошли.', INVALID_PASSWORD: 'Почта или пароль не подошли.', EMAIL_NOT_FOUND: 'Почта или пароль не подошли.', INVALID_EMAIL: 'В адресе почты ошибка.', USER_DISABLED: 'Этот вход отключён в консоли Firebase.', TOO_MANY_ATTEMPTS_TRY_LATER: 'Слишком много попыток. Подожди несколько минут.' };
  function form(email) {
    const mail = h('input', { class: 'field', type: 'email', name: 'email', id: 'cloud-mail', placeholder: 'Почта', 'aria-label': 'Почта', autocomplete: 'username', required: true, value: email || '' }), word = h('input', { class: 'field', type: 'password', name: 'password', id: 'cloud-word', placeholder: 'Пароль', 'aria-label': 'Пароль', autocomplete: 'current-password', required: true });
    const say = h('p', { class: 'small bad', role: 'alert', hidden: true }), b = h('button', { class: 'btn primary', type: 'submit' }, 'Войти');
    return h('form', { class: 'login', onsubmit: async e => {
      e.preventDefault(); if (b.disabled) return; b.disabled = true; b.textContent = 'Вхожу…'; say.hidden = true;
      try { await login(mail.value.trim(), word.value); } catch (er) { say.textContent = er.net ? 'Нет связи с базой. Попробуй ещё раз.' : WHY[er.say] || 'База ответила: ' + er.message + '.'; say.hidden = false; b.disabled = false; b.textContent = 'Войти'; }
    } }, mail, word, say, b);
  }
  function paint() {
    if (!box) return; const s = who(); box.textContent = '';
    if (!s) return box.append(h('p', { class: 'small muted', text: 'Отметки можно хранить в закрытой базе. Они не пропадут, если очистить браузер или сменить телефон, и видны только тому, кто вошёл.' }), form());
    if (!s.rt) return box.append(h('p', { class: 'small bad', text: 'Вход в базу больше не действует: сменился пароль или вход отозван. Новые отметки пока лежат только в телефоне.' }), form(s.email));
    const n = diff(s).length, all = Object.keys(s.base || {}).length, wait = n ? 'Ждёт отправки: ' + places(n) + '. ' : '';
    const text = trouble === 'net' ? wait + (n ? 'Отправлю, когда появится связь.' : 'Сейчас нет связи с базой. Неотправленных отметок нет.') : trouble ? wait + 'База не приняла запрос: ' + trouble + '.' : busy || n ? 'Сверяю с базой…' : 'Сохранено в закрытой базе: ' + places(all) + '.';
    box.append(h('p', { class: 'small' + (trouble && trouble !== 'net' ? ' bad' : ''), role: 'status', text }), h('p', { class: 'small muted', text: 'Вход: ' + s.email }),
      h('div', { class: 'row-btns' }, trouble ? h('button', { class: 'btn', type: 'button', onclick: sync }, 'Повторить') : null, h('button', { class: 'btn quiet', type: 'button', onclick: logout }, 'Выйти')));
  }
  function card() { if (!ready) return null; box = h('div', { class: 'cloud' }); paint(); return box; }

  Object.assign(AG.cloud, {
    init() { if (!ready) return; window.addEventListener('online', sync); document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); }); window.addEventListener('pagehide', flush); },
    sync, touch, wake, card, on: () => !!who()
  });
})();
