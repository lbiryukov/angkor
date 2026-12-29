/* Путеводитель по Ангкору: логика. Работает и внутри Claude (распознавание фото через Claude, место отмечается вручную),
   и как самостоятельная страница по HTTPS (GPS, офлайн-кэш, распознавание по своему ключу API). */
(function () {
  'use strict';

  const D = window.ANGKOR, T = D.temples, byId = {};
  T.forEach(t => { byId[t.id] = t; });
  const TABS = ['map', 'temples', 'camera', 'timeline', 'day'];
  const GROUPS = { small: 'Малый круг', grand: 'Большой круг', far: 'Дальние храмы' };

  /* ---------- мелкие помощники ---------- */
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
    kids.flat().forEach(c => { if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return e;
  }
  function sv(tag, attrs, ...kids) {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const k in (attrs || {})) e.setAttribute(k, attrs[k]);
    kids.flat().forEach(c => { if (c) e.append(c); });
    return e;
  }
  const store = (() => {
    const KEY = 'angkor.v1'; let mem = {};
    try { mem = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { mem = {}; }
    return {
      get: (k, d) => (k in mem ? mem[k] : d),
      set(k, v) { mem[k] = v; try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch (e) { /* без хранилища живём в памяти */ } }
    };
  })();

  const RAD = Math.PI / 180;
  function dist(a, b) {
    const dLat = (b.lat - a.lat) * RAD, dLon = (b.lon - a.lon) * RAD;
    const q = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
    return 6371000 * 2 * Math.asin(Math.sqrt(q));
  }
  function fmtDist(m) {
    if (m < 950) return Math.max(10, Math.round(m / 10) * 10) + ' м';
    return (m / 1000).toFixed(m < 9500 ? 1 : 0).replace('.', ',') + ' км';
  }
  const fmtTime = min => { min = Math.round(min); return Math.floor(min / 60) + ':' + String(min % 60).padStart(2, '0'); };
  const fmtDur = min => (min < 60 ? min + ' мин' : (min % 60 ? Math.floor(min / 60) + ' ч ' + (min % 60) + ' мин' : (min / 60) + ' ч'));
  const hoursText = t => fmtTime(t.open) + '–' + fmtTime(t.close);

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
  const state = { tab: 'map', open: null, sort: store.get('sort', 'group'), q: '', king: null, sel: null };
  let visited = store.get('visited', {}), notes = store.get('notes', {});
  let depth = store.get('depth', 's');
  let pos = null;

  function manualPos() {
    const m = store.get('here', null);
    if (m && byId[m.id] && Date.now() - m.ts < 4 * 3600e3) return { lat: byId[m.id].lat, lon: byId[m.id].lon, src: 'manual', id: m.id };
    return null;
  }
  function nearest(from) {
    const p = from || pos; if (!p) return [];
    return T.map(t => ({ t, d: dist(p, t) })).sort((a, b) => a.d - b.d);
  }
  function currentTemple() {
    if (!pos) return null;
    if (pos.src === 'manual') return byId[pos.id];
    const n = nearest()[0];
    return n && n.d <= n.t.r ? n.t : null;
  }
  const farFromPark = () => !!pos && dist(pos, byId['angkor-wat']) > 60000;

  /* ---------- шапка: где я ---------- */
  function updateWhere() {
    const w = $('#where'), t = $('#where-t');
    w.classList.toggle('live', !!pos && pos.src === 'gps');
    t.textContent = '';
    if (!pos) t.textContent = CAN_GPS ? 'Включить геопозицию' : 'Место не отмечено';
    else if (pos.src === 'manual') t.append('Отмечено: ', h('b', { text: byId[pos.id].name }));
    else {
      const cur = currentTemple(), n = nearest()[0];
      if (cur) t.append('Ты здесь: ', h('b', { text: cur.name }));
      else if (farFromPark()) t.append('До Ангкора ', h('b', { text: fmtDist(dist(pos, byId['angkor-wat'])) }));
      else t.append('Ближайший: ', h('b', { text: n.t.short || n.t.name }), ' · ' + fmtDist(n.d));
    }
    $('#z-me').hidden = !pos || !onMap(pos);
  }
  $('#where').addEventListener('click', () => {
    if (!pos) { if (CAN_GPS) startGPS(); else go('temples'); return; }
    const cur = currentTemple();
    if (cur) openTemple(cur.id); else if (onMap(pos)) { go('map'); centerOn(pos, 90); } else go('temples');
  });

  let watchId = null, lastList = 0;
  function startGPS() {
    if (!CAN_GPS || watchId != null) return;
    $('#where-t').textContent = 'Определяю место…';
    watchId = navigator.geolocation.watchPosition(p => {
      store.set('gps', true);
      setPos({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy || 0, src: 'gps' });
    }, err => {
      /* отказ в доступе окончателен; при слабом сигнале продолжаем ждать координаты */
      if (err.code === 1) { navigator.geolocation.clearWatch(watchId); watchId = null; store.set('gps', false); }
      if (pos && pos.src === 'gps') pos = manualPos();
      updateWhere(); drawMe();
      if (!pos) $('#where-t').textContent = err.code === 1 ? 'Геопозиция запрещена в браузере' : 'Жду сигнал GPS…';
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  }
  function setPos(p) {
    pos = p; updateWhere(); drawMe();
    const now = Date.now();
    if (now - lastList > 5000) { lastList = now; if (state.tab === 'temples' && !state.open) renderList(); refreshCamLoc(); }
  }
  function markHere(id) {
    store.set('here', { id, ts: Date.now() });
    if (!pos || pos.src === 'manual') setPos(manualPos());
    lastList = 0;
  }

  /* ---------- карта ---------- */
  const B = D.map.bounds, K = 3000, KX = K * Math.cos(13.45 * RAD), M_PER_U = 110600 / K;
  const X = lon => (lon - B.lon0) * KX, Y = lat => (B.lat1 - lat) * K;
  const MW = X(B.lon1), MH = Y(B.lat0);
  const onMap = p => p.lat > B.lat0 && p.lat < B.lat1 && p.lon > B.lon0 && p.lon < B.lon1;
  const svg = $('#map');
  const view = { x: 0, y: 0, w: MW };
  const marks = [], geos = [];
  let meG = null;
  const LBL_Z = { 'angkor-wat': 0, 'bayon': 0, 'banteay-srei': 0, 'bakong': 0 };
  const TIER_Z = { 1: 0.8, 2: 0.85, 3: 2.3 };

  function buildMap() {
    const rectD = r => 'M' + X(r[2]).toFixed(1) + ' ' + Y(r[1]).toFixed(1) + 'H' + X(r[3]).toFixed(1) + 'V' + Y(r[0]).toFixed(1) + 'H' + X(r[2]).toFixed(1) + 'Z';
    const lineD = pts => pts.map((p, i) => (i ? 'L' : 'M') + X(p[1]).toFixed(1) + ' ' + Y(p[0]).toFixed(1)).join('');
    const M = D.map;
    M.dry.forEach(d => svg.append(sv('path', { class: 'm-dry', d: rectD(d.rect) })));
    M.water.forEach(wt => svg.append(sv('path', { class: 'm-water', 'fill-rule': 'evenodd', d: wt.ring ? rectD(wt.ring[0]) + rectD(wt.ring[1]) : rectD(wt.rect) })));
    svg.append(sv('path', { class: 'm-river', d: lineD(M.river) }));
    svg.append(sv('path', { class: 'm-wall', d: rectD(M.water[1].ring[1]) }));
    M.roads.forEach(r => svg.append(sv('path', { class: 'm-road', d: lineD(r) })));
    svg.append(sv('path', { class: 'm-grand', d: lineD(M.grand) }));
    svg.append(sv('path', { class: 'm-small', d: lineD(M.small) }));

    M.labels.forEach(l => {
      const g = sv('g', { class: 'geo' }, sv('text', { class: l.town ? 'town' : '', y: 4 }));
      g.firstChild.textContent = l.t; svg.append(g);
      geos.push({ g, x: X(l.lon), y: Y(l.lat), z: l.z });
    });
    T.forEach(t => {
      const lp = { r: [11, 4, 'start'], l: [-11, 4, 'end'], t: [0, -11, 'middle'], b: [0, 21, 'middle'] }[t.lab || 'r'];
      const txt = sv('text', { class: 'lbl', x: lp[0], y: lp[1], 'text-anchor': lp[2] }); txt.textContent = t.short || t.name;
      const g = sv('g', { class: 'mk t' + t.tier, 'data-id': t.id },
        sv('circle', { class: 'hit', r: 19 }), sv('circle', { class: 'halo', r: 12 }),
        sv('rect', { class: 'dot', x: -4.5, y: -4.5, width: 9, height: 9, transform: 'rotate(45)' }), txt);
      svg.append(g);
      marks.push({ g, t, x: X(t.lon), y: Y(t.lat), z: t.id in LBL_Z ? LBL_Z[t.id] : TIER_Z[t.tier] });
    });
    meG = sv('g', { class: 'me', style: 'display:none' }, sv('circle', { class: 'acc', r: 1 }), sv('circle', { class: 'core', r: 7 }));
    svg.append(meG);
    paintMarks();

    /* жесты: один палец двигает, два масштабируют, короткое касание выбирает храм */
    const pts = new Map(); let downId = null, moved = 0, pinch = 0;
    svg.addEventListener('pointerdown', e => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) { const m = e.target.closest && e.target.closest('.mk'); downId = m ? m.getAttribute('data-id') : null; moved = 0; }
      if (pts.size === 2) { const a = [...pts.values()]; pinch = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); downId = null; }
    });
    svg.addEventListener('pointermove', e => {
      const p = pts.get(e.pointerId); if (!p) return;
      const r = svg.getBoundingClientRect(), u = view.w / r.width, dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (pts.size === 1) { moved += Math.abs(dx) + Math.abs(dy); view.x -= dx * u; view.y -= dy * u; }
      p.x = e.clientX; p.y = e.clientY;
      if (pts.size === 2) {
        const a = [...pts.values()], d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
        if (pinch > 0 && d > 0) zoomAt((a[0].x + a[1].x) / 2, (a[0].y + a[1].y) / 2, d / pinch, true);
        pinch = d;
      }
      schedule();
    });
    const up = e => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId); pinch = 0;
      if (e.type === 'pointerup' && pts.size === 0 && moved < 9) selectOnMap(downId);
      downId = null;
    };
    svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up); svg.addEventListener('pointerleave', up);
    svg.addEventListener('wheel', e => { e.preventDefault(); zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.2 : 1 / 1.2); }, { passive: false });
    $('#z-in').addEventListener('click', () => zoomCenter(1.6));
    $('#z-out').addEventListener('click', () => zoomCenter(1 / 1.6));
    let wide = false;
    $('#z-fit').addEventListener('click', () => { wide = !wide; if (wide) fitBox([B.lat0, B.lat1, B.lon0, B.lon1], 1.04); else fitBox(D.map.core, 1.02); });
    $('#z-me').addEventListener('click', () => { if (pos && onMap(pos)) centerOn(pos, 90); });
    $('#kingchip').addEventListener('click', () => setKing(null));
    window.addEventListener('resize', applyView);
  }
  let raf = 0;
  function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; applyView(); }); }
  function zoomAt(cx, cy, f, silent) {
    const r = svg.getBoundingClientRect(); if (!r.width) return;
    const u = view.w / r.width, mx = view.x + (cx - r.left) * u, my = view.y + (cy - r.top) * u;
    view.w = Math.max(16, Math.min(MW * 1.7, view.w / f));
    const u2 = view.w / r.width;
    view.x = mx - (cx - r.left) * u2; view.y = my - (cy - r.top) * u2;
    if (!silent) applyView();
  }
  function zoomCenter(f) { const r = svg.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, f); }
  function fitBox(b, pad) {
    const r = svg.getBoundingClientRect(); if (!r.width) return;
    const x0 = X(b[2]), x1 = X(b[3]), y0 = Y(b[1]), y1 = Y(b[0]);
    view.w = Math.max(x1 - x0, (y1 - y0) * r.width / r.height, 22) * (pad || 1.15);
    view.x = (x0 + x1) / 2 - view.w / 2; view.y = (y0 + y1) / 2 - view.w * r.height / r.width / 2;
    applyView();
  }
  function centerOn(p, w) {
    const r = svg.getBoundingClientRect(); if (!r.width) return;
    if (w) view.w = w;
    view.x = X(p.lon) - view.w / 2; view.y = Y(p.lat) - view.w * r.height / r.width / 2;
    applyView();
  }
  function applyView() {
    const r = svg.getBoundingClientRect(); if (!r.width || !r.height) return;
    const vh = view.w * r.height / r.width;
    view.x = Math.max(-view.w / 2, Math.min(MW - view.w / 2, view.x));
    view.y = Math.max(-vh / 2, Math.min(MH - vh / 2, view.y));
    svg.setAttribute('viewBox', view.x.toFixed(2) + ' ' + view.y.toFixed(2) + ' ' + view.w.toFixed(2) + ' ' + vh.toFixed(2));
    const u = view.w / r.width, z = 1 / u;
    marks.forEach(m => {
      m.g.setAttribute('transform', 'translate(' + m.x.toFixed(1) + ' ' + m.y.toFixed(1) + ') scale(' + u.toFixed(4) + ')');
      m.g.classList.toggle('nolbl', z < m.z && state.sel !== m.t.id && !(state.king && state.king.temples.includes(m.t.id)));
    });
    geos.forEach(g => { g.g.style.display = z >= g.z ? '' : 'none'; g.g.setAttribute('transform', 'translate(' + g.x.toFixed(1) + ' ' + g.y.toFixed(1) + ') scale(' + u.toFixed(4) + ')'); });
    /* масштабная линейка: подбираем круглое число метров шириной 50–110 px */
    const pxPerM = z / M_PER_U, step = [100, 200, 500, 1000, 2000, 5000, 10000].find(s => s * pxPerM >= 50) || 10000;
    $('#scale-bar').style.width = Math.round(step * pxPerM) + 'px';
    $('#scale-t').textContent = step < 1000 ? step + ' м' : (step / 1000) + ' км';
    drawMe();
  }
  function drawMe() {
    if (!meG) return;
    const show = pos && pos.src === 'gps' && onMap(pos);
    meG.style.display = show ? '' : 'none';
    if (!show) return;
    const r = svg.getBoundingClientRect(); if (!r.width) return;
    const u = view.w / r.width;
    meG.setAttribute('transform', 'translate(' + X(pos.lon).toFixed(1) + ' ' + Y(pos.lat).toFixed(1) + ')');
    meG.children[0].setAttribute('r', Math.max(pos.acc / M_PER_U, 9 * u).toFixed(2));
    meG.children[1].setAttribute('r', (7 * u).toFixed(3));
  }
  function paintMarks() {
    marks.forEach(m => {
      m.g.classList.toggle('vis', !!visited[m.t.id]);
      m.g.classList.toggle('sel', state.sel === m.t.id);
      m.g.classList.toggle('hi', !!state.king && state.king.temples.includes(m.t.id));
      m.g.classList.toggle('dim', !!state.king && !state.king.temples.includes(m.t.id));
    });
  }
  function selectOnMap(id) {
    state.sel = id || null; paintMarks();
    const card = $('#mapcard'); card.textContent = '';
    $('#v-map').classList.toggle('lifted', !!id);
    card.hidden = !id;
    if (id) {
      const t = byId[id];
      const meta = [t.kingName, t.built];
      if (pos && !farFromPark()) meta.push(currentTemple() === t ? 'ты здесь' : fmtDist(dist(pos, t)) + (pos.src === 'manual' ? ' от отмеченного места' : ' от тебя'));
      card.append(h('h3', { text: t.short || t.name }),
        h('div', { class: 'acts' }, h('button', { class: 'btn primary', type: 'button', onclick: () => openTemple(id) }, 'Открыть'),
          h('button', { class: 'btn x', type: 'button', 'aria-label': 'Закрыть', onclick: () => selectOnMap(null) }, '×')),
        h('div', { class: 'meta', text: meta.join(' · ') }));
    }
    applyView();
  }
  function setKing(k) {
    state.king = k && k.temples.length ? k : null;
    const chip = $('#kingchip'); chip.hidden = !state.king;
    if (state.king) {
      chip.textContent = state.king.name + ' · ' + state.king.temples.length + ' ✕';
      const ts = state.king.temples.map(id => byId[id]);
      const m = 0.006;
      go('map');
      fitBox([Math.min(...ts.map(t => t.lat)) - m, Math.max(...ts.map(t => t.lat)) + m, Math.min(...ts.map(t => t.lon)) - m, Math.max(...ts.map(t => t.lon)) + m], 1.25);
    }
    selectOnMap(null);
  }
  function showOnMap(id) {
    go('map'); const t = byId[id];
    centerOn(t, Math.min(view.w, 130)); selectOnMap(id);
  }

  /* ---------- вкладки и адрес ---------- */
  function setHash(name) { try { history.replaceState(null, '', '#' + name); } catch (e) { /* в песочнице адрес может быть недоступен */ } }
  function go(tab) {
    if (!TABS.includes(tab)) tab = 'map';
    closeSheet(true);
    state.tab = tab;
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.id === 'v-' + tab));
    document.querySelectorAll('.tabs button').forEach(b => { if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    if (tab === 'map') applyView();
    if (tab === 'temples') renderList();
    if (tab === 'day') renderDay();
    if (tab === 'camera') refreshCam();
    setHash(tab);
  }
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => go(b.dataset.tab)));
  function route() {
    const name = (location.hash || '').slice(1);
    if (TABS.includes(name)) { if (name !== state.tab || state.open) go(name); }
    else if (byId[name]) { if (state.open !== name) openTemple(name); }
  }
  window.addEventListener('hashchange', route);

  /* ---------- список храмов ---------- */
  function renderList() {
    const root = $('#temples-root'); const keep = document.activeElement && document.activeElement.id === 'find';
    root.textContent = '';
    const done = T.filter(t => visited[t.id]).length;
    root.append(h('div', null, h('div', { class: 'eyebrow', text: T.length + ' храмов · посещено ' + done }), h('h1', { class: 'title', text: 'Храмы' })));
    const find = h('input', { class: 'field', id: 'find', type: 'search', placeholder: 'Найти храм или короля', 'aria-label': 'Поиск по храмам', value: state.q, autocomplete: 'off' });
    find.addEventListener('input', () => { state.q = find.value; fill(); });
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Порядок' },
      h('button', { type: 'button', 'aria-pressed': String(state.sort === 'group'), onclick: () => setSort('group') }, 'По кругам'),
      h('button', { type: 'button', 'aria-pressed': String(state.sort === 'near'), onclick: () => setSort('near') }, 'Рядом'));
    const body = h('div', { class: 'rows' });
    root.append(find, seg, body);
    function setSort(sr) { state.sort = sr; store.set('sort', sr); renderList(); }
    function row(t, d) {
      return h('button', { class: 'trow' + (visited[t.id] ? ' vis' : '') + (currentTemple() === t ? ' here' : ''), type: 'button', onclick: () => openTemple(t.id) },
        h('span', { class: 'mark' }), h('span', { class: 'nm', text: t.name }),
        h('span', { class: 'rt', text: d != null ? (d < 5 ? 'здесь' : fmtDist(d)) : '≈ ' + fmtDur(t.dur) }),
        h('span', { class: 'sub', text: t.kingName + ' · ' + t.built }));
    }
    function fill() {
      body.textContent = '';
      const q = state.q.trim().toLowerCase();
      const ok = t => !q || (t.name + ' ' + t.latin + ' ' + t.kingName + ' ' + t.style).toLowerCase().includes(q);
      if (state.sort === 'near') {
        if (!pos || farFromPark()) {
          body.append(h('p', { class: 'muted small', style: 'padding:10px 0', text: pos ? 'Ты далеко от Ангкора, поэтому список идёт в порядке объезда.' : (CAN_GPS ? 'Включи геопозицию в шапке, и список выстроится по расстоянию от тебя.' : 'Открой карточку храма, в котором находишься, и нажми «Я здесь». Список выстроится по расстоянию от него.') }));
          T.filter(ok).forEach(t => body.append(row(t)));
        } else nearest().filter(n => ok(n.t)).forEach(n => body.append(row(n.t, n.d)));
      } else {
        Object.keys(GROUPS).forEach(gk => {
          const items = T.filter(t => t.group === gk && ok(t)); if (!items.length) return;
          body.append(h('div', { class: 'group-h' }, h('h2', { text: GROUPS[gk] }), h('span', { class: 'small muted', text: items.filter(t => visited[t.id]).length + ' из ' + items.length })));
          items.forEach(t => body.append(row(t, pos && !farFromPark() ? dist(pos, t) : null)));
        });
      }
      if (!body.children.length) body.append(h('p', { class: 'muted', style: 'padding:14px 0', text: 'Ничего не нашлось. Попробуй короче: «пром», «джаяварман».' }));
    }
    fill();
    if (keep) { find.focus(); find.setSelectionRange(find.value.length, find.value.length); }
  }

  /* ---------- голос ---------- */
  const Voice = { kind: null, t: null, on: false };
  function initVoice() {
    const done = () => { if (!Voice.kind && !IN_CLAUDE && 'speechSynthesis' in window) Voice.kind = 'web'; refreshVoice(); };
    if (!HAS_CLAUDE) return done();
    window.claude.use('tts').then(t => {
      if (t) { Voice.kind = 'claude'; Voice.t = t; if (t.onState) t.onState(s => { Voice.on = s.state === 'speaking' || s.state === 'paused'; refreshVoice(); }); }
      done();
    }, done);
  }
  function speak(paras) {
    if (Voice.on) { stopVoice(); return; }
    if (Voice.kind === 'claude') {
      Voice.on = true; refreshVoice();
      Voice.t.speak(paras.map(text => ({ text: text.slice(0, 1900), language: 'ru' }))).catch(() => {}).then(() => { Voice.on = false; refreshVoice(); });
    } else if (Voice.kind === 'web') {
      const u = new SpeechSynthesisUtterance(paras.join(' ')); u.lang = 'ru-RU';
      u.onend = u.onerror = () => { Voice.on = false; refreshVoice(); };
      speechSynthesis.cancel(); speechSynthesis.speak(u); Voice.on = true; refreshVoice();
    }
  }
  function stopVoice() {
    try { if (Voice.kind === 'claude') Voice.t.stop(); else if (Voice.kind === 'web') speechSynthesis.cancel(); } catch (e) { /* нечего останавливать */ }
    Voice.on = false; refreshVoice();
  }
  function refreshVoice() {
    const b = $('#listen'); if (!b) return;
    b.hidden = !Voice.kind; b.textContent = Voice.on ? 'Остановить' : 'Слушать';
  }

  /* ---------- Claude: распознавание и вопросы ---------- */
  const AI = { ready: false, kind: null, sample: null, images: false };
  function initAI() {
    const done = () => {
      if (!AI.kind && !IN_CLAUDE && store.get('apiKey', '')) { AI.kind = 'api'; AI.images = true; }
      AI.ready = true; refreshCam(); refreshAsk();
    };
    if (!HAS_CLAUDE) return done();
    window.claude.use('sample').then(sm => {
      if (!sm) return done();
      AI.kind = 'claude'; AI.sample = sm;
      Promise.resolve().then(() => sm.limits()).then(l => { AI.images = !!(l && l.images); }, () => { AI.images = false; }).then(done);
    }, done);
  }
  function blobToB64(blob) {
    return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(blob); });
  }
  async function ask(prompt, blob) {
    if (AI.kind === 'claude') {
      const opts = { modelTier: 'default', cache: false }; if (blob) opts.images = [blob];
      const r = await AI.sample(prompt, opts);
      return (r && r.text) || '';
    }
    if (AI.kind === 'api') {
      const content = [];
      if (blob) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await blobToB64(blob) } });
      content.push({ type: 'text', text: prompt });
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': store.get('apiKey', ''), 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
        body: JSON.stringify({ model: 'claude-sonnet-5-6', max_tokens: 900, messages: [{ role: 'user', content }] })
      });
      if (!r.ok) throw { code: 'api', message: 'сервис ответил кодом ' + r.status };
      const j = await r.json();
      return (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
    }
    throw { code: 'no_ai' };
  }
  function aiError(e) {
    const c = e && e.code;
    if (c === 'not_granted') return 'Этой странице не разрешили обращаться к Claude. Разреши доступ и повтори.';
    if (c === 'rate_limited') return 'Слишком много запросов подряд. Подожди минуту и повтори.';
    if (c === 'no_ai') return 'Распознавание сейчас недоступно.';
    return 'Не получилось' + (e && e.message ? ': ' + e.message : '') + '. Проверь связь и повтори.';
  }
  function aiHint() {
    if (!AI.ready) return 'Подключаю распознавание…';
    if (!AI.kind) return IN_CLAUDE ? 'Распознавание сейчас недоступно: Claude не ответил этой странице. Открой её заново из приложения Claude.' : 'Чтобы распознавать фото вне Claude, добавь свой ключ Anthropic API: вкладка «День», раздел «О приложении».';
    if (!AI.images) return 'Claude подключён, но в этом окне не принимает изображения.';
    return '';
  }

  /* ---------- карточка храма ---------- */
  function openTemple(id) {
    const t = byId[id]; if (!t) return;
    stopVoice();
    if (state.tab === 'map') { /* остаёмся на карте под карточкой */ }
    state.open = id;
    const sh = $('#sheet'); sh.textContent = ''; sh.hidden = false; sh.scrollTop = 0;
    setHash(id);

    const visBtn = h('button', { class: 'btn', type: 'button' });
    const paintVis = () => { visBtn.textContent = visited[id] ? '✓ Был здесь' : 'Отметить посещённым'; visBtn.classList.toggle('on', !!visited[id]); };
    visBtn.addEventListener('click', () => { if (visited[id]) delete visited[id]; else visited[id] = Date.now(); store.set('visited', visited); paintVis(); paintMarks(); });
    paintVis();

    const hereBtn = h('button', { class: 'btn', type: 'button' });
    const paintHere = () => { const on = pos && pos.src === 'manual' && pos.id === id; hereBtn.textContent = on ? '● Я здесь' : 'Я здесь'; hereBtn.classList.toggle('on', !!on); hereBtn.hidden = !!pos && pos.src === 'gps'; };
    hereBtn.addEventListener('click', () => { markHere(id); paintHere(); paintWhere(); });
    paintHere();

    const whereLine = h('p', { class: 'status' });
    const paintWhere = () => {
      if (!pos || farFromPark()) { whereLine.hidden = true; return; }
      whereLine.hidden = false;
      const d = dist(pos, t);
      if (currentTemple() === t) { whereLine.textContent = pos.src === 'gps' ? 'Ты сейчас здесь.' : 'Ты отметил, что находишься здесь.'; whereLine.className = 'status ok'; }
      else { whereLine.textContent = fmtDist(d) + (pos.src === 'gps' ? ' от тебя по прямой.' : ' по прямой от отмеченного места: ' + byId[pos.id].name + '.'); whereLine.className = 'status'; }
    };
    paintWhere();

    const txt = h('div', { class: 'txt' });
    const paras = () => (depth === 's' ? [t.s] : depth === 'm' ? [t.m] : t.l);
    const paintTxt = () => { txt.textContent = ''; paras().forEach(p => txt.append(h('p', { text: p }))); seg.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.d === depth))); };
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Подробность рассказа' },
      [['s', '30 секунд'], ['m', '3 минуты'], ['l', 'Подробно']].map(o => h('button', { type: 'button', 'data-d': o[0], onclick: () => { depth = o[0]; store.set('depth', depth); stopVoice(); paintTxt(); } }, o[1])));
    paintTxt();
    const listen = h('button', { class: 'btn quiet', id: 'listen', type: 'button', hidden: true, onclick: () => speak([t.name + '.'].concat(paras())) }, 'Слушать');

    const near = T.filter(o => o !== t).map(o => ({ t: o, d: dist(t, o) })).sort((a, b) => a.d - b.d).slice(0, 4);
    const note = h('textarea', { class: 'field', id: 'note', placeholder: 'Что запомнилось, что доснять, куда вернуться', 'aria-label': 'Заметки о храме' });
    note.value = notes[id] || '';
    note.addEventListener('input', () => { if (note.value.trim()) notes[id] = note.value; else delete notes[id]; store.set('notes', notes); });

    const askOut = h('p', { class: 'answer', hidden: true });
    const askIn = h('input', { class: 'field', id: 'ask-q', type: 'text', placeholder: 'Например: почему храм смотрит на запад?', 'aria-label': 'Вопрос о храме', autocomplete: 'off' });
    const askBtn = h('button', { class: 'btn', type: 'button' }, 'Спросить');
    const doAsk = async () => {
      const q = askIn.value.trim(); if (!q || askBtn.disabled) return;
      askBtn.disabled = true; askOut.hidden = false; askOut.className = 'answer muted'; askOut.textContent = 'Думаю…';
      try {
        const a = await ask('Ты гид по храмам Ангкора. Посетитель стоит в храме «' + t.name + '» (' + t.latin + '). Справка о храме: ' + t.m + '\n\nВопрос посетителя: ' + q + '\n\nОтветь по-русски, обращаясь на «ты», коротко и по делу, не больше 120 слов. Если точно не знаешь, так и скажи.');
        askOut.className = 'answer'; askOut.textContent = a.trim() || 'Ответ пустой. Попробуй спросить иначе.';
      } catch (e) { askOut.className = 'answer status bad'; askOut.textContent = aiError(e); }
      askBtn.disabled = false;
    };
    askBtn.addEventListener('click', doAsk);
    askIn.addEventListener('keydown', e => { if (e.key === 'Enter') doAsk(); });
    const askBox = h('div', { id: 'ask-box', hidden: true, style: 'display:flex;flex-direction:column;gap:10px' },
      h('h2', { class: 'sec-h', text: 'Спросить про этот храм' }), askIn, h('div', { class: 'row-btns' }, askBtn), askOut);

    sh.append(
      h('div', { class: 'sheet-bar' },
        h('button', { class: 'btn quiet', type: 'button', onclick: () => closeSheet() }, '← Назад'),
        h('button', { class: 'btn quiet', type: 'button', onclick: () => showOnMap(id) }, 'На схеме')),
      h('div', { class: 'pad' },
        h('div', { class: 'hero' },
          h('div', { class: 'eyebrow', text: GROUPS[t.group] + ' · стиль ' + t.style }),
          h('h1', { class: 'title', text: t.name }),
          h('div', { class: 'latin', text: t.latin })),
        h('dl', { class: 'facts' },
          h('dt', { text: 'Построен' }), h('dd', { text: t.built + ', ' + t.kingName }),
          t.faith !== '—' ? [h('dt', { text: 'Посвящён' }), h('dd', { text: t.faith })] : null,
          h('dt', { text: 'Открыт' }), h('dd', { text: hoursText(t) + ' · на осмотр ≈ ' + fmtDur(t.dur) }),
          h('dt', { text: 'Свет' }), h('dd', { text: t.light })),
        whereLine,
        h('div', { class: 'row-btns' }, visBtn, hereBtn,
          h('button', { class: 'btn', type: 'button', onclick: () => { camPreset = id; go('camera'); } }, 'Сверить по фото')),
        seg, txt, h('div', { class: 'row-btns' }, listen),
        t.pts.length ? [h('h2', { class: 'sec-h', text: 'Что смотреть' }),
          h('div', { class: 'pts' }, t.pts.map(p => h('div', { class: 'pt' }, h('h4', { text: p.t }), h('div', { class: 'w', text: p.w }), h('p', { text: p.d }))))] : null,
        t.tips.length ? [h('h2', { class: 'sec-h', text: 'Практика' }), h('ul', { class: 'tips' }, t.tips.map(x => h('li', { text: x })))] : null,
        h('h2', { class: 'sec-h', text: 'Рядом' }),
        h('div', { class: 'chips' }, near.map(n => h('button', { class: 'chip', type: 'button', onclick: () => openTemple(n.t.id) }, (n.t.short || n.t.name) + ' · ' + fmtDist(n.d)))),
        h('div', { class: 'row-btns' },
          h('a', { class: 'btn', href: 'https://www.google.com/maps/search/?api=1&query=' + t.lat + ',' + t.lon, target: '_blank', rel: 'noopener' }, 'Открыть в Google Maps')),
        askBox,
        h('h2', { class: 'sec-h', text: 'Мои заметки' }), note
      ));
    refreshVoice(); refreshAsk();
  }
  function refreshAsk() { const b = $('#ask-box'); if (b) b.hidden = !(AI.ready && AI.kind); }
  function closeSheet(silent) {
    if (!state.open) return;
    stopVoice(); state.open = null;
    const sh = $('#sheet'); sh.hidden = true; sh.textContent = '';
    if (!silent) {
      setHash(state.tab);
      if (state.tab === 'temples') renderList();
      if (state.tab === 'day') renderDay();
      if (state.tab === 'map') applyView();
    }
  }

  /* ---------- эпохи ---------- */
  function renderTimeline() {
    const root = $('#timeline-root');
    root.append(h('div', null, h('div', { class: 'eyebrow', text: '802–1431 и после' }), h('h1', { class: 'title', text: 'Эпохи' })),
      h('p', { class: 'muted', text: 'Шесть веков строительства по порядку. Нажми на храм, чтобы открыть карточку, или покажи все постройки короля на схеме.' }));
    const tl = h('div', { class: 'tl' });
    D.timeline.forEach(e => {
      const isK = e.type === 'king';
      tl.append(h('div', { class: 'tl-item' + (isK ? '' : ' ev') },
        h('div', { class: 'yr', text: e.y }),
        h('div', null,
          h('h3', { text: e.name }), h('div', { class: 'yrs', text: e.years + (e.tag ? ' · ' + e.tag : '') }), h('p', { text: e.text }),
          isK && e.temples.length ? h('div', { class: 'chips' },
            e.temples.map(id => h('button', { class: 'chip', type: 'button', onclick: () => openTemple(id) }, byId[id].short || byId[id].name)),
            h('button', { class: 'chip', type: 'button', style: 'color:var(--accent);border-color:var(--accent)', onclick: () => setKing(e) }, 'На схеме →')) : null)));
    });
    root.append(tl);
  }

  /* ---------- камера ---------- */
  let camFile = null, camPreset = null, camBusy = false;
  function buildCamera() {
    const root = $('#camera-root');
    const pick = (id, label, cap, cls) => {
      const inp = h('input', { type: 'file', id, accept: 'image/*', 'aria-label': label }); if (cap) inp.setAttribute('capture', 'environment');
      inp.addEventListener('change', () => { if (inp.files && inp.files[0]) setShot(inp.files[0]); inp.value = ''; });
      return h('label', { class: 'btn filebtn ' + cls }, label, inp);
    };
    const sel = h('select', { class: 'field', id: 'cam-loc', 'aria-label': 'Где ты сейчас' }, h('option', { value: '' }, 'Не знаю, где я'),
      T.map(t => h('option', { value: t.id }, t.name)));
    root.append(
      h('div', null, h('div', { class: 'eyebrow', text: 'Сверка по фото' }), h('h1', { class: 'title', text: 'Камера' })),
      h('p', { class: 'muted', text: 'Сними храм, башню или барельеф. Claude определит, что в кадре, и сверит это с местом, где ты находишься.' }),
      h('div', { class: 'shot', id: 'shot' }, 'Снимка пока нет'),
      h('div', { class: 'row-btns' }, pick('cam-shot', 'Сфотографировать', true, 'primary'), pick('cam-pick', 'Выбрать из галереи', false, '')),
      h('div', { id: 'cam-locbox' }, h('label', { class: 'lbl', for: 'cam-loc', text: 'С чем сверять' }), sel, h('p', { class: 'status', id: 'cam-gps', hidden: true })),
      h('div', null, h('label', { class: 'lbl', for: 'cam-q', text: 'Вопрос к кадру, если есть' }),
        h('input', { class: 'field', id: 'cam-q', type: 'text', placeholder: 'Что это за сцена? Кто эти фигуры?', autocomplete: 'off' })),
      h('div', { class: 'row-btns' }, h('button', { class: 'btn primary', id: 'cam-go', type: 'button', disabled: true, onclick: runCam }, 'Сверить')),
      h('p', { class: 'status', id: 'cam-status' }),
      h('div', { id: 'cam-out', style: 'display:flex;flex-direction:column;gap:12px' }));
  }
  function setShot(file) {
    camFile = file;
    const box = $('#shot'); box.textContent = ''; box.classList.add('has');
    const im = h('img', { alt: 'Выбранный снимок' }); const url = URL.createObjectURL(file);
    im.onload = () => URL.revokeObjectURL(url);
    im.onerror = () => { box.classList.remove('has'); box.textContent = 'Этот файл не открывается как изображение. Попробуй JPEG или PNG.'; camFile = null; refreshCam(); };
    im.src = url; box.append(im);
    $('#cam-out').textContent = '';
    refreshCam();
  }
  function refreshCamLoc() {
    const sel = $('#cam-loc'); if (!sel) return;
    const gps = pos && pos.src === 'gps', line = $('#cam-gps');
    sel.hidden = !!gps; line.hidden = !gps;
    if (gps) {
      const cur = currentTemple(), n = nearest()[0];
      line.textContent = farFromPark() ? 'По GPS ты далеко от Ангкора: ' + fmtDist(dist(pos, byId['angkor-wat'])) + '.' : cur ? 'По GPS ты здесь: ' + cur.name + '.' : 'По GPS ближайший храм: ' + n.t.name + ', ' + fmtDist(n.d) + '.';
    }
  }
  function refreshCam() {
    const goBtn = $('#cam-go'); if (!goBtn) return;
    if (camPreset) { $('#cam-loc').value = camPreset; camPreset = null; }
    else if (!$('#cam-loc').value && pos && pos.src === 'manual') $('#cam-loc').value = pos.id;
    refreshCamLoc();
    const hint = aiHint();
    goBtn.disabled = camBusy || !camFile || !!hint;
    const st = $('#cam-status');
    if (!camBusy) { st.className = 'status'; st.textContent = hint || (camFile ? '' : 'Сначала сделай или выбери снимок.'); }
  }
  function shrink(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file), im = new Image();
      im.onload = () => {
        const k = Math.min(1, 1400 / Math.max(im.naturalWidth, im.naturalHeight));
        const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        c.toBlob(b => (b ? res(b) : rej(new Error('не удалось сжать снимок'))), 'image/jpeg', 0.85);
      };
      im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('снимок не читается')); };
      im.src = url;
    });
  }
  function camContext() {
    if (pos && pos.src === 'gps') {
      const cur = currentTemple(), n = nearest().slice(0, 3);
      const txt = farFromPark()
        ? 'GPS посетителя: ' + pos.lat.toFixed(4) + ', ' + pos.lon.toFixed(4) + '. Это далеко от Ангкора (' + fmtDist(dist(pos, byId['angkor-wat'])) + '), так что снимок, вероятно, сделан раньше или это не Ангкор.'
        : 'GPS посетителя: ' + pos.lat.toFixed(5) + ', ' + pos.lon.toFixed(5) + ', точность около ' + Math.round(pos.acc) + ' м. Ближайшие храмы по GPS: ' + n.map(x => x.t.name + ' — ' + fmtDist(x.d)).join('; ') + '.';
      return { kind: 'gps', id: cur ? cur.id : null, near: n[0], far: farFromPark(), txt };
    }
    const id = $('#cam-loc').value;
    if (id) return { kind: 'manual', id, txt: 'Посетитель сам отметил, что находится в храме: ' + byId[id].name + ' (id ' + id + ').' };
    return { kind: 'none', id: null, txt: 'Данных о местоположении нет.' };
  }
  async function runCam() {
    if (camBusy || !camFile) return;
    const ctx = camContext(), q = $('#cam-q').value.trim(), st = $('#cam-status'), out = $('#cam-out');
    camBusy = true; refreshCam(); out.textContent = ''; st.className = 'status'; st.textContent = 'Смотрю на снимок…';
    try {
      const blob = await shrink(camFile);
      const prompt = 'Ты гид-эксперт по храмам Ангкора в Камбодже. На снимке кадр, который сделал посетитель. Определи, какой это храм и что именно в кадре.\n\n' +
        'Храмы путеводителя (id — название):\n' + T.map(t => t.id + ' — ' + t.name + ' (' + t.latin + ')').join('\n') + '\n\n' +
        'Местоположение: ' + ctx.txt + '\n' +
        'Сверь изображение с местоположением. Если по одному снимку храм определить нельзя (мелкая деталь, барельеф, джунгли), опирайся на местоположение и прямо скажи об этом. Если на снимке вообще не Ангкор, скажи это.\n' +
        (q ? 'Вопрос посетителя: ' + q + '\n' : '') +
        '\nОтветь только JSON, без пояснений и без markdown, по-русски, обращаясь на «ты»:\n' +
        '{"temple_id": "id из списка или null", "temple_name": "название по-русски или пустая строка", "confidence": число от 0 до 1 — уверенность по самому снимку, "spot": "где в храме сделан кадр, если понятно, иначе пустая строка", "what": "что в кадре, 2–4 предложения: сюжет, детали, на что обратить внимание", "answer": "ответ на вопрос посетителя или пустая строка"}';
      const raw = await ask(prompt, blob);
      let r = null; try { const m = raw.match(/\{[\s\S]*\}/); r = m ? JSON.parse(m[0]) : null; } catch (e) { r = null; }
      st.textContent = '';
      if (!r) { out.append(h('p', { class: 'answer', text: raw.trim() || 'Claude ничего не ответил. Попробуй ещё раз.' })); }
      else showVerdict(r, ctx);
    } catch (e) { st.className = 'status bad'; st.textContent = e && e.code ? aiError(e) : 'Не получилось: ' + ((e && e.message) || 'неизвестная ошибка') + '.'; }
    camBusy = false; refreshCam();
  }
  function showVerdict(r, ctx) {
    const out = $('#cam-out'), t = r.temple_id && byId[r.temple_id] ? byId[r.temple_id] : null;
    const name = t ? t.name : (typeof r.temple_name === 'string' ? r.temple_name : '');
    let cls = '', head, sub = '';
    const agree = t && (ctx.id === t.id || (ctx.kind === 'gps' && !ctx.far && dist(pos, t) <= t.r * 1.5));
    if (!t) { head = name ? 'Похоже на: ' + name : 'По снимку храм не определить'; sub = ctx.id ? 'По месту ты в храме «' + byId[ctx.id].name + '».' : 'Попробуй снять общий план: башню, ворота или фасад.'; }
    else if (ctx.kind === 'none' || ctx.far) { head = 'Похоже на: ' + t.name; sub = ctx.far ? 'GPS показывает, что ты далеко от Ангкора, так что сверить с местом нельзя.' : 'Место не отмечено, сверить не с чем.'; }
    else if (agree) { cls = 'ok'; head = 'Совпадает: ' + t.name; sub = ctx.kind === 'gps' ? 'Снимок и геопозиция говорят об одном месте.' : 'Снимок подтверждает отмеченное место.'; }
    else { cls = 'bad'; head = 'Не совпадает'; sub = (ctx.id ? 'По месту ты в храме «' + byId[ctx.id].name + '»' : 'По GPS ближайший храм — ' + ctx.near.t.name + ' (' + fmtDist(ctx.near.d) + ')') + ', а кадр похож на «' + t.name + '».'; }
    const conf = typeof r.confidence === 'number' && r.confidence >= 0 && r.confidence <= 1 ? 'Уверенность по снимку: ' + Math.round(r.confidence * 100) + '%' : '';
    out.append(h('div', { class: 'verdict ' + cls }, h('div', null, h('b', { text: head }), h('span', { class: 'small muted', text: [sub, conf].filter(Boolean).join(' ') }))));
    if (typeof r.spot === 'string' && r.spot.trim()) out.append(h('p', { class: 'small muted', text: 'Где это: ' + r.spot.trim() }));
    if (typeof r.what === 'string' && r.what.trim()) out.append(h('p', { class: 'answer', text: r.what.trim() }));
    if (typeof r.answer === 'string' && r.answer.trim()) out.append(h('div', { class: 'card' }, h('div', { class: 'eyebrow', text: 'Ответ на вопрос' }), h('p', { class: 'answer', text: r.answer.trim() })));
    if (t) {
      const btns = h('div', { class: 'row-btns' }, h('button', { class: 'btn primary', type: 'button', onclick: () => openTemple(t.id) }, 'Открыть: ' + (t.short || t.name)));
      if (!(pos && pos.src === 'gps')) btns.append(h('button', { class: 'btn', type: 'button', onclick: e => { markHere(t.id); $('#cam-loc').value = t.id; e.target.textContent = '● Отмечено'; e.target.classList.add('on'); } }, 'Я здесь'));
      out.append(btns);
    }
  }

  /* ---------- день ---------- */
  const START_OPTS = [285, 300, 330, 360, 390, 420, 450, 480, 540];
  function renderDay() {
    const root = $('#day-root'); root.textContent = '';
    const sun = sunTimes(), dstr = sun.date.getUTCDate() + ' ' + ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'][sun.date.getUTCMonth()];
    const ri = Math.min(D.routes.length - 1, store.get('route', 0)), R = D.routes[ri];
    const mainOnly = store.get('mainOnly', false);
    const starts = store.get('starts', {}), start = starts[R.id] || R.start;

    root.append(h('div', null, h('div', { class: 'eyebrow', text: 'Сегодня в Ангкоре, ' + dstr }), h('h1', { class: 'title', text: 'День' })),
      h('div', { class: 'card' }, h('div', { class: 'sunrow' },
        h('div', null, h('span', { class: 'small muted', text: 'Рассвет' }), h('b', { text: fmtTime(sun.rise) })),
        h('div', null, h('span', { class: 'small muted', text: 'Закат' }), h('b', { text: fmtTime(sun.set) }))),
        h('p', { class: 'small muted', text: 'Небо светлеет минут за 25 до восхода. У прудов Ангкор-Вата места занимают к ' + fmtTime(sun.rise - 65) + '.' })));

    /* расчёт расписания */
    const stops = R.stops.filter(sp => !(mainOnly && sp.opt));
    let t = start; const rows = [];
    stops.forEach((sp, i) => {
      const tm = sp.id ? byId[sp.id] : null; const warn = [];
      if (tm && t < tm.open) { warn.push('Открывается в ' + fmtTime(tm.open) + ', придётся подождать.'); t = tm.open; }
      const arr = t;
      if (sp.sun === 'rise' && arr > sun.rise - 45) warn.push('Рассвет в ' + fmtTime(sun.rise) + '. Чтобы занять место, приезжай к ' + fmtTime(sun.rise - 65) + '.');
      if (sp.sun === 'set') {
        if (arr > sun.set - 30) warn.push('Закат в ' + fmtTime(sun.set) + ', ты не успеваешь. Сократи маршрут или выезжай раньше.');
        else if (sp.id === 'phnom-bakheng' && arr > 16 * 60 + 30) warn.push('После 16:30 наверх часто уже не пускают: лимит 300 человек.');
        else if (arr < sun.set - 150) warn.push('До заката больше двух с половиной часов. Выезжай позже или добавь остановку.');
      }
      if (tm && arr + sp.min > tm.close + 5 && sp.sun !== 'set') warn.push('Закрывается в ' + fmtTime(tm.close) + ', времени не хватит.');
      rows.push({ sp, tm, arr, warn });
      t = arr + sp.min; if (sp.sun === 'set') t = Math.max(t, sun.set + 10);
      t += i < stops.length - 1 ? (sp.go || 0) : 0;
    });
    const end = t;

    const sel = h('select', { class: 'field', id: 'day-start', 'aria-label': 'Время выезда' }, START_OPTS.map(m => h('option', { value: m }, 'Выезд в ' + fmtTime(m))));
    sel.value = String(START_OPTS.includes(start) ? start : R.start);
    sel.addEventListener('change', () => { starts[R.id] = +sel.value; store.set('starts', starts); renderDay(); });
    root.append(h('div', { class: 'card' },
      h('h3', { text: 'Маршрут' }),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Маршрут дня' }, D.routes.map((r, i) => h('button', { type: 'button', 'aria-pressed': String(i === ri), onclick: () => { store.set('route', i); renderDay(); } }, r.name.split(' ')[0] === 'Бантей' ? 'Дальние' : r.name))),
      h('p', { class: 'small muted', text: R.name + '. ' + R.sub + '.' }),
      h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:8px' }, sel,
        h('button', { class: 'btn' + (mainOnly ? ' on' : ''), type: 'button', 'aria-pressed': String(mainOnly), onclick: () => { store.set('mainOnly', !mainOnly); renderDay(); } }, mainOnly ? '✓ Только главное' : 'Только главное')),
      h('div', { class: 'sched' }, rows.map(r => h('div', { class: 'stop' + (r.tm ? '' : ' rest') + (r.tm && visited[r.tm.id] ? ' vis' : '') },
        h('div', { class: 'tm', text: fmtTime(r.arr) }),
        h('div', null,
          r.tm ? h('button', { class: 'nm', type: 'button', onclick: () => openTemple(r.tm.id) }, r.tm.name) : h('div', { class: 'nm', text: r.sp.label }),
          h('div', { class: 'nt', text: '≈ ' + fmtDur(r.sp.min) + (r.sp.opt ? ' · можно пропустить' : '') + (r.sp.note ? ' · ' + r.sp.note : '') }),
          r.warn.map(w => h('div', { class: 'warn', text: w })))))),
      h('p', { class: 'small muted', text: 'Конец около ' + fmtTime(end) + ', всего ≈ ' + fmtDur(Math.round((end - start) / 5) * 5) + '. Время на осмотр и переезды на тук-туке — мои оценки, а не замеры.' })));

    root.append(h('div', { class: 'card' }, h('h3', { text: 'Билеты и часы' }),
      h('dl', { class: 'kv' },
        h('dt', { text: '1 день' }), h('dd', { text: '$37' }),
        h('dt', { text: '3 дня' }), h('dd', { text: '$62, любые три дня из десяти' }),
        h('dt', { text: '7 дней' }), h('dd', { text: '$72, любые семь дней из тридцати' }),
        h('dt', { text: 'Ангкор-Ват' }), h('dd', { text: '5:00–18:00' }),
        h('dt', { text: 'Сра Сранг, Пре Руп' }), h('dd', { text: '5:00–19:00' }),
        h('dt', { text: 'Пном Бакхенг' }), h('dd', { text: 'до 19:00, наверху не больше 300 человек' }),
        h('dt', { text: 'Остальные' }), h('dd', { text: '6:00–18:30' })),
      h('p', { class: 'small', text: 'Билет именной, с фотографией; детям до 12 лет вход бесплатный. Продаёт его только государственная компания Angkor Enterprise: на сайте, в приложении Angkor Pass и в кассе в Сием-Рипе. Один билет действует во всех храмах путеводителя.' }),
      h('div', { class: 'row-btns' }, h('a', { class: 'btn', href: 'https://www.angkorenterprise.gov.kh/', target: '_blank', rel: 'noopener' }, 'Сайт Angkor Enterprise')),
      h('p', { class: 'small muted', text: 'Цены и часы сверены в декабре 2026 года. Часы иногда сдвигают по сезону, проверь перед выездом.' })));

    const chk = store.get('check', {});
    root.append(h('div', { class: 'card' }, h('h3', { text: 'С собой' }),
      h('div', null, D.checklist.map(c => {
        const inp = h('input', { type: 'checkbox', id: 'chk-' + c.id, checked: !!chk[c.id] });
        inp.addEventListener('change', () => { chk[c.id] = inp.checked; store.set('check', chk); });
        return h('label', { class: 'check', for: 'chk-' + c.id }, inp, h('span', { text: c.t }), h('small', { text: c.d }));
      })),
      h('div', { class: 'row-btns' }, h('button', { class: 'btn quiet', type: 'button', onclick: () => { store.set('check', {}); renderDay(); } }, 'Снять все галочки'))));

    /* о приложении и настройки */
    const about = h('div', { class: 'card' }, h('h3', { text: 'О приложении' }));
    const done = T.filter(x => visited[x.id]).length;
    const reset = h('button', { class: 'btn quiet', type: 'button' }, 'Сбросить отметки посещений');
    reset.addEventListener('click', () => {
      if (reset.dataset.sure) { visited = {}; store.set('visited', visited); paintMarks(); renderDay(); }
      else { reset.dataset.sure = '1'; reset.textContent = 'Точно сбросить ' + done + '? Нажми ещё раз'; }
    });
    about.append(h('p', { class: 'small', text: 'Отмечено храмов: ' + done + ' из ' + T.length + '. Заметок: ' + Object.keys(notes).length + '. Отметки и заметки хранятся только в этом браузере.' }));
    if (done) about.append(h('div', { class: 'row-btns' }, reset));
    if (IN_CLAUDE) about.append(h('p', { class: 'small muted', text: 'Внутри Claude страница не получает геопозицию и не работает без сети. Место отмечается кнопкой «Я здесь» в карточке храма или снимком на вкладке «Камера».' }));
    else {
      about.append(h('p', { class: 'small muted', text: CAN_GPS ? 'Геопозиция включается нажатием на строку в шапке. Страница сохраняется в кэше и открывается без сети.' : 'Геопозиция работает только при открытии по HTTPS.' }));
      const key = h('input', { class: 'field', id: 'api-key', type: 'password', placeholder: 'sk-ant-…', autocomplete: 'off', 'aria-label': 'Ключ Anthropic API' });
      key.value = store.get('apiKey', '');
      about.append(h('div', null, h('label', { class: 'lbl', for: 'api-key', text: 'Ключ Anthropic API для распознавания фото' }), key),
        h('div', { class: 'row-btns' }, h('button', { class: 'btn', type: 'button', onclick: e => { store.set('apiKey', key.value.trim()); AI.kind = key.value.trim() ? 'api' : null; AI.images = !!AI.kind; e.target.textContent = 'Сохранено'; refreshCam(); } }, 'Сохранить ключ')),
        h('p', { class: 'small muted', text: 'Ключ хранится только в этом браузере и уходит напрямую в Anthropic вместе со снимком.' }));
    }
    about.append(h('p', { class: 'small muted', text: 'Координаты храмов приблизительные, схема дорог условная. Тексты написал Claude по общеизвестным источникам об Ангкоре; спорные датировки даны по самой распространённой версии.' }));
    root.append(about);
  }

  /* ---------- запуск ---------- */
  function start(data) {
    data = data || {};
    buildMap(); renderTimeline(); buildCamera();
    pos = manualPos(); updateWhere();
    fitBox(D.map.core, 1.02);
    const name = (location.hash || '').slice(1);
    const tab = TABS.includes(name) ? name : byId[name] ? 'temples' : TABS.includes(data.tab) ? data.tab : 'map';
    go(tab);
    const open = byId[name] ? name : data.open;
    if (open && byId[open]) openTemple(open);
    if (data.q) $('#cam-q').value = data.q;
    initAI(); initVoice();
    if (CAN_GPS && store.get('gps', false)) startGPS();
    if (!IN_CLAUDE && 'serviceWorker' in navigator && location.protocol === 'https:') {
      document.head.append(h('link', { rel: 'manifest', href: 'manifest.webmanifest' }), h('link', { rel: 'apple-touch-icon', href: 'icon-180.png' }),
        h('meta', { name: 'apple-mobile-web-app-capable', content: 'yes' }), h('meta', { name: 'apple-mobile-web-app-title', content: 'Ангкор' }));
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => ({ tab: state.tab, open: state.open, q: ($('#cam-q') || {}).value || '' }));
  if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || {});
})();
