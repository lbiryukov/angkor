/* Путеводитель по Ангкору: ядро. Данные, состояние, список, карточка, эпохи, день.
   Карта живёт в mapview.js, компас — в compass.js, камера и распознавание — в camera.js, фотографии — в photoview.js, база посещённых мест и звёздочек — в cloud.js. Всё общее лежит в window.AG. */
(function () {
  'use strict';

  /* номер сохранённого набора, из которого открыта страница (sw.js); null — она пришла прямо из сети */
  const SET = (document.currentScript && /[?&]v=(\w+)/.exec(document.currentScript.src) || [])[1] || null;
  const D = window.ANGKOR, T = D.temples, byId = {};
  T.forEach(t => { byId[t.id] = t; });
  const MAPD = window.ANGKOR_MAP || { routes: {} };
  const TABS = ['map', 'temples', 'camera', 'timeline', 'day'];
  const GROUPS = { small: 'Ангкор-Ват и Малый круг', thom: 'Ангкор-Том', grand: 'Большой круг', roluos: 'Ролуос', west: 'Западный барай', far: 'Дальние' };
  const KINDS = { temple: 'Храм', gate: 'Ворота', terrace: 'Терраса', tower: 'Башни', baray: 'Водоём', bridge: 'Мост', hill: 'Холм', city: 'Город', site: 'Место', museum: 'Музей' };

  /* ---------- помощники ---------- */
  const $ = (s, r) => (r || document).querySelector(s);
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const k in (props || {})) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (k === 'hidden' || k === 'disabled' || k === 'checked' || k === 'value') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    kids.flat(2).forEach(c => { if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return e;
  }
  const read = (key, d) => { try { return JSON.parse(localStorage.getItem(key)) || d; } catch (e) { return d; } };
  const write = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch (e) { return false; } };   /* без хранилища живём в памяти */

  /* Журнал сбоев: последние десять, остаётся в этом браузере. Скопировать его можно в «О приложении» */
  const LOG = 'angkor.log';
  function log(where, e) {
    const m = String(e && e.message || e).slice(0, 240), L = read(LOG, []), q = L[L.length - 1]; if (window.console) console.error(where + ':', e);
    if (q && q.w === where && q.m === m) { q.n = (q.n || 1) + 1; q.t = Date.now(); } else L.push({ t: Date.now(), w: where, m, v: SET });
    write(LOG, L.slice(-10));
  }
  window.addEventListener('error', e => { if (e.message && e.lineno && String(e.filename).startsWith(location.origin)) log('страница', e.message + ' — ' + String(e.filename).split('/').pop() + ':' + e.lineno); });
  window.addEventListener('unhandledrejection', e => log('фон', e.reason));

  /* Настройки, отметки и заметки: живут в localStorage, копия — в кэше, потому что на телефоне хранилище изредка теряется целиком или отстаёт на последние секунды.
     Перед записью перечитываем: в соседней вкладке могли поставить свою отметку. Словари (visited, notes…) раздаёт map: это всегда один и тот же объект, меняет его только put.
     n — счётчик записей: по нему видно, какая копия новее. */
  const store = (() => {
    const KEY = 'angkor.v1', COPY = 'angkor-state-v1', maps = {}; let mem = {}, raw = null, torn = false, late = 0;   /* torn — в хранилище лежит то, что не прочитать */
    const spread = () => { for (const k in maps) { const o = maps[k], v = mem[k] || {}; for (const i in o) if (!(i in v)) delete o[i]; Object.assign(o, v); } };
    function pull() {                               /* true — в хранилище новое */
      let s = null; try { s = localStorage.getItem(KEY); } catch (e) { return false; } if (s === raw || (s === null && raw !== null)) return false;
      let o = null; try { o = JSON.parse(s); } catch (e) { o = null; } raw = s; torn = !o || typeof o !== 'object'; if (torn) return false; mem = o; spread(); return true;
    }
    function push() { mem.n = (mem.n || 0) + 1; raw = JSON.stringify(mem); torn = false; try { localStorage.setItem(KEY, raw); } catch (e) { /* без хранилища живём в памяти */ } clearTimeout(late); late = setTimeout(copy, 300); }
    const open = () => (!window.caches || IN_CLAUDE ? Promise.reject(new Error('копия не ведётся')) : caches.open(COPY));
    function copy() { clearTimeout(late); late = 0; if (raw && !torn) open().then(c => c.put('state.json', new Response(raw, { headers: { 'content-type': 'application/json' } }))).catch(() => {}); }
    pull();
    return {
      pull, flush: () => { if (late) copy(); },
      get: (k, d) => (k in mem ? mem[k] : d),
      set(k, v) { pull(); if (JSON.stringify(mem[k]) === JSON.stringify(v)) return; mem[k] = v; if (maps[k]) spread(); push(); },
      map(k) { if (!maps[k]) maps[k] = Object.assign({}, mem[k]); return maps[k]; },
      put(k, id, v) { pull(); const o = Object.assign({}, mem[k]); if (v == null || v === false) delete o[id]; else o[id] = v; mem[k] = o; if (maps[k]) spread(); push(); },
      /* хранилище пусто, испорчено или отстало от копии: берём настройки из неё. true — вернули */
      heal: () => open().then(c => c.match('state.json')).then(r => (r ? r.text() : null)).then(s => {
        pull(); const o = s && JSON.parse(s), lost = o && (raw === null || torn || (mem.n && o.n > mem.n)); if (!lost) { if (!o || o.n !== mem.n) copy(); return false; }
        mem = o; raw = s; torn = false; try { localStorage.setItem(KEY, s); } catch (e) { /* без хранилища живём в памяти */ } spread(); return true;
      }).catch(() => false)
    };
  })();
  const RAD = Math.PI / 180;
  function dist(a, b) {
    const dLat = (b.lat - a.lat) * RAD, dLon = (b.lon - a.lon) * RAD;
    const q = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
    return 6371000 * 2 * Math.asin(Math.sqrt(q));
  }
  function bearing(a, b) {
    const y = Math.sin((b.lon - a.lon) * RAD) * Math.cos(b.lat * RAD);
    const x = Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD);
    return (Math.atan2(y, x) / RAD + 360) % 360;
  }
  function fmtDist(m) {
    if (m < 950) return Math.max(10, Math.round(m / 10) * 10) + ' м';
    return (m / 1000).toFixed(m < 9500 ? 1 : 0).replace('.', ',') + ' км';
  }
  /* до детали внутри храма: точнее пяти метров GPS не скажет; acc — погрешность приёмника */
  const fmtNear = (m, acc) => (m < Math.max(6, (acc || 0) * 0.6) ? 'рядом' : m < 100 ? '≈ ' + Math.round(m / 5) * 5 + ' м' : fmtDist(m));
  const WIND = ['север', 'северо-восток', 'восток', 'юго-восток', 'юг', 'юго-запад', 'запад', 'северо-запад'];
  const windName = d => WIND[Math.round((d % 360 + 360) % 360 / 45) % 8];
  const fmtTime = min => { min = Math.round(min); return Math.floor(min / 60) + ':' + String(min % 60).padStart(2, '0'); };
  const fmtDur = min => (min < 60 ? min + ' мин' : (min % 60 ? Math.floor(min / 60) + ' ч ' + (min % 60) + ' мин' : (min / 60) + ' ч'));
  const hoursText = t => (t.open == null || t.close == null ? 'в любое время' : fmtTime(t.open) + '–' + fmtTime(t.close));
  const label = t => t.short || t.name;
  /* справка о месте: «Ворота · конец XII в. · Джаяварман VII»; «в.» не отрывается от века при переносе */
  const facts = (t, ...rest) => {
    const s = rest.filter(Boolean).join(' · ').replace(/ (?=(?:вв?|гг?)\.)/g, '\u00a0'), k = t.kind && t.kind !== 'temple' && KINDS[t.kind];
    return k && !s.toLowerCase().includes(k.toLowerCase()) ? k + (s ? ' · ' + s : '') : s;
  };
  const builder = t => (t.kingName || '').replace(/^Неизвестен/, 'Строитель неизвестен');
  /* то же одной строкой, без оговорок: для списка и карточки на карте. Полностью — в описании */
  const brief = t => facts(t, (t.built || '').split(/[;,]/)[0], builder(t).match(/^(?:Вероятно, )?[^;,]*/)[0]);
  const paragraphs = t => (Array.isArray(t.l) ? t.l : []).flatMap(x => (typeof x === 'string' ? [x] : (x.p || [])));

  /* Восход и закат в Ангкоре (UTC+7), минуты от полуночи. Формулы NOAA. */
  function sunTimes(now) {
    const local = new Date((now || Date.now()) + 7 * 3600e3);
    const n = Math.floor((Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - Date.UTC(local.getUTCFullYear(), 0, 0)) / 864e5);
    const g = 2 * Math.PI / 365 * (n - 1);
    const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    const lat = 13.4125 * RAD, lon = 103.867;
    const ha = Math.acos(Math.cos(90.833 * RAD) / (Math.cos(lat) * Math.cos(dec)) - Math.tan(lat) * Math.tan(dec)) / RAD;
    return { rise: 720 - 4 * (lon + ha) - eq + 420, set: 720 - 4 * (lon - ha) - eq + 420, date: local };
  }

  /* ---------- среда ---------- */
  const HAS_CLAUDE = !!(window.claude && typeof window.claude.use === 'function');
  let framed = false; try { framed = window.self !== window.top; } catch (e) { framed = true; }
  const IN_CLAUDE = HAS_CLAUDE || framed;
  const CAN_GPS = !IN_CLAUDE && 'geolocation' in navigator && window.isSecureContext !== false;

  /* ---------- состояние ---------- */
  const state = { tab: 'map', open: null, sort: store.get('sort', 'group'), q: '', wish: false, king: null, sel: null, pt: null, det: null };   /* wish — в списке только звёздочки, sel — выбранное место, pt — выбранная деталь { id, n }, det — чьи детали попросили показать */
  const visited = store.map('visited'), wish = store.map('wish'), notes = store.map('notes');   /* wish — звёздочки: что ещё хочется посмотреть */
  let depth = store.get('depth', 's');
  let pos = null;
  /* отметку ставит и снимает только mark: он сообщает о ней базе (cloud.js) */
  function mark(id, on) { store.put('visited', id, on ? Date.now() : null); AG.map.redraw(); AG.cloud.touch(); }

  function manualPos() {
    const m = store.get('here', null);
    if (m && byId[m.id] && Date.now() - m.ts < 4 * 3600e3) return { lat: byId[m.id].lat, lon: byId[m.id].lon, src: 'manual', id: m.id };
    return null;
  }
  function nearest(from) {
    const p = from || pos; if (!p) return [];
    return T.map(t => ({ t, d: dist(p, t) })).sort((a, b) => a.d - b.d);
  }
  /* Где я: самый маленький объект, в радиус которого попадаю (Байон внутри Ангкор-Тома важнее самого города). */
  function currentTemple() {
    if (!pos) return null;
    if (pos.src === 'manual') return byId[pos.id];
    let best = null;
    T.forEach(t => { if (dist(pos, t) <= t.r && (!best || t.r < best.r)) best = t; });
    return best;
  }
  /* «Скрыть посещённые»: одна кнопка на список, карту и расписание. «На карте только избранное» — места со звёздочкой, и только на карте; звёздочек нет — видно всё.
     gone — что сейчас не показываем, map — на карте. Место, в котором ты стоишь, не прячем: там ещё нужны метки и карточка */
  const hiding = () => store.get('hideSeen', false) === true, picky = () => store.get('onlyWish', false) === true && wished() > 0;
  function gone(map) {
    const s = new Set(hiding() ? Object.keys(visited) : []); if (map && picky()) T.forEach(t => { if (!wish[t.id]) s.add(t.id); });
    const here = s.size && currentTemple(); if (here) s.delete(here.id); return s;
  }
  function setHide(on) { store.set('hideSeen', on); AG.map.redraw(); if (!state.open && state.tab === 'temples') renderList(); if (!state.open && state.tab === 'day') renderDay(); }
  function setPicky(on) { store.set('onlyWish', on); paintDay(); AG.map.redraw(); if (on) { const off = gone(true); AG.map.seek(T.filter(t => wish[t.id] && !off.has(t.id)).map(t => t.id)); } }
  /* я не в поездке: до ближайшего места путеводителя больше 40 км. От Ангкор-Вата мерить нельзя: до Кох Кера от него 83 км */
  let farPos = null, farIs = false;
  function farFromPark() { if (pos !== farPos) { farPos = pos; farIs = !!pos && !T.some(t => dist(pos, t) < 40000); } return farIs; }

  /* ---------- детали: где стоят пункты «Что смотреть» ----------
     Место пункта — поле s (а если он сам отдельное место, ещё и o — id этого места): части { g: [x, y, …] в метрах карты, f: куда обращена деталь, v: куда с этой точки смотреть (азимуты), a: место примерное }. */
  const O = MAPD.origin || [103.859, 13.4412], K = MAPD.k || [108271, 110574];
  const xy = p => [(p.lon - O[0]) * K[0], (p.lat - O[1]) * K[1]];
  /* ближайшая к (x, y) точка части: [x, y, расстояние]; барельеф — ломаная, остальное — одна точка */
  function foot(g, x, y) {
    let b = [g[0], g[1], Math.hypot(g[0] - x, g[1] - y)];
    for (let i = 2; i < g.length; i += 2) {
      const ax = g[i - 2], ay = g[i - 1], dx = g[i] - ax, dy = g[i + 1] - ay, k = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))), px = ax + dx * k, py = ay + dy * k, d = Math.hypot(px - x, py - y);
      if (d < b[2]) b = [px, py, d];
    }
    return b;
  }
  /* от места p до детали: метры, азимут и ближайшая часть */
  function ptFrom(pt, p) {
    if (!pt || !pt.s || !p) return null; const [x, y] = xy(p); let best = null;
    pt.s.forEach(q => { const f = foot(q.g, x, y); if (!best || f[2] < best.d) best = { d: f[2], brg: (Math.atan2(f[0] - x, f[1] - y) / RAD + 360) % 360, q }; });
    return best;
  }
  /* насколько далеко от точки места лежат его детали: у Кох Кера — почти в четырёх километрах */
  const spread = {}; T.forEach(t => { const [x, y] = xy(t); let m = 50; (t.pts || []).forEach(pt => (pt.s || []).forEach(q => { for (let i = 0; i < q.g.length; i += 2) m = Math.max(m, Math.hypot(q.g[i] - x, q.g[i + 1] - y) + 50); })); spread[t.id] = m; });
  /* детали ближе lim метров, от ближней к дальней; id — только одного места */
  function nearPts(p, lim, id) {
    const out = []; if (!p) return out;
    (id ? [byId[id]] : T).forEach(t => { if (!id && dist(p, t) > lim + spread[t.id]) return; (t.pts || []).forEach((pt, n) => { const f = pt.o ? null : ptFrom(pt, p); if (f && f.d <= lim) out.push({ id: t.id, n, pt, d: f.d, brg: f.brg, q: f.q }); }); });
    return out.sort((a, b) => a.d - b.d);
  }
  /* куда повернуться лицом: к стене — против того, куда она обращена, с точки обзора — в её сторону */
  const lookAt = q => (q && q.f != null ? (q.f + 180) % 360 : q && q.v != null ? q.v : null);

  /* ---------- шапка: где я ---------- */
  function updateWhere() {
    const w = $('#where'), t = $('#where-t');
    w.classList.toggle('live', !!pos && pos.src === 'gps' && !pos.old);
    t.textContent = '';
    if (!pos) t.textContent = CAN_GPS ? 'Включить геопозицию' : 'Место не отмечено';
    else if (pos.src === 'manual') t.append('Отмечено: ', h('b', { text: byId[pos.id].name }));
    else {
      const cur = currentTemple(), n = nearest()[0];
      if (cur) t.append('Ты здесь: ', h('b', { text: cur.name }));
      else if (farFromPark()) t.append('До Ангкора ', h('b', { text: fmtDist(dist(pos, byId['angkor-wat'])) }));
      else t.append(h('b', { text: label(n.t) }), ' · ' + fmtDist(n.d));   /* без «Ближайший»: рядом в шапке стоит меню дня */
    }
    $('#z-me').hidden = !pos || pos.src !== 'gps' || !AG.map.onMap(pos);
  }
  $('#where').addEventListener('click', () => {
    if (!pos) { if (CAN_GPS) startGPS(); else go('temples'); return; }
    const cur = currentTemple();
    if (cur) openTemple(cur.id); else if (AG.map.onMap(pos)) { go('map'); AG.map.center(pos, 900); } else go('temples');
  });

  let watchId = null, lastList = 0, fixAt = 0, askAt = 0;   /* когда пришли последние координаты и когда их в последний раз ждали */
  function startGPS() {
    if (!CAN_GPS || watchId != null) return;
    if (!pos) $('#where-t').textContent = 'Определяю место…';
    AG.compass.ask(); listen();
  }
  function listen() {
    if (watchId != null) navigator.geolocation.clearWatch(watchId); askAt = Date.now();
    watchId = navigator.geolocation.watchPosition(p => {
      fixAt = askAt = Date.now(); store.set('gps', true);
      setPos({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy || 0, src: 'gps' });
    }, err => {
      /* слабый сигнал: прежнее место остаётся на карте, ждём дальше */
      if (err.code !== 1) { if (!pos) $('#where-t').textContent = 'Жду сигнал GPS…'; return; }
      navigator.geolocation.clearWatch(watchId); watchId = null; if (pos && pos.src === 'gps') pos = manualPos();
      updateWhere(); AG.map.redraw(); aimMap(); if (!pos) $('#where-t').textContent = 'Геопозиция запрещена';
      /* Насовсем или только сейчас? Из-за временного отказа не забываем, что геопозиция была включена */
      Promise.resolve(navigator.permissions ? navigator.permissions.query({ name: 'geolocation' }) : { state: 'denied' }).then(s => s.state === 'denied', () => true).then(no => { if (no) store.set('gps', false); });
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  }
  /* Раз в 10 секунд и при возврате на страницу. Приёмник замолчал — заводим его заново: после сна телефона браузер иногда перестаёт присылать координаты. Молчит две минуты — точка на карте сереет */
  function tend(quiet) {
    if (watchId == null || document.hidden) return; const now = Date.now();
    if (now - askAt > quiet) listen();
    if (pos && pos.src === 'gps' && !pos.old && now - fixAt > 120e3) { pos = Object.assign({}, pos, { old: true }); updateWhere(); AG.map.redraw(); }
  }
  /* луч взгляда нужен, пока на экране карта и на ней есть точка «я здесь» */
  const aimMap = () => AG.compass.use('map', state.tab === 'map' && !!pos && pos.src === 'gps' && !!AG.map.onMap(pos));
  let onMove = null, onMark = null;                 /* открытая карточка обновляет расстояния до деталей и кнопку «Был здесь» */
  function setPos(p) {
    pos = p; updateWhere(); aimMap(); AG.map.onPos(); AG.map.redraw(); AG.cam.onPos(); if (onMove) onMove();
    const now = Date.now();
    if (now - lastList > 5000) { lastList = now; if (state.tab === 'temples' && !state.open) renderList(); }
  }
  function markHere(id) {
    store.set('here', { id, ts: Date.now() });
    if (!pos || pos.src === 'manual') setPos(manualPos());
    lastList = 0;
  }

  /* ---------- день поездки: меню в шапке ---------- */
  /* dayPick: 'auto' — текущий день, '' — без маршрута, иначе id маршрута. Дни идут подряд от tripStart (ГГГГ-ММ-ДД).
     Эту дату вводит читатель, и хранится она только в его браузере: репозиторий публичный. */
  const DAYS = D.routes, MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const dayPick = () => { const p = store.get('dayPick', 'auto'); return p === '' || DAYS.some(r => r.id === p) ? p : 'auto'; };
  /* который сегодня день поездки по времени Ангкора: 0 — первый, меньше нуля — ещё не началась, null — дата не указана */
  function tripDay() { const d = Date.parse(store.get('tripStart', '')); return isNaN(d) ? null : Math.floor((Date.now() + 7 * 3600e3) / 864e5) - d / 864e5; }
  const autoRoute = () => DAYS[Math.max(0, Math.min(DAYS.length - 1, tripDay() || 0))];
  const dayRoute = () => DAYS.find(r => r.id === dayPick()) || autoRoute();
  function autoText() {
    const n = tripDay(), r = autoRoute().tab.replace(' ', '\u00a0'); if (n === null) return 'Укажи внизу дату первого дня, пока ' + r;
    const d = new Date(store.get('tripStart', ''));
    return n < 0 ? 'Поездка начнётся ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ', пока ' + r : n < DAYS.length ? 'Сегодня ' + r : 'Поездка закончилась, показан ' + r;
  }
  let shownDay = null; const dayId = () => (dayPick() === '' ? '' : dayRoute().id);
  function applyDay() {
    const id = shownDay = dayId();
    AG.map.setRoute(id, !!id); paintDay(); if (state.tab === 'day' && !state.open) renderDay();
  }
  /* на вкладке «День» расписание есть всегда, поэтому «Без маршрута» относится только к карте */
  function paintDay() {
    const b = $('#day-btn'), none = dayPick() === '' && state.tab !== 'day', only = picky() && state.tab === 'map';
    b.hidden = state.tab !== 'map' && state.tab !== 'day'; b.textContent = none ? 'Маршрут' : dayRoute().tab;
    if (only) b.insertAdjacentHTML('afterbegin', STAR);   /* звёздочка у меню: на карте не всё, и вернуть остальное можно здесь */
    b.setAttribute('aria-label', 'День поездки: ' + (none ? 'без маршрута' : dayRoute().tab + (dayPick() === 'auto' ? ', текущий' : '')) + (only ? '. На карте только избранное' : ''));
  }
  function chooseDay(p) { store.set('dayPick', p); closeSheet(); applyDay(); }
  function dayMenu(on) {
    const m = $('#daymenu'), b = $('#day-btn'); m.hidden = !on; m.textContent = ''; b.setAttribute('aria-expanded', String(on)); if (!on) return;
    const now = dayPick() === '' && state.tab === 'day' ? 'auto' : dayPick(), auto = h('span', { text: autoText() });
    const opt = (p, name, sub) => h('button', { class: 'dayopt', type: 'button', 'aria-pressed': String(p === now), onclick: () => {
      chooseDay(p); if (p !== 'auto' || tripDay() !== null) { dayMenu(false); b.focus(); return; }
      dayMenu(true); const f = $('#trip-start'); f.focus(); try { f.showPicker(); } catch (e) { /* старый браузер: поле просто в фокусе */ }
    } }, h('b', { text: name }), sub);
    const from = h('input', { type: 'date', id: 'trip-start', value: store.get('tripStart', '') });
    from.addEventListener('change', () => { store.set('tripStart', from.value); auto.textContent = autoText(); applyDay(); });
    m.append(h('div', { class: 'daylist' }, opt('auto', 'Текущий день', auto), h('hr'),
      DAYS.map(r => opt(r.id, r.tab + '. ' + r.name, h('span', { text: AG.map.routeText(r.id) }))),
      state.tab === 'map' ? opt('', 'Без маршрута') : null, h('hr'),
      h('label', { class: 'dayfrom' }, 'Первый день', from),
      h('label', { class: 'dayfrom' }, 'Скрыть посещённые', h('input', { type: 'checkbox', id: 'hide-seen', checked: hiding(), onchange: e => setHide(e.target.checked) })),
      h('label', { class: 'dayfrom' }, h('span', null, h('span', { text: 'На карте только избранное' }), wished() ? null : h('small', { text: 'звёздочек пока нет, их ставят в списке и в карточках' })), h('input', { type: 'checkbox', id: 'only-wish', checked: picky(), disabled: !wished(), onchange: e => setPicky(e.target.checked) }))));
    $('#only-wish').previousSibling.firstChild.insertAdjacentHTML('afterend', STAR); $('.dayopt[aria-pressed="true"]', m).focus();
  }
  $('#day-btn').addEventListener('click', () => dayMenu($('#daymenu').hidden));
  $('#daymenu').addEventListener('click', e => { if (e.target.id === 'daymenu') dayMenu(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#daymenu').hidden) { dayMenu(false); $('#day-btn').focus(); } });
  /* ---------- во весь экран ---------- */
  /* Прячет панели браузера: сам он их не уберёт, потому что страница не прокручивается. Кнопки нет там, где она не нужна
     (установлено на домашний экран) или не сработает (Safari на iPhone, встроенная страница без разрешения). */
  const fullBtn = $('#full-btn');
  function paintFull() { fullBtn.setAttribute('aria-label', document.fullscreenElement ? 'Показать панели браузера' : 'Во весь экран'); }
  fullBtn.hidden = !document.fullscreenEnabled || matchMedia('(display-mode: standalone)').matches;
  fullBtn.addEventListener('click', () => {
    const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    if (p) p.catch(() => {});   /* браузер отказал: всё остаётся как было */
  });
  document.addEventListener('fullscreenchange', paintFull); paintFull();

  /* ---------- вкладки и адрес ---------- */
  function setHash(name) { try { history.replaceState(null, '', '#' + name); } catch (e) { /* в песочнице адрес может быть недоступен */ } }
  function go(tab) {
    if (!TABS.includes(tab)) tab = 'map';
    closeSheet(true);
    if (state.tab === 'camera' && tab !== 'camera') AG.cam.leave();
    state.tab = tab;
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.id === 'v-' + tab));
    document.querySelectorAll('.tabs button').forEach(b => { if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    dayMenu(false); paintDay();
    if (tab === 'map') AG.map.resize(); aimMap();
    if (tab === 'temples') renderList();
    if (tab === 'day') renderDay();
    if (tab === 'camera') AG.cam.enter();
    setHash(tab); remember();
  }
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => go(b.dataset.tab)));
  function route() {
    const name = (location.hash || '').slice(1);
    if (TABS.includes(name)) { if (name !== state.tab || state.open) go(name); }
    else if (byId[name]) { if (state.open !== name) openTemple(name); }
  }
  window.addEventListener('hashchange', route);

  /* ---------- звёздочки ---------- */
  /* «хочу посмотреть»: одна и та же кнопка в списке, в карточке храма и в карточке на карте. От «Был здесь» не зависит: посещение звёздочку не снимает */
  const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.4l2.65 5.45 5.95.83-4.33 4.17 1.05 5.95L12 16.95 6.68 19.8l1.05-5.95L3.4 9.68l5.95-.83z"/></svg>';
  const wished = () => T.filter(t => wish[t.id]).length;
  function star(id, cls) {
    const b = h('button', { class: 'star' + (cls ? ' ' + cls : ''), type: 'button', 'data-id': id, 'aria-label': 'Хочу посмотреть: ' + label(byId[id]), onclick: e => { e.stopPropagation(); store.put('wish', id, wish[id] ? null : Date.now()); paintStars(); paintDay(); AG.map.redraw(); AG.cloud.touch(); } });
    b.innerHTML = STAR; paintStar(b); return b;
  }
  function paintStar(b) { const on = !!wish[b.dataset.id]; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
  function paintStars() {                          /* все звёздочки на экране и счётчик у списка; сняли последнюю, здесь или на другом телефоне, — «только избранное» выключается */
    if (!wished() && store.get('onlyWish', false)) store.set('onlyWish', false);
    document.querySelectorAll('.star').forEach(paintStar);
    const f = $('#wish-only'), n = wished(); if (f) { f.hidden = !n && !state.wish; f.lastChild.textContent = n; }
  }

  /* ---------- список ---------- */
  function renderList() {
    if (!wished()) state.wish = false;
    const root = $('#temples-root'); const keep = document.activeElement && document.activeElement.id === 'find';
    root.textContent = '';
    const done = T.filter(t => visited[t.id]).length;
    root.append(h('div', null, h('div', { class: 'eyebrow', text: T.length + ' мест · посещено ' + done }), h('h1', { class: 'title', text: 'Храмы' })));
    const find = h('input', { class: 'field', id: 'find', type: 'search', placeholder: 'Найти храм, короля или стиль', 'aria-label': 'Поиск по храмам', value: state.q, autocomplete: 'off' });
    find.addEventListener('input', () => { state.q = find.value; fill(); });
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Порядок' },
      h('button', { type: 'button', 'aria-pressed': String(state.sort === 'group'), onclick: () => setSort('group') }, 'По районам'),
      h('button', { type: 'button', 'aria-pressed': String(state.sort === 'near'), onclick: () => setSort('near') }, 'Рядом'));
    /* только отмеченные: кнопка появляется вместе с первой звёздочкой. Снял звёздочку в таком списке — строка остаётся до следующего открытия, чтобы промах можно было исправить */
    const only = h('button', { class: 'btn only' + (state.wish ? ' on' : ''), id: 'wish-only', type: 'button', 'aria-label': 'Только отмеченные звёздочкой', 'aria-pressed': String(state.wish), onclick: () => { state.wish = !state.wish; renderList(); remember(); } });
    only.innerHTML = STAR; only.append(h('span'));
    const body = h('div', { class: 'rows' });
    const hide = h('button', { class: 'btn sm hide', type: 'button', onclick: () => setHide(!hiding()) }, hiding() ? 'Показать посещённые' + (done ? ' · ' + done : '') : 'Скрыть посещённые');
    root.append(find, h('div', { class: 'segrow' }, seg, only), hide, body);
    function setSort(sr) { state.sort = sr; store.set('sort', sr); renderList(); }
    function row(t, d) {
      return h('div', { class: 'trow' + (visited[t.id] ? ' vis' : '') + (currentTemple() === t ? ' here' : '') }, h('button', { class: 'open', type: 'button', onclick: () => openTemple(t.id) },
        h('span', { class: 'mark' }), h('span', { class: 'nm', text: t.name }),
        h('span', { class: 'rt', text: d != null ? (d < 5 ? 'здесь' : fmtDist(d)) : '≈ ' + fmtDur(t.dur) }),
        h('span', { class: 'sub', text: brief(t) })), star(t.id));
    }
    function fill() {
      body.textContent = '';
      const q = state.q.trim().toLowerCase(), off = q ? new Set() : gone();   /* поиск находит и скрытое */
      const fits = t => (!state.wish || wish[t.id]) && (!q || (t.name + ' ' + t.latin + ' ' + (t.kingName || '') + ' ' + (t.style || '') + ' ' + (KINDS[t.kind] || '')).toLowerCase().includes(q));
      const ok = t => !off.has(t.id) && fits(t);
      if (state.sort === 'near') {
        if (!pos || farFromPark()) {
          body.append(h('p', { class: 'muted small', style: 'padding:10px 0', text: pos ? 'Ты далеко от Ангкора, поэтому список идёт по районам.' : (CAN_GPS ? 'Включи геопозицию в шапке, и список выстроится по расстоянию от тебя.' : 'Открой карточку храма, в котором находишься, и нажми «Я здесь». Список выстроится по расстоянию от него.') }));
          T.filter(ok).forEach(t => body.append(row(t)));
        } else nearest().filter(n => ok(n.t)).forEach(n => body.append(row(n.t, n.d)));
      } else {
        Object.keys(GROUPS).forEach(gk => {
          const all = T.filter(t => t.group === gk && fits(t)), items = all.filter(ok); if (!all.length) return;   /* скрыто всё — остаётся название района со счётом */
          body.append(h('div', { class: 'group-h' }, h('h2', { text: GROUPS[gk] }), h('span', { class: 'small muted', text: all.filter(t => visited[t.id]).length + ' из ' + all.length })));
          items.forEach(t => body.append(row(t, pos && !farFromPark() ? dist(pos, t) : null)));
        });
      }
      if (!body.children.length) body.append(h('p', { class: 'muted', style: 'padding:14px 0', text: state.wish ? 'Среди отмеченных звёздочкой такого нет.' : 'Ничего не нашлось. Попробуй короче: «пром», «джаяварман».' }));
    }
    fill(); paintStars();
    if (keep) { find.focus(); find.setSelectionRange(find.value.length, find.value.length); }
  }

  /* ---------- голос ---------- */
  /* Готовые записи (audio.js, папка audio/) есть для названия, короткого и среднего текста. Запись годится, только если
     текст с тех пор не менялся: это проверяет свёртка. Остальное читает голос телефона, внутри Claude — голос Claude. */
  const CLIPS = !IN_CLAUDE && window.ANGKOR_AUDIO && window.ANGKOR_AUDIO.clips ? window.ANGKOR_AUDIO : null;
  const Voice = { kind: null, t: null, on: false, queue: [], el: null, run: 0, file: false, id: null };
  const textHash = s => { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return (x >>> 0).toString(36); };
  function clipUrl(id, k, text) { const c = CLIPS && CLIPS.clips[id] && CLIPS.clips[id][k]; return c && c[1] === textHash(text) ? CLIPS.dir + id + '-' + k + '-' + c[0] + '.mp3' : null; }
  function initVoice() {
    const done = () => { if (!Voice.kind && !IN_CLAUDE && 'speechSynthesis' in window) Voice.kind = 'web'; refreshVoice(); };
    if (!HAS_CLAUDE) return done();
    window.claude.use('tts').then(t => {
      if (t) { Voice.kind = 'claude'; Voice.t = t; if (t.onState) t.onState(s => { Voice.on = s.state === 'speaking' || s.state === 'paused'; refreshVoice(); }); }
      done();
    }, done);
  }
  /* Браузер разрешает звук только в ответ на касание, а запись начинает играть позже, когда скачается.
     Поэтому в самом касании проигрываем тишину: после этого тот же проигрыватель можно запускать из кода. */
  let silence = null;
  function primeVoice() {
    if (!CLIPS || Voice.on) return;
    if (!Voice.el) Voice.el = new Audio();
    if (!silence) {
      const n = 400, b = new Uint8Array(44 + n).fill(128), v = new DataView(b.buffer);
      [0x52494646, 36 + n, 0x57415645, 0x666d7420, 16, 0x01000100, 8000, 8000, 0x01000800, 0x64617461, n].forEach((x, i) => v.setUint32(i * 4, x, [1, 4, 6, 7, 10].includes(i)));
      silence = URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
    }
    try { Voice.el.src = silence; const pr = Voice.el.play(); if (pr) pr.catch(() => {}); } catch (e) { /* звук запрещён: останется голос телефона */ }
  }
  /* paras — абзацы; id и keys — место и то, чему абзацы соответствуют в записях: n — название, s и m — тексты */
  function speak(paras, id, keys) {
    if (Voice.on) { stopVoice(); return; }
    const urls = keys ? paras.map((p, i) => clipUrl(id, keys[i], p)) : [];
    if (urls.length && (urls.every(Boolean) || (!Voice.kind && urls.some(Boolean)))) { primeVoice(); playClips(urls.filter(Boolean), paras, id); }
    else talk(paras, id);
  }
  function playClips(urls, paras, id) {
    const a = Voice.el || (Voice.el = new Audio()), run = ++Voice.run, live = () => run === Voice.run && Voice.on;
    Voice.on = true; Voice.file = true; Voice.id = id; refreshVoice();
    const blobs = urls.map(u => fetch(u).then(r => (r.ok ? r.blob() : Promise.reject(new Error(r.status)))));
    blobs.forEach(b => b.catch(() => {}));
    let src = null;
    const drop = () => { if (src) URL.revokeObjectURL(src); src = null; };
    const end = () => { drop(); if (live()) { Voice.on = false; refreshVoice(); } };
    /* записи нет ни в сети, ни в кэше: дочитывает голос телефона */
    const fail = i => { drop(); if (!live()) return; Voice.on = false; if (Voice.kind) talk(paras.slice(paras.length - urls.length + i), id); else refreshVoice(); };
    const next = i => {
      if (!live()) return drop();
      if (i >= urls.length) return end();
      blobs[i].then(b => {
        if (!live()) return;
        drop(); src = URL.createObjectURL(b);
        a.onended = () => { if (a.ended) next(i + 1); }; a.onerror = () => fail(i);
        a.src = src; const pr = a.play(); if (pr) pr.catch(() => fail(i));
      }, () => fail(i));
    };
    next(0);
    try {
      const ms = navigator.mediaSession, t = byId[id];
      if (ms && window.MediaMetadata) { ms.metadata = new MediaMetadata({ title: t ? t.name : 'Ангкор', artist: 'Путеводитель по Ангкору', artwork: [{ src: 'icon-512.png', sizes: '512x512', type: 'image/png' }] }); ms.setActionHandler('pause', stopVoice); ms.setActionHandler('stop', stopVoice); }
    } catch (e) { /* без плашки на экране блокировки */ }
  }
  function talk(paras, id) {
    Voice.file = false; Voice.id = id || null;
    if (Voice.kind === 'claude') {
      Voice.on = true; refreshVoice();
      Voice.t.speak(paras.map(text => ({ text: text.slice(0, 1900), language: 'ru' }))).catch(() => {}).then(() => { Voice.on = false; refreshVoice(); });
    } else if (Voice.kind === 'web') {
      /* по абзацу за раз: длинные тексты браузер обрывает */
      Voice.queue = paras.slice(); Voice.on = true; refreshVoice();
      const next = () => {
        if (!Voice.on || !Voice.queue.length) { Voice.on = false; refreshVoice(); return; }
        const u = new SpeechSynthesisUtterance(Voice.queue.shift()); u.lang = 'ru-RU'; u.onend = next; u.onerror = () => { Voice.on = false; refreshVoice(); };
        speechSynthesis.speak(u);
      };
      speechSynthesis.cancel(); next();
    }
  }
  function stopVoice() {
    const file = Voice.file;
    Voice.on = false; Voice.queue = []; Voice.run++;
    try { if (file) { if (Voice.el) Voice.el.pause(); } else if (Voice.kind === 'claude') Voice.t.stop(); else if (Voice.kind === 'web') speechSynthesis.cancel(); } catch (e) { /* нечего останавливать */ }
    refreshVoice();
  }
  function refreshVoice() {
    document.querySelectorAll('[data-listen]').forEach(b => {
      const txt = Voice.on ? 'Остановить' : 'Слушать'; b.hidden = !Voice.kind && !CLIPS;
      if (b.dataset.listen === 'icon') { b.textContent = Voice.on ? '■' : '▶'; b.setAttribute('aria-label', txt); } else b.textContent = txt;
    });
    document.querySelectorAll('[data-voice]').forEach(b => { b.hidden = !Voice.kind && !CLIPS; });
  }
  /* Кладёт записи в постоянный кэш, чтобы рассказ звучал без сети; лишние, от прежних текстов, убирает. */
  const AUDIO_CACHE = 'angkor-audio-v1';
  async function voicePack() {
    if (!CLIPS || !window.caches) return false;
    const c = await caches.open(AUDIO_CACHE), want = new Set();
    T.forEach(t => ['n', 's', 'm'].forEach(k => { const u = clipUrl(t.id, k, k === 'n' ? t.name + '.' : t[k]); if (u) want.add(new URL(u, document.baseURI).href); }));
    for (const url of want) if (!(await c.match(url))) { const r = await fetch(url); if (!r.ok) return false; await c.put(url, r); }
    (await c.keys()).forEach(k => { if (!want.has(k.url)) c.delete(k); });
    return true;
  }

  /* ---------- Claude внутри приложения Claude: вопросы и распознавание ---------- */
  const AI = { ready: false, kind: null, sample: null, images: false };
  function initAI() {
    const done = () => { AI.ready = true; refreshAsk(); AG.cam.onAI(); };
    if (!HAS_CLAUDE) return done();
    window.claude.use('sample').then(sm => {
      if (!sm) return done();
      AI.kind = 'claude'; AI.sample = sm;
      Promise.resolve().then(() => sm.limits()).then(l => { AI.images = !!(l && l.images); }, () => { AI.images = false; }).then(done);
    }, done);
  }
  async function ask(prompt, blob) {
    if (AI.kind !== 'claude') throw { code: 'no_ai' };
    const opts = { modelTier: 'default', cache: false }; if (blob) opts.images = [blob];
    const r = await AI.sample(prompt, opts);
    return (r && r.text) || '';
  }
  function aiError(e) {
    const c = e && e.code;
    if (c === 'not_granted') return 'Этой странице не разрешили обращаться к Claude. Разреши доступ и повтори.';
    if (c === 'rate_limited') return 'Слишком много запросов подряд. Подожди минуту и повтори.';
    if (c === 'no_ai') return 'Распознавание сейчас недоступно.';
    return 'Не получилось' + (e && e.message ? ': ' + e.message : '') + '. Проверь связь и повтори.';
  }

  /* ---------- карточка ---------- */
  /* раздел, который открывают по желанию: заголовок виден всегда, рядом — сколько внутри */
  const fold = (title, count, open, ...body) => h('details', { class: 'fold', open }, h('summary', { class: 'sec-h' }, title, count ? h('span', { text: count }) : null), body);
  /* модель храма в шапке: крутится пальцем, касание ведёт на карту */
  function turntable(id, still) {
    const cv = h('canvas', { class: 'model', width: 1, height: 1, role: 'img', 'aria-label': 'Схематичная модель: ' + byId[id].name }), calm = still || window.matchMedia('(prefers-reduced-motion: reduce)').matches, END = -28;
    let rot = calm ? END : END - 70, raf = 0, drag = null, t0 = 0;
    const paint = () => AG.map.portrait && AG.map.portrait(id, cv, { rot, tilt: 60 });
    const spin = now => { raf = 0; if (!cv.isConnected || drag) return; t0 = t0 || now; const k = Math.min(1, (now - t0) / 1100); rot = END - 70 * Math.pow(1 - k, 3); paint(); if (k < 1) raf = requestAnimationFrame(spin); };
    cv.addEventListener('pointerdown', e => { drag = { x: e.clientX, moved: 0 }; try { cv.setPointerCapture(e.pointerId); } catch (er) { /* указатель уже отпущен */ } });
    cv.addEventListener('pointermove', e => { if (!drag) return; const dx = e.clientX - drag.x; drag.x = e.clientX; drag.moved += Math.abs(dx); if (drag.moved < 5) return; rot -= dx * 0.8; if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); }); });
    cv.addEventListener('pointerup', () => { const tap = drag && drag.moved < 5; drag = null; if (tap && AG.map.onMap(byId[id])) AG.map.showOn(id); });
    cv.addEventListener('pointercancel', () => { drag = null; });
    return { el: cv, start() { const r = cv.getBoundingClientRect(), q = Math.min(window.devicePixelRatio || 1, 2.5); cv.width = Math.round(r.width * q); cv.height = Math.round(r.height * q); if (!paint()) { cv.remove(); return; } if (!calm) raf = requestAnimationFrame(spin); } };
  }
  /* заголовок места: название, краткая справка и модель. Один и тот же в карточке и в результате камеры; still — без вступительного поворота */
  function heading(t, tag, still) {
    const model = turntable(t.id, still), title = h(tag || 'h1', { class: 'title', text: t.name });
    const faith = [t.faith && t.faith !== '—' ? t.faith : null, t.style ? 'стиль ' + t.style : null].filter(Boolean).join(' · ');
    return { title, start: model.start, el: h('div', { class: 'hero' + (t.name.length > 13 ? ' long' : '') }, title,
      h('div', { class: 'who' },
        h('div', { class: 'latin', text: t.latin }),
        h('div', { text: facts(t, t.built) }),
        t.kingName ? h('div', { text: builder(t) }) : null,
        faith ? h('div', { class: 'muted', text: faith }) : null),
      model.el) };
  }
  const TICKET = { separate: 'отдельный', free: 'не нужен' };
  const PIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 0 1 13 0c0 4.9-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/></svg>';
  /* важность пункта: 1 — главное, 2 — стоит посмотреть, 3 — можно пропустить. Знаки в списке те же, что у меток на карте: сплошной кружок в кольце, тонкий контур, мелкий серый */
  const lv = p => p.r || 2, LVL = ['', 'главное', 'стоит посмотреть', 'можно пропустить'];
  function legend(list) {                           /* «главное 5, ещё 11, можно пропустить 7»; если все пункты равны (касса), показывать нечего */
    const n = v => list.filter(p => lv(p) === v).length; if (n(2) === list.length) return null;
    return h('span', { class: 'lg' }, [1, 2, 3].filter(n).map(v => h('span', { class: 'v' + v }, h('i'), (v === 2 && n(1) ? 'ещё' : LVL[v]) + '\u00a0' + n(v))));
  }
  /* пункт «Что смотреть»: номер, название, где стоит, описание; метка ведёт к нему на карту. shut — свёрнут, раскрывается касанием в любом месте, сворачивается касанием названия; у того, что можно пропустить, видно почему */
  function pointEl(id, i, shut) {
    const p = byId[id].pts[i], v = lv(p), pin = p.s ? h('button', { class: 'pin', type: 'button', 'aria-label': 'Показать на карте: ' + p.t, onclick: () => AG.map.showPt(id, i) }) : null; if (pin) pin.innerHTML = PIN;
    const e = h('div', { class: 'pt v' + v + (shut ? ' shut' : ''), 'data-id': id, 'data-n': i, 'data-k': i + 1, onclick: shut ? ev => { const s = e.classList.contains('shut'); if (s || ev.target.closest('h4')) roll(e, !s); } : null },
      h('h4', null, shut ? h('button', { type: 'button', 'aria-expanded': 'false' }, p.t) : p.t), pin,
      p.y ? h('div', { class: 'why', text: p.y }) : null, h('div', { class: 'w' }, h('b', { class: 'dst' }), p.w), h('p', { text: p.d }), AG.pics.row(id, p.t)); return e;
  }
  function roll(e, shut) { const b = e.querySelector('h4 button'); if (b) { e.classList.toggle('shut', shut); b.setAttribute('aria-expanded', String(!shut)); } }
  /* сколько до каждого из показанных пунктов и в какую сторону */
  function paintDst(root) { root.querySelectorAll('.pt').forEach(e => { const f = pos && pos.src === 'gps' ? ptFrom(byId[e.dataset.id].pts[e.dataset.n], pos) : null; e.querySelector('.dst').textContent = f && f.d < 1500 ? fmtNear(f.d, pos.acc) + (f.d > 12 ? ', ' + windName(f.brg) : '') + ' · ' : ''; }); }
  /* n — открыть карточку сразу на пункте «Что смотреть» с этим номером (с нуля) */
  function openTemple(id, n) {
    const t = byId[id]; if (!t) return;
    stopVoice(); onMove = onMark = null;
    state.open = id; remember();
    const sh = $('#sheet'); sh.textContent = ''; sh.hidden = false; sh.scrollTop = 0; sh.classList.remove('deep');
    setHash(id);

    /* справка в одну строку: часы, время на осмотр, билет, расстояние */
    const strip = h('div', { class: 'strip' });
    const paintStrip = () => {
      const near = pos && !farFromPark() ? (currentTemple() === t ? [pos.src === 'gps' ? 'ты здесь' : 'отмечено', 'место'] : [fmtDist(dist(pos, t)), pos.src === 'gps' ? 'от тебя' : 'от отметки']) : null;
      strip.textContent = '';
      strip.append(...[[hoursText(t), 'часы'], ['≈ ' + fmtDur(t.dur), 'на осмотр'], [TICKET[t.ticket] || 'общий', 'билет'], near].filter(Boolean).map(x => h('div', null, h('b', { text: x[0] }), h('span', { text: x[1] }))));
    };
    paintStrip();

    const visBtn = h('button', { class: 'btn sm', type: 'button' });
    const paintVis = () => { visBtn.textContent = visited[id] ? '✓ Был здесь' : 'Был здесь'; visBtn.classList.toggle('on', !!visited[id]); visBtn.setAttribute('aria-pressed', String(!!visited[id])); };
    visBtn.addEventListener('click', () => { mark(id, !visited[id]); paintVis(); });
    paintVis(); onMark = paintVis;
    const hereBtn = h('button', { class: 'btn sm', type: 'button' });
    const paintHere = () => { const on = pos && pos.src === 'manual' && pos.id === id; hereBtn.textContent = on ? '● Я здесь' : 'Я здесь'; hereBtn.classList.toggle('on', !!on); hereBtn.hidden = !!pos && pos.src === 'gps'; };
    hereBtn.addEventListener('click', () => { markHere(id); paintHere(); paintStrip(); });
    paintHere();

    /* когда идти: две строки, остальное по нажатию */
    const more = h('button', { class: 'more', type: 'button', hidden: true, onclick: () => { when.classList.remove('cut'); more.hidden = true; } }, 'ещё');
    const when = t.light ? h('div', { class: 'when cut' }, h('p', null, h('b', { text: 'Когда идти. ' }), t.light), more) : null;

    const txt = h('div', { class: 'txt' });
    const spoken = () => (depth === 's' ? [t.s] : depth === 'm' ? [t.m] : paragraphs(t));
    const paintTxt = () => {
      txt.textContent = '';
      if (depth === 's') txt.append(h('p', { text: t.s }));
      else if (depth === 'm') txt.append(h('p', { text: t.m }));
      else (t.l || []).forEach(x => {
        if (typeof x === 'string') txt.append(h('p', { text: x }));
        else { if (x.h) txt.append(h('h3', { text: x.h })); (x.p || []).forEach(p => txt.append(h('p', { text: p }))); }
      });
      seg.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.d === depth)));
    };
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Подробность рассказа' },
      [['s', '30 секунд'], ['m', '3 минуты'], ['l', 'Подробно']].map(o => h('button', { type: 'button', 'data-d': o[0], onclick: () => { depth = o[0]; store.set('depth', depth); stopVoice(); paintTxt(); } }, o[1])));
    paintTxt();
    const listen = h('button', { class: 'btn play', 'data-listen': 'icon', type: 'button', hidden: true, onclick: () => speak([t.name + '.'].concat(spoken()), id, depth === 'l' ? null : ['n', depth]) }, '▶');

    /* что смотреть: главное раскрыто, что можно пропустить — строкой с причиной; в длинном списке и остальное строками. Порядок и номера — по ходу осмотра, как на карте */
    const all = t.pts || [], long = all.filter(p => lv(p) < 3).length > 8, shut = p => lv(p) > (long ? 1 : 2), pts = h('div', { class: 'pts' }, all.map((p, i) => pointEl(id, i, shut(p)))); paintDst(pts); onMove = () => paintDst(pts);
    if (all[n]) roll(pts.children[n], false);
    const rest = all.filter(shut).length > 1 ? h('button', { class: 'btn sm wide', type: 'button', onclick: () => { [...pts.children].forEach(e => roll(e, false)); rest.remove(); } }, 'Раскрыть все описания') : null;
    const placed = all.some(p => p.s) && AG.map.onMap(t);

    const near = T.filter(o => o !== t && o.id !== t.parent).map(o => ({ t: o, d: dist(t, o) })).sort((a, b) => a.d - b.d).slice(0, 6);
    const kids = T.filter(o => o.parent === id), chip = (o, text, cls) => h('button', { class: 'chip' + (cls || ''), type: 'button', onclick: () => openTemple(o.id) }, text);
    const note = h('textarea', { class: 'field', id: 'note', placeholder: 'Что запомнилось, что доснять, куда вернуться', 'aria-label': 'Заметки о храме' });
    note.value = notes[id] || '';
    note.addEventListener('input', () => { store.put('notes', id, note.value.trim() ? note.value : null); });

    const askOut = h('p', { class: 'answer', hidden: true });
    const askIn = h('input', { class: 'field', id: 'ask-q', type: 'text', placeholder: 'Например: почему храм смотрит на запад?', 'aria-label': 'Вопрос о храме', autocomplete: 'off' });
    const askBtn = h('button', { class: 'btn', type: 'button' }, 'Спросить');
    const doAsk = async () => {
      const q = askIn.value.trim(); if (!q || askBtn.disabled) return;
      askBtn.disabled = true; askOut.hidden = false; askOut.className = 'answer muted'; askOut.textContent = 'Думаю…';
      try {
        const a = await ask('Ты гид по храмам Ангкора. Посетитель стоит в месте «' + t.name + '» (' + t.latin + '). Справка: ' + t.m + '\n\nВопрос посетителя: ' + q + '\n\nОтветь по-русски, обращаясь на «ты», коротко и по делу, не больше 120 слов. Если точно не знаешь, так и скажи.');
        askOut.className = 'answer'; askOut.textContent = a.trim() || 'Ответ пустой. Попробуй спросить иначе.';
      } catch (e) { askOut.className = 'answer status bad'; askOut.textContent = aiError(e); }
      askBtn.disabled = false;
    };
    askBtn.addEventListener('click', doAsk);
    askIn.addEventListener('keydown', e => { if (e.key === 'Enter') doAsk(); });
    const askBox = h('div', { id: 'ask-box', hidden: true, class: 'sec' },
      h('h2', { class: 'sec-h', text: 'Спросить про это место' }), h('div', { class: 'askrow' }, askIn, askBtn), askOut);

    const links = (t.sources || []).filter(x => x && /^https:\/\//.test(x.url || '')), top = heading(t);
    const sec = (title, side, ...body) => h('section', { class: 'sec' }, h('h2', { class: 'sec-h' }, title, side), body);
    sh.append(
      h('div', { class: 'sheet-bar' },
        h('button', { class: 'btn quiet', type: 'button', onclick: () => closeSheet() }, '← Назад'),
        h('b', { class: 'bar-t', 'aria-hidden': 'true', text: label(t) }),
        AG.map.onMap(t) ? h('button', { class: 'btn quiet', type: 'button', onclick: () => AG.map.showOn(id) }, 'На карте') : h('span', { class: 'hint', text: 'За краем карты' })),
      h('div', { class: 'pad' },
        top.el, strip, when,
        h('div', { class: 'acts' }, star(id, 'btn sm'), visBtn, hereBtn, h('button', { class: 'btn sm', type: 'button', onclick: () => { AG.cam.preset(id); go('camera'); } }, 'Камера')),
        h('div', { class: 'segrow' }, seg, listen), txt, AG.pics.row(id, '', 'big'),
        all.length ? sec('Что смотреть', placed ? h('button', { class: 'lnk', type: 'button', onclick: () => AG.map.showDetails(id) }, all.length + ' на карте') : h('span', { text: all.length }), legend(all), pts, rest) : null,
        t.tips && t.tips.length ? sec('Практика', null, h('ul', { class: 'tips' }, t.tips.map(x => h('li', { text: x })))) : null,
        kids.length ? sec('Внутри', h('span', { text: kids.length }), h('div', { class: 'chips' }, kids.map(k => chip(k, label(k))))) : null,
        sec('Рядом', h('a', { href: 'https://www.google.com/maps/search/?api=1&query=' + t.lat + ',' + t.lon, target: '_blank', rel: 'noopener' }, 'Google Maps ↗'),
          h('div', { class: 'chips line' }, t.parent && byId[t.parent] ? chip(byId[t.parent], 'внутри: ' + label(byId[t.parent]), ' up') : null, near.map(n => chip(n.t, label(n.t) + ' · ' + fmtDist(n.d))))),
        askBox,
        fold('Мои заметки', null, !!notes[id], note),
        t.unc && t.unc.length ? fold('Спорное и непроверенное', t.unc.length, false, h('ul', { class: 'tips unc' }, t.unc.map(x => h('li', { text: x })))) : null,
        links.length ? fold('Ссылки по теме', links.length, false, h('p', { class: 'hint', text: 'Найдены поиском. Текст по ним целиком не сверялся: что сверено, сказано выше.' }),
          h('ul', { class: 'srcs' }, links.map(x => h('li', null, h('a', { href: x.url, target: '_blank', rel: 'noopener', text: x.title || x.url }))))) : null
      ));
    if (when) { const q = when.firstChild; more.hidden = q.scrollHeight <= q.clientHeight + 2; if (more.hidden) when.classList.remove('cut'); }
    sh.onscroll = () => sh.classList.toggle('deep', top.title.getBoundingClientRect().bottom < sh.getBoundingClientRect().top + 44);
    top.start(); refreshVoice(); refreshAsk();
    const goal = n != null && pts.children[n]; if (goal) { sh.scrollTop = goal.getBoundingClientRect().top - sh.getBoundingClientRect().top - 64; goal.classList.add('hit'); }
  }
  function refreshAsk() { const b = $('#ask-box'); if (b) b.hidden = !(AI.ready && AI.kind); }
  function closeSheet(silent) {
    if (!state.open) return;
    stopVoice(); state.open = null; onMove = onMark = null; remember();
    const sh = $('#sheet'); sh.hidden = true; sh.textContent = '';
    if (!silent) {
      setHash(state.tab);
      if (state.tab === 'temples') renderList();
      if (state.tab === 'day') renderDay();
      if (state.tab === 'map') AG.map.redraw();
    }
  }

  /* ---------- эпохи ---------- */
  function kingTemples(e) {
    const own = T.filter(t => t.king === e.id);
    (e.temples || []).forEach(id => { if (byId[id] && !own.includes(byId[id])) own.push(byId[id]); });
    return own.sort((a, b) => (a.tier || 3) - (b.tier || 3));
  }
  function renderTimeline() {
    const root = $('#timeline-root');
    root.append(h('div', null, h('div', { class: 'eyebrow', text: '802–1431 и после' }), h('h1', { class: 'title', text: 'Эпохи' })),
      h('p', { class: 'muted', text: 'Шесть веков строительства по порядку. Нажми на храм, чтобы открыть карточку, или покажи все постройки короля на карте.' }));
    const tl = h('div', { class: 'tl' });
    D.timeline.forEach(e => {
      const isK = e.type === 'king', ts = isK ? kingTemples(e) : [];
      tl.append(h('div', { class: 'tl-item' + (isK ? '' : ' ev') },
        h('div', { class: 'yr', text: e.y }),
        h('div', null,
          h('h3', { text: e.name }), h('div', { class: 'yrs', text: e.years + (e.tag ? ' · ' + e.tag : '') }), h('p', { text: e.text }),
          ts.length ? h('div', { class: 'chips' },
            ts.map(t => h('button', { class: 'chip', type: 'button', onclick: () => openTemple(t.id) }, label(t))),
            h('button', { class: 'chip', type: 'button', style: 'color:var(--accent);border-color:var(--accent)', onclick: () => AG.map.setKing({ name: e.name, temples: ts.map(t => t.id) }) }, 'На карте →')) : null)));
    });
    root.append(tl);
  }

  /* ---------- день ---------- */
  const BIKE_KMH = 13;   /* спокойный темп по ровной дороге, оценка */
  const START_OPTS = [285, 300, 310, 330, 345, 360, 390, 420, 425, 430, 450, 480, 540];
  const routable = sp => (sp.id && byId[sp.id]) || (sp.label && sp.label.includes('Сием-Рип'));
  /* Время и расстояние между двумя остановками маршрута по дорогам (из данных карты); null, если посчитать нельзя. */
  function legBetween(R, a, b) {
    const legs = MAPD.routes[R.id]; if (!legs) return null;
    const seq = R.stops.filter(routable), ia = seq.indexOf(a), ib = seq.indexOf(b);
    if (ia < 0 || ib <= ia || ib - 1 >= legs.length) return null;
    let min = 0, km = 0, walk = true;
    for (let i = ia; i < ib; i++) {
      if (legs[i].off) return null;   /* точка за краем карты */
      min += legs[i].min; km += legs[i].km; walk = walk && legs[i].walk;
    }
    return { min, km, walk };
  }
  function renderDay() {
    const root = $('#day-root'); root.textContent = '';
    const sun = sunTimes(), dstr = sun.date.getUTCDate() + ' ' + MONTHS[sun.date.getUTCMonth()], R = dayRoute();
    const mainOnly = store.get('mainOnly', false);
    const starts = store.get('starts', {}), start = starts[R.id] || R.start;

    root.append(h('div', null, h('div', { class: 'eyebrow', text: 'Сегодня в Ангкоре, ' + dstr }), h('h1', { class: 'title', text: 'День' })),
      h('div', { class: 'card' }, h('div', { class: 'sunrow' },
        h('div', null, h('span', { class: 'small muted', text: 'Рассвет' }), h('b', { text: fmtTime(sun.rise) })),
        h('div', null, h('span', { class: 'small muted', text: 'Закат' }), h('b', { text: fmtTime(sun.set) }))),
        h('p', { class: 'small muted', text: 'Небо светлеет минут за 25 до восхода. У прудов Ангкор-Вата места занимают к ' + fmtTime(sun.rise - 65) + '.' })));

    const stops = R.stops.filter(sp => !(mainOnly && sp.opt));
    let t = start, totalKm = 0; const rows = [];
    stops.forEach((sp, i) => {
      const tm = sp.id ? byId[sp.id] : null; const warn = [];
      if (sp.at != null) t = Math.max(t, sp.at);   /* at — время из плана: раньше него не начинаем */
      if (tm && tm.open != null && t < tm.open) {
        if (sp.at != null) warn.push('По сайту APSARA открывается в ' + fmtTime(tm.open) + ', путеводители пишут 6:00. Уточни в кассе.');
        else { warn.push('Открывается в ' + fmtTime(tm.open) + ', придётся подождать.'); t = tm.open; }
      }
      const arr = t;
      if (sp.sun === 'rise' && sp.id === 'angkor-wat' && arr > sun.rise - 45) warn.push('Рассвет в ' + fmtTime(sun.rise) + '. Чтобы занять место, приезжай к ' + fmtTime(sun.rise - 65) + '.');
      else if (sp.sun === 'rise' && arr > sun.rise) warn.push('Рассвет в ' + fmtTime(sun.rise) + ', ты не успеваешь.');
      if (sp.sun === 'set') {
        if (arr > sun.set - 15) warn.push('Закат в ' + fmtTime(sun.set) + ', ты не успеваешь. Сократи маршрут или выезжай раньше.');
        else if (sp.id === 'phnom-bakheng' && arr > 16 * 60 + 30) warn.push('После 16:30 наверх могут уже не пустить: число людей там ограничивали.');
        else if (arr < sun.set - 150) warn.push('До заката больше двух с половиной часов. Выезжай позже или добавь остановку.');
      }
      if (tm && tm.close != null && arr + sp.min > tm.close + 5 && sp.sun !== 'set') warn.push('Закрывается в ' + fmtTime(tm.close) + ', времени не хватит.');
      t = arr + sp.min; if (sp.sun === 'set') t = Math.max(t, sun.set + 10);
      const nx = stops[i + 1], leg = nx ? legBetween(R, sp, nx) : null;
      const bike = sp.bike && leg && !leg.walk;
      const goMin = !nx ? 0 : bike ? Math.round(leg.km / BIKE_KMH * 60) : leg ? leg.min : (sp.go || 0);
      if (leg) totalKm += leg.km;
      rows.push({ sp, tm, arr, warn, leg, goMin, bike, last: !nx });
      t += goMin;
    });
    const end = t, off = gone(), cut = r => !!r.tm && off.has(r.tm.id), left = rows.filter(r => !cut(r));
    rows.forEach((r, i) => { r.leads = !r.last && !cut(rows[i + 1]); });   /* дорогу к скрытой остановке не показываем */

    const sel = h('select', { class: 'field', id: 'day-start', 'aria-label': 'Время выезда' }, START_OPTS.map(m => h('option', { value: m }, 'Выезд в ' + fmtTime(m))));
    sel.value = String(START_OPTS.includes(start) ? start : R.start);
    sel.addEventListener('change', () => { store.put('starts', R.id, +sel.value); renderDay(); });
    root.append(h('div', { class: 'card' },
      h('h3', { text: R.tab + '. ' + R.name }),
      h('p', { class: 'small muted', text: R.sub + '.' }),
      h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:8px' }, sel,
        !R.stops.some(sp => sp.opt) ? null : h('button', { class: 'btn' + (mainOnly ? ' on' : ''), type: 'button', 'aria-pressed': String(mainOnly), onclick: () => { store.set('mainOnly', !mainOnly); renderDay(); } }, mainOnly ? '✓ Только главное' : 'Только главное')),
      h('div', { class: 'row-btns' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { chooseDay(dayPick() || R.id); go('map'); } }, 'Показать на карте')),
      left.length < rows.length ? h('p', { class: 'small muted', text: 'Скрыто посещённых остановок: ' + (rows.length - left.length) + '. Время остальных прежнее.' }) : null,
      h('div', { class: 'sched' }, left.map(r => h('div', { class: 'stop' + (r.tm ? '' : ' rest') + (r.tm && visited[r.tm.id] ? ' vis' : '') },
        h('div', { class: 'tm', text: fmtTime(r.arr) }),
        h('div', null,
          r.tm ? h('button', { class: 'nm', type: 'button', onclick: () => openTemple(r.tm.id) }, r.tm.name) : h('div', { class: 'nm', text: r.sp.label }),
          r.sp.min ? h('div', { class: 'nt', text: '≈ ' + fmtDur(r.sp.min) + (r.sp.opt ? ' · можно пропустить' : '') + (r.sp.note ? ' · ' + r.sp.note : '') }) : null,
          r.warn.map(w => h('div', { class: 'warn', text: w })),
          r.leads && r.goMin ? h('div', { class: 'nt', text: '↓ ' + (r.leg ? (r.leg.walk ? 'пешком ' : r.bike ? 'на велосипеде ' : 'ехать ') + fmtDist(r.leg.km * 1000) + ', ≈ ' + r.goMin + ' мин' : 'дорога ≈ ' + r.goMin + ' мин') }) : null)))),
      h('p', { class: 'small muted', text: 'Конец около ' + fmtTime(end) + ', всего ≈ ' + fmtDur(Math.round((end - start) / 5) * 5) + (totalKm ? ', в пути ' + fmtDist(totalKm * 1000) + ((MAPD.routes[R.id] || []).some(l => l.off) ? ' плюс дорога за краем карты' : '') : '') + '. Расстояния посчитаны по дорогам OpenStreetMap; время в пути и на осмотр — мои оценки, а не замеры.' })));

    root.append(h('div', { class: 'card' }, h('h3', { text: 'Билеты и часы' }),
      h('dl', { class: 'kv' },
        h('dt', { text: '1 день' }), h('dd', { text: '$37' }),
        h('dt', { text: '3 дня' }), h('dd', { text: '$62, любые три дня из десяти' }),
        h('dt', { text: '7 дней' }), h('dd', { text: '$72, любые семь дней из тридцати' }),
        h('dt', { text: 'Ангкор-Ват' }), h('dd', { text: '5:00–17:30' }),
        h('dt', { text: 'Сра Сранг' }), h('dd', { text: '5:00–17:30' }),
        h('dt', { text: 'Пре Руп' }), h('dd', { text: '5:00–19:00' }),
        h('dt', { text: 'Пном Бакхенг' }), h('dd', { text: '5:00–19:00, на закате число людей наверху могут ограничить' }),
        h('dt', { text: 'Остальные' }), h('dd', { text: '7:30–17:30, исключения указаны в карточках' })),
      h('p', { class: 'small', text: 'Билет именной, на три и семь дней ещё и с фотографией; детям до 12 лет вход бесплатный. Продаёт его только государственная компания Angkor Enterprise: на сайте, в приложении Angkor Pass, в кассе в Сием-Рипе и у нескольких храмов. У мест с отдельным билетом это указано в карточке.' }),
      h('div', { class: 'row-btns' }, h('a', { class: 'btn', href: 'https://www.angkorenterprise.gov.kh/', target: '_blank', rel: 'noopener' }, 'Сайт Angkor Enterprise')),
      h('p', { class: 'small muted', text: 'Сверено 30 декабря 2026 года по сайтам Angkor Enterprise и APSARA. По билету парк открыт 5:00–18:30, а на страницах храмов часы короче. Часть путеводителей пишет для храмов 6:00–18:30, официально это не подтвердилось. Перед выездом проверь часы и срок действия пропуска.' })));

    const chk = store.get('check', {});
    root.append(h('div', { class: 'card' }, h('h3', { text: 'С собой' }),
      h('div', null, D.checklist.map(c => {
        const inp = h('input', { type: 'checkbox', id: 'chk-' + c.id, checked: !!chk[c.id] });
        inp.addEventListener('change', () => store.put('check', c.id, inp.checked));
        return h('label', { class: 'check', for: 'chk-' + c.id }, inp, h('span', { text: c.t }), h('small', { text: c.d }));
      })),
      h('div', { class: 'row-btns' }, h('button', { class: 'btn quiet', type: 'button', onclick: () => { store.set('check', {}); renderDay(); } }, 'Снять все галочки'))));

    const about = h('div', { class: 'card' }, h('h3', { text: 'О приложении' })), seen = h('div', { class: 'card', id: 'seen-card' }, h('h3', { text: 'Посещённые места' }));
    const done = T.filter(x => visited[x.id]).length, base = AG.cloud.card();
    const reset = h('button', { class: 'btn quiet', type: 'button' }, 'Сбросить отметки посещений');
    reset.addEventListener('click', () => {
      if (reset.dataset.sure) { store.set('visited', {}); AG.map.redraw(); AG.cloud.touch(); renderDay(); }
      else { reset.dataset.sure = '1'; reset.textContent = 'Точно сбросить ' + done + (AG.cloud.on() ? ', и в базе тоже' : '') + '? Нажми ещё раз'; }
    });
    seen.append(h('p', { class: 'small', text: 'Отмечено ' + done + ' из ' + T.length + '. Место отмечает кнопка «Был здесь» в его карточке.' + (base ? '' : ' Отметки и звёздочки хранятся только в этом браузере.') }));
    if (base) seen.append(base);
    if (done || hiding()) seen.append(h('div', { class: 'row-btns' }, h('button', { class: 'btn', type: 'button', onclick: () => setHide(!hiding()) }, hiding() ? 'Показать посещённые' : 'Скрыть посещённые'), done ? reset : null));
    root.append(seen);
    about.append(h('p', { class: 'small', text: 'Звёздочек: ' + wished() + '. Заметок: ' + Object.keys(notes).length + ', они хранятся только в этом браузере.' }));
    if (IN_CLAUDE) about.append(h('p', { class: 'small muted', text: 'Внутри Claude страница не получает геопозицию и не работает без сети. Место отмечается кнопкой «Я здесь» в карточке или снимком на вкладке «Камера».' }));
    else about.append(h('p', { class: 'small muted', text: (CAN_GPS ? 'Геопозиция включается нажатием на строку в шапке. Луч у твоей точки на карте показывает, куда ты смотришь; если он врёт, опиши телефоном несколько восьмёрок, и компас настроится. ' : 'Геопозиция работает только при открытии по HTTPS. ') + 'Снимки, заметки и геопозиция остаются в телефоне и никуда не отправляются.' }));
    if (!IN_CLAUDE && !fullBtn.hidden) about.append(h('p', { class: 'small muted', text: 'Панели браузера убирает кнопка со стрелками на карте. Чтобы их не было совсем, добавь страницу на домашний экран из меню браузера.' }));
    about.append(h('p', { class: 'small muted', text: 'Карта построена по данным участников OpenStreetMap (лицензия ODbL). Метки «Что смотреть» расставлены по контурам и описаниям; пунктирный кружок значит, что место примерное. Тексты написал Claude по своим знаниям. По источникам сверена только часть практических сведений; что не проверено, сказано в конце каждой карточки.' }));
    const kept = h('p', { class: 'small muted' }); if (!IN_CLAUDE && window.caches) { about.append(kept); savedSet().then(s => { kept.textContent = s; }).catch(() => {}); }
    const pics = AG.pics.about(); if (pics) about.append(pics);
    if (CLIPS) about.append(h('p', { class: 'small muted', text: 'Рассказы на 30 секунд и на 3 минуты начитаны синтезатором речи Silero (лицензия CC BY-NC-SA 4.0). «Подробно» читает голос телефона.' }));
    const L = read(LOG, []); if (L.length) about.append(h('p', { class: 'small muted', text: 'Записано сбоев: ' + L.length + '. Они никуда не отправляются; если что-то не работает, скопируй их и покажи разработчику.' }), h('div', { class: 'row-btns' }, h('button', { class: 'btn quiet', type: 'button', onclick: async e => {
      const b = e.currentTarget, text = L.map(x => new Date(x.t).toISOString().slice(0, 19) + ' ' + x.w + ': ' + x.m + (x.n ? ' ×' + x.n : '') + (x.v ? ' [' + x.v + ']' : '')).concat(navigator.userAgent).join('\n');
      try { await navigator.clipboard.writeText(text); b.textContent = 'Скопировано'; } catch (er) { b.parentNode.after(h('textarea', { class: 'field', readonly: true, value: text, 'aria-label': 'Записанные сбои' })); b.hidden = true; }
    } }, 'Скопировать'), h('button', { class: 'btn quiet', type: 'button', onclick: () => { write(LOG, []); renderDay(); } }, 'Очистить')));
    root.append(about);
  }
  /* что лежит в телефоне для работы без сети: карточка набора из кэша (sw.js) */
  async function savedSet() {
    const list = []; for (const k of await caches.keys()) { const r = k.startsWith('angkor-set-') && await caches.match('__set', { cacheName: k }); if (r) list.push(await r.json()); }
    const s = list.filter(x => !x.bad).sort((a, b) => b.n - a.n)[0]; if (!s) return 'Сайт ещё не сохранён для работы без сети. Это происходит само, когда есть связь.';
    return 'Сайт сохранён в телефоне и открывается без сети' + (s.tag ? ', версия от ' + new Date(s.tag).toLocaleString('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '') + '.' + (SET && SET !== s.v ? ' Открыта прежняя: новая появится, когда обновишь страницу.' : '');
  }

  /* ---------- где остановились ---------- */
  /* Телефон выгружает страницу, когда ему не хватает памяти, и потом открывает её заново. Вкладка, карточка, вид карты и последнее место по GPS лежат в angkor.last и возвращаются:
     первые три — полдня и не дольше того же дня поездки, место — десять минут. Всё это остаётся в браузере */
  const LAST = 'angkor.last', FIX = 10 * 60e3; let memo = 0, noted = '';
  function save() {
    clearTimeout(memo); memo = 0; if (IN_CLAUDE || !AG.ready) return;
    const o = { tab: state.tab, open: state.open, y: Math.round((state.open ? $('#sheet') : $('#v-' + state.tab)).scrollTop), day: shownDay, wish: state.wish, map: AG.map.saved() }, s = JSON.stringify(o); if (s === noted && !document.hidden) return; noted = s;
    write(LAST, Object.assign(o, { t: Date.now(), fix: pos && pos.src === 'gps' ? { lat: pos.lat, lon: pos.lon, acc: pos.acc, t: fixAt } : null }));
  }
  function remember() { if (!memo) memo = setTimeout(save, 2000); }

  /* в хранилище новое, из соседней вкладки, из копии или из базы: обновляем то, что на экране */
  function reread() {
    if (dayId() !== shownDay) applyDay(); AG.map.redraw(); if (onMark) onMark(); paintStars(); paintDay(); if (!state.open && state.tab === 'temples') renderList(); if (!state.open && state.tab === 'day') renderDay();
    const m = manualPos(); if (pos ? pos.src === 'manual' && (!m || m.lat !== pos.lat || m.lon !== pos.lon) : m) setPos(m); if (CAN_GPS && store.get('gps', false)) startGPS();
  }
  /* ушли со страницы — запоминаем место; вернулись — проверяем, всё ли живо: день мог смениться, а карту, геопозицию и связь телефон мог усыпить */
  let checked = Date.now();
  function wake() {
    if (store.pull()) reread(); if (shownDay !== null && dayPick() === 'auto' && dayId() !== shownDay) applyDay();
    AG.map.wake(); tend(15e3); news(30 * 60e3); AG.cloud.wake();
  }
  /* спросить sw.js, не вышла ли новая версия, если последний раз спрашивали давно */
  function news(age) { const sw = !IN_CLAUDE && navigator.serviceWorker && navigator.serviceWorker.controller; if (sw && Date.now() - checked > age) { checked = Date.now(); sw.postMessage('check'); } }
  function watchPage() {
    document.addEventListener('visibilitychange', () => { if (document.hidden) { save(); store.flush(); } else wake(); });
    window.addEventListener('pagehide', () => { save(); store.flush(); }); window.addEventListener('pageshow', e => { if (e.persisted) wake(); });
    window.addEventListener('storage', e => { if (!e.key || e.key === 'angkor.v1') { if (store.pull()) reread(); } });
    window.addEventListener('online', () => news(5 * 60e3)); setInterval(() => tend(45e3), 10e3);
  }

  /* новость поверх вкладок: что случилось и одна кнопка */
  function toast(text, name, act) { const b = $('#toast-b'); $('#toast-t').textContent = text; b.textContent = name; const shut = $('#toast-x').onclick = () => { $('#toast').hidden = true; }; b.onclick = () => { shut(); act(); }; $('#toast').hidden = false; }

  /* ---------- общее пространство и запуск ---------- */
  /* заглушка: файл не загрузился — без него не работает только он */
  function blank(file, names) { const o = { init() { throw new Error(file + ' не загрузился'); } }; names.split(' ').forEach(n => { o[n] = () => null; }); return o; }
  const AG = window.AG = {
    D, T, byId, MAPD, GROUPS, KINDS, IN_CLAUDE, HAS_CLAUDE, CAN_GPS, state, store, visited, wish, AI, $, h,
    failed: [], log, toast, remember, SET, dist, bearing, fmtDist, fmtTime, fmtDur, hoursText, label, brief, paragraphs,
    pos: () => pos, nearest, xy, ptFrom, nearPts, lookAt, fmtNear, windName, lv, legend, pointEl, paintDst, currentTemple, farFromPark, gone, picky, reread, markHere, star, go, openTemple, closeSheet, heading, ask, aiError, speak, stopVoice, refreshVoice, primeVoice, voicePack, Voice,
    map: blank('mapview.js', 'center onMap onPos portrait redraw resize restore routeText saved seek setKing setRoute showDetails showOn showPt wake'), cam: blank('camera.js', 'enter heading leave onAI onPos prefetch preset'),
    compass: blank('compass.js', 'ask heading lens on spread use'), pics: { row: () => null, about: () => null, frugal: () => true }, cloud: blank('cloud.js', 'card on sync touch wake'),
    boot() {
      const hot = window.claude && window.claude.hot;
      if (hot && hot.snapshot) hot.snapshot(() => ({ tab: state.tab, open: state.open }));
      if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || {});
    }
  };
  /* Запуск идёт по шагам: сорвался один — остальные работают, а что делать дальше, решает сторож в начале index.html */
  function step(name, f) { try { f(); } catch (e) { if (!AG.failed.includes(name)) AG.failed.push(name); log('запуск, ' + name, e); } }
  function start(data) {
    data = data || {};
    if (store.get('apiKey', '')) store.set('apiKey', '');
    if (IN_CLAUDE) document.head.append(h('link', { rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Forum&family=Golos+Text:wght@400;500;600&display=swap' }));   /* папки fonts/ там может не быть */
    step('карта', () => AG.map.init()); step('маршрут', applyDay); step('эпохи', renderTimeline); step('камера', () => AG.cam.init());
    /* возвращаемся туда, где остановились; адрес главнее. Камеру без спроса включаем, только если её закрыли только что */
    const last = (!IN_CLAUDE && read(LAST, null)) || {}, ago = Date.now() - last.t, back = ago < 12 * 3600e3 && last.day === shownDay && !(last.tab === 'camera' && ago > FIX) ? last : {}, name = (location.hash || '').slice(1), fix = last.fix;
    pos = CAN_GPS && store.get('gps', false) && fix && Date.now() - fix.t < FIX ? { lat: fix.lat, lon: fix.lon, acc: fix.acc, src: 'gps', old: true } : manualPos(); fixAt = pos && pos.old ? fix.t : 0;
    step('вид карты', () => AG.map.restore(back.map));
    const open = byId[name] ? name : data.open || (name ? null : back.open), tab = [name, byId[name] && back.open !== name ? 'temples' : '', data.tab, back.tab].find(t => TABS.includes(t)) || 'map';
    state.wish = back.wish === true;
    step('вкладка', () => { updateWhere(); go(tab); if (byId[open]) openTemple(open); });
    if (back.y && back.tab === state.tab && (back.open || null) === state.open) (state.open ? $('#sheet') : $('#v-' + state.tab)).scrollTop = back.y;
    step('голос', () => { initAI(); initVoice(); }); step('база', () => AG.cloud.init());
    if (IN_CLAUDE) return;
    AG.ready = true; watchPage(); if (CAN_GPS && store.get('gps', false)) startGPS(); store.heal().then(ok => { if (ok) reread(); AG.cloud.sync(); });
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.addEventListener('message', e => { const v = e.data && e.data.set; if (v && SET && v !== SET) toast('Вышла новая версия путеводителя.', 'Обновить', () => { save(); location.reload(); }); });
    if (location.protocol === 'https:' || window.ANGKOR_SW) {   /* ANGKOR_SW ставят проверки: там сайт открыт по http */
      document.head.append(h('link', { rel: 'manifest', href: 'manifest.webmanifest' }), h('link', { rel: 'apple-touch-icon', href: 'icon-180.png' }), h('link', { rel: 'icon', href: 'icon.svg', type: 'image/svg+xml' }),
        h('meta', { name: 'apple-mobile-web-app-capable', content: 'yes' }), h('meta', { name: 'apple-mobile-web-app-title', content: 'Ангкор' }));
      navigator.serviceWorker.register('sw.js').catch(e => log('офлайн-кэш', e));
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      setTimeout(() => { Promise.resolve(AG.cam.prefetch()).catch(() => {}).then(voicePack).catch(() => {}).then(() => { if (!AG.pics.frugal()) return AG.pics.pack(); }).catch(() => {}); }, 2500);
    }
  }
})();
