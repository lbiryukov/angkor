/* Карта на холсте: слои из OpenStreetMap (лес, вода, дороги, стены и контуры храмов), маршруты дня, метки и подписи. */
(function () {
  'use strict';
  const AG = window.AG, { T, byId, MAPD, store, h, $, state, label } = AG;
  const cv = $('#map'), ctx = cv.getContext('2d');
  const O = MAPD.origin || [103.859, 13.4412], KX = MAPD.k ? MAPD.k[0] : 108271, KY = MAPD.k ? MAPD.k[1] : 110574;
  const X = lon => (lon - O[0]) * KX, Y = lat => (lat - O[1]) * KY;
  const BOUNDS = MAPD.bounds || [-12000, -14000, 14000, 20000];
  const CORE = [X(103.823), Y(13.400), X(103.960), Y(13.474)];
  const view = { cx: 0, cy: 0, z: 0.03 };
  let W = 0, H = 0, dpr = 1, raf = 0, inited = false, fitted = false, pal = null, forestPat = null;

  /* ---------- данные ---------- */
  function dec(a) {
    const p = new Float32Array(a.length); let x = 0, y = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < a.length; i += 2) {
      x += a[i]; y += a[i + 1]; p[i] = x; p[i + 1] = y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return { p, b: [x0, y0, x1, y1] };
  }
  const LY = {};
  function load() {
    const src = MAPD.layers || {};
    ['wline', 'ra', 'rb', 'rc', 'rd', 'wall', 'bld'].forEach(k => { LY[k] = (src[k] || []).map(dec); });
    ['forest', 'water'].forEach(k => { LY[k] = (src[k] || []).map(rings => { const rs = rings.map(dec); return { rings: rs, b: rs[0].b }; }); });
    LY.routes = {};
    Object.keys(MAPD.routes || {}).forEach(id => { LY.routes[id] = MAPD.routes[id].filter(l => l.p).map(l => { const d = dec(l.p); return { from: l.a, to: l.b, walk: l.walk, p: d.p, b: d.b }; }); });
  }
  const marks = T.filter(t => !t.geo).map(t => ({ t, x: X(t.lon), y: Y(t.lat) }));
  /* подписи без значка: город и большие водоёмы */
  const GEO = [{ t: 'Сием-Рип', x: X(103.8560), y: Y(13.3560), town: true }].concat(T.filter(t => t.geo).map(t => ({ t: label(t), x: X(t.lon), y: Y(t.lat) + (t.id === 'angkor-thom' ? 1150 : 420), minZ: 0.02 })));

  /* ---------- палитра ---------- */
  function isDark() {
    const th = document.documentElement.getAttribute('data-theme');
    return th ? th === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  function palette() {
    const cs = getComputedStyle(document.documentElement), v = n => cs.getPropertyValue(n).trim();
    const d = isDark();
    pal = d ? { land: '#101713', forest: '#16241B', dot: 'rgba(120,160,125,.16)', water: '#143039', shore: '#2F6975', ra: '#515B4E', raC: '#161C17', rb: '#3F483E', rc: '#2C352D', foot: '#77836F', wall: '#B4AF9C', bld: '#8F8B79', bldE: '#CFC9B4', dry: '#5E6A60' }
      : { land: '#EAEEE3', forest: '#D5E2CB', dot: 'rgba(70,110,70,.13)', water: '#BBDCE3', shore: '#79AEBA', ra: '#FFFFFF', raC: '#B5AD98', rb: '#FCFAF2', rc: '#F2EFE4', foot: '#8F8672', wall: '#5E594C', bld: '#857D6C', bldE: '#57523F', dry: '#9AA391' };
    pal.ink = v('--ink'); pal.muted = v('--muted'); pal.accent = v('--accent'); pal.accentInk = v('--accent-ink'); pal.ok = v('--ok'); pal.surface = v('--surface'); pal.me = v('--water');
    const c = document.createElement('canvas'); c.width = c.height = 14;
    const g = c.getContext('2d'); g.fillStyle = pal.dot;
    [[3, 4, 1.3], [10, 9, 1.5], [9, 2, 0.9], [2, 11, 1]].forEach(d2 => { g.beginPath(); g.arc(d2[0], d2[1], d2[2], 0, 7); g.fill(); });
    forestPat = ctx.createPattern(c, 'repeat');
  }

  /* ---------- вид ---------- */
  const sx = x => W / 2 + (x - view.cx) * view.z, sy = y => H / 2 - (y - view.cy) * view.z;
  function world() { ctx.setTransform(dpr * view.z, 0, 0, -dpr * view.z, dpr * (W / 2 - view.cx * view.z), dpr * (H / 2 + view.cy * view.z)); }
  function screen() { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
  function clamp() {
    const zmin = Math.min(W / (BOUNDS[2] - BOUNDS[0]), H / (BOUNDS[3] - BOUNDS[1])) * 0.8;
    view.z = Math.max(zmin, Math.min(5, view.z));
    view.cx = Math.max(BOUNDS[0], Math.min(BOUNDS[2], view.cx)); view.cy = Math.max(BOUNDS[1], Math.min(BOUNDS[3], view.cy));
  }
  const TOP = 100;   /* сколько пикселей сверху занимают кнопки маршрута и плашка */
  function fit(b, pad, top) {
    if (!W) return;
    const t = top || 0;
    view.z = Math.min(W / (b[2] - b[0]), (H - t) / (b[3] - b[1])) / (pad || 1.1);
    const edge = (H - (b[3] - b[1]) * view.z) / 2;   /* верхний край области, если её просто отцентровать */
    view.cx = (b[0] + b[2]) / 2; view.cy = (b[1] + b[3]) / 2 + (t ? Math.max(0, t + 14 - edge) / view.z : 0); redraw();
  }
  function zoomAt(px, py, f) {
    const wx = view.cx + (px - W / 2) / view.z, wy = view.cy - (py - H / 2) / view.z;
    view.z *= f; clamp();
    view.cx = wx - (px - W / 2) / view.z; view.cy = wy + (py - H / 2) / view.z;
    redraw();
  }
  function resize() {
    const r = cv.getBoundingClientRect(); if (!r.width || !r.height) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (r.width !== W || r.height !== H) { W = r.width; H = r.height; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    if (!fitted) { fitted = true; const rt = routeBox(); fit(rt || CORE, rt ? 1.2 : 1.04, rt ? TOP : 0); }
    redraw();
  }
  function redraw() { if (!raf && inited) raf = requestAnimationFrame(() => { raf = 0; draw(); }); }

  /* ---------- отрисовка ---------- */
  let vb = [0, 0, 0, 0];
  const vis = b => !(b[2] < vb[0] || b[0] > vb[2] || b[3] < vb[1] || b[1] > vb[3]);
  function lines(list) {
    ctx.beginPath();
    for (let k = 0; k < list.length; k++) {
      const f = list[k]; if (!vis(f.b)) continue;
      const p = f.p; ctx.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
    }
  }
  function polys(list, minPx) {
    ctx.beginPath();
    for (let k = 0; k < list.length; k++) {
      const f = list[k]; if (!vis(f.b) || (f.b[2] - f.b[0]) * view.z < minPx && (f.b[3] - f.b[1]) * view.z < minPx) continue;
      for (const r of f.rings) { const p = r.p; ctx.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]); ctx.closePath(); }
    }
  }
  function rings(list) {
    ctx.beginPath();
    for (let k = 0; k < list.length; k++) {
      const f = list[k]; if (!vis(f.b)) continue;
      const p = f.p; ctx.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]); ctx.closePath();
    }
  }
  const px = n => n / view.z;                       /* толщина в пикселях экрана → в метрах карты */
  const cl = (v, a, b) => Math.max(a, Math.min(b, v));
  function stroke(color, wpx, dash) { ctx.strokeStyle = color; ctx.lineWidth = px(wpx); ctx.setLineDash(dash ? dash.map(px) : []); ctx.stroke(); }

  function draw() {
    if (!W) return;
    if (!pal) palette();
    clamp();
    const z = view.z;
    vb = [view.cx - W / 2 / z, view.cy - H / 2 / z, view.cx + W / 2 / z, view.cy + H / 2 / z];
    screen(); ctx.fillStyle = pal.land; ctx.fillRect(0, 0, W, H);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    world(); polys(LY.forest, 3); ctx.fillStyle = pal.forest; ctx.fill('evenodd');
    if (forestPat && z > 0.012) { screen(); ctx.fillStyle = forestPat; ctx.fill('evenodd'); world(); }

    polys(LY.water, 1.5); ctx.fillStyle = pal.water; ctx.fill('evenodd'); stroke(pal.shore, 1);
    if (z >= 0.02) { lines(LY.wline); stroke(pal.shore, cl(5 * z, 1, 4)); }

    /* дороги: сначала обводка, потом заливка, от мелких к крупным */
    const wa = cl(11 * z, 2.2, 11), wb = cl(8 * z, 1.4, 8), wc = cl(5.5 * z, 0.9, 6);
    if (z >= 0.07) { lines(LY.rc); stroke(pal.raC, wc + 1.4); }
    if (z >= 0.018) { lines(LY.rb); stroke(pal.raC, wb + 1.6); }
    lines(LY.ra); stroke(pal.raC, wa + 1.8);
    if (z >= 0.07) { lines(LY.rc); stroke(pal.rc, wc); }
    if (z >= 0.018) { lines(LY.rb); stroke(pal.rb, wb); }
    lines(LY.ra); stroke(pal.ra, wa);
    if (z >= 0.3) { lines(LY.rd); stroke(pal.foot, cl(2.2 * z, 1, 2.6), [4, 4]); }

    if (z >= 0.1) {
      rings(LY.bld); ctx.fillStyle = pal.bld; ctx.fill(); stroke(pal.bldE, 0.8);
      lines(LY.wall); stroke(pal.wall, cl(2.4 * z, 1, 2.6));
    }
    drawRoute();
    screen(); ctx.setLineDash([]);
    drawMarks();
    drawMe();
    const step = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].find(s => s * z >= 46) || 20000;
    $('#scale-bar').style.width = Math.round(step * z) + 'px';
    $('#scale-t').textContent = step < 1000 ? step + ' м' : (step / 1000) + ' км';
  }

  /* ---------- маршрут ---------- */
  let routeId = store.get('mapRoute', null);
  if (routeId === null || routeId && !AG.D.routes.some(r => r.id === routeId)) { const r0 = AG.D.routes[Math.min(AG.D.routes.length - 1, store.get('route', 0))]; routeId = r0 ? r0.id : ''; }
  function routeStops() {
    const legs = MAPD.routes[routeId] || [], ids = [];
    legs.forEach((l, i) => { if (i === 0 && l.a) ids.push(l.a); if (l.b) ids.push(l.b); });
    return ids.filter((id, i) => byId[id] && ids.indexOf(id) === i);
  }
  function routeBox() {
    const legs = LY.routes && LY.routes[routeId]; if (!legs || !legs.length) return null;
    const b = [1e9, 1e9, -1e9, -1e9];
    legs.forEach(l => { b[0] = Math.min(b[0], l.b[0]); b[1] = Math.min(b[1], l.b[1]); b[2] = Math.max(b[2], l.b[2]); b[3] = Math.max(b[3], l.b[3]); });
    return b;
  }
  function drawRoute() {
    const legs = LY.routes[routeId]; if (!legs) return;
    const drive = legs.filter(l => !l.walk), walk = legs.filter(l => l.walk);
    lines(drive); stroke(pal.surface, 7); lines(drive); stroke(pal.accent, 4);
    lines(walk); stroke(pal.surface, 5); lines(walk); stroke(pal.accent, 2.6, [1, 6]);
  }
  function paintRouteBar() {
    const bar = $('#routebar'); bar.textContent = '';
    const opts = [['', 'Без маршрута']].concat(AG.D.routes.map(r => [r.id, r.tab || r.name]));
    opts.forEach(o => bar.append(h('button', { type: 'button', 'aria-pressed': String(o[0] === routeId), onclick: () => setRoute(o[0], !!o[0]) }, o[1])));
    const info = $('#routeinfo'), legs = MAPD.routes[routeId];
    info.hidden = !legs;
    if (legs) {
      const R = AG.D.routes.find(r => r.id === routeId), km = legs.reduce((s, l) => s + (l.km || 0), 0), off = legs.some(l => l.off);
      const n = routeStops().length, w = n % 10 === 1 && n % 100 !== 11 ? 'остановка' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'остановки' : 'остановок';
      info.textContent = (R ? R.name : '') + ' · ' + AG.fmtDist(km * 1000) + (off ? ' плюс дорога за краем карты' : '') + ' · ' + n + ' ' + w;
    }
  }
  function setRoute(id, doFit) {
    routeId = id || ''; store.set('mapRoute', routeId);
    const ri = AG.D.routes.findIndex(r => r.id === routeId); if (ri >= 0) store.set('route', ri);
    paintRouteBar();
    if (doFit) { fitted = true; const b = routeBox(); if (b && W) fit(b, 1.2, TOP); }
    redraw();
  }

  /* ---------- метки и подписи ---------- */
  const TIER_Z = { 1: 0, 2: 0.02, 3: 0.055, 4: 0.16 };
  let shown = [];
  function drawMarks() {
    const z = view.z, placed = [], stops = routeStops(), king = state.king;
    const hit = (a) => placed.some(b => !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]));
    shown = [];
    const list = marks.map(m => {
      const t = m.t, si = stops.indexOf(t.id), sel = state.sel === t.id, hi = king && king.temples.includes(t.id);
      const on = sel || si >= 0 || hi || z >= (TIER_Z[t.tier || 3] || 0);
      return { m, t, si, sel, hi, on, pr: (sel ? 0 : si >= 0 ? 1 : hi ? 2 : 2 + (t.tier || 3)) };
    }).filter(o => o.on && o.m.x > vb[0] - 400 && o.m.x < vb[2] + 400 && o.m.y > vb[1] - 400 && o.m.y < vb[3] + 400).sort((a, b) => a.pr - b.pr);

    /* значки */
    list.forEach(o => {
      const x = sx(o.m.x), y = sy(o.m.y), t = o.t, big = (t.tier || 3) === 1;
      ctx.globalAlpha = king && !o.hi && !o.sel ? 0.3 : 1;
      if (o.si >= 0) {
        ctx.beginPath(); ctx.arc(x, y, 10.5, 0, 7); ctx.fillStyle = AG.visited[t.id] ? pal.ok : pal.accent; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = pal.surface; ctx.stroke();
        ctx.fillStyle = pal.accentInk; ctx.font = '600 11.5px "Golos Text", system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(o.si + 1), x, y + 0.5);
        o.rad = 12;
      } else {
        const r = big ? 6 : (t.tier || 3) >= 4 ? 3.6 : 4.6;
        ctx.beginPath();
        if (t.kind === 'baray' || t.kind === 'museum' || t.kind === 'city') ctx.arc(x, y, r * 0.9, 0, 7);
        else if (t.kind === 'hill') { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y + r * 0.8); ctx.lineTo(x - r, y + r * 0.8); ctx.closePath(); }
        else if (t.kind === 'gate' || t.kind === 'bridge') ctx.rect(x - r * 0.75, y - r * 0.75, r * 1.5, r * 1.5);
        else { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); }
        ctx.fillStyle = o.sel ? pal.accent : AG.visited[t.id] ? pal.ok : big ? pal.ink : pal.surface;
        ctx.fill(); ctx.lineWidth = 1.6; ctx.strokeStyle = o.sel ? pal.accent : AG.visited[t.id] ? pal.ok : pal.ink; ctx.stroke();
        if (o.sel || o.hi) { ctx.beginPath(); ctx.arc(x, y, r + 6, 0, 7); ctx.lineWidth = 1.6; ctx.strokeStyle = pal.accent; ctx.stroke(); }
        o.rad = r + 2;
      }
      o.x = x; o.y = y; placed.push([x - o.rad, y - o.rad, x + o.rad, y + o.rad]); shown.push(o);
    });
    ctx.globalAlpha = 1;

    /* подписи: пробуем справа, слева, снизу, сверху; что не влезло — пропускаем */
    ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round';
    list.forEach(o => {
      const t = o.t, big = (t.tier || 3) === 1, txt = big ? label(t).toUpperCase() : label(t);
      ctx.font = big ? '15px Forum, Georgia, serif' : ((o.si >= 0 || o.sel ? '600 ' : '500 ') + '12px "Golos Text", system-ui, sans-serif');
      if ('letterSpacing' in ctx) ctx.letterSpacing = big ? '0.9px' : '0px';
      const w = ctx.measureText(txt).width, hgt = big ? 15 : 12, g = o.rad + 4;
      const tries = [[o.x + g, o.y + hgt * 0.36, 'left'], [o.x - g - w, o.y + hgt * 0.36, 'left'], [o.x - w / 2, o.y + g + hgt, 'left'], [o.x - w / 2, o.y - g - 2, 'left']];
      for (const c of tries) {
        const box = [c[0] - 2, c[1] - hgt, c[0] + w + 2, c[1] + 3];
        if (hit(box) && !o.sel) continue;
        placed.push(box);
        ctx.globalAlpha = king && !o.hi && !o.sel ? 0.35 : 1;
        ctx.textAlign = 'left'; ctx.lineWidth = 3.6; ctx.strokeStyle = pal.land; ctx.strokeText(txt, c[0], c[1]);
        ctx.fillStyle = pal.ink; ctx.fillText(txt, c[0], c[1]);
        break;
      }
    });
    ctx.globalAlpha = 1; if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    GEO.forEach(gl => {
      const x = sx(gl.x), y = sy(gl.y); if (x < -80 || x > W + 80 || y < -20 || y > H + 20 || view.z < (gl.minZ || 0)) return;
      ctx.font = (gl.town ? '500 11px' : 'italic 12px') + ' "Golos Text", system-ui, sans-serif'; if ('letterSpacing' in ctx) ctx.letterSpacing = gl.town ? '1.4px' : '0.3px';
      const txt = gl.town ? gl.t.toUpperCase() : gl.t, w = ctx.measureText(txt).width, box = [x - w / 2 - 2, y - 11, x + w / 2 + 2, y + 3];
      if (hit(box)) return; placed.push(box);
      ctx.textAlign = 'left'; ctx.lineWidth = 3.4; ctx.strokeStyle = pal.land; ctx.strokeText(txt, x - w / 2, y); ctx.fillStyle = pal.muted; ctx.fillText(txt, x - w / 2, y);
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    });
  }
  function drawMe() {
    const p = AG.pos(); if (!p || p.src !== 'gps' || !onMap(p)) return;
    const x = sx(X(p.lon)), y = sy(Y(p.lat)), r = Math.max(10, (p.acc || 0) * view.z);
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.globalAlpha = 0.18; ctx.fillStyle = pal.me; ctx.fill(); ctx.globalAlpha = 1; ctx.lineWidth = 1; ctx.strokeStyle = pal.me; ctx.stroke();
    const hd = AG.cam.heading && AG.cam.heading();
    if (hd != null) { const a = (hd - 90) * Math.PI / 180; ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, 26, a - 0.45, a + 0.45); ctx.closePath(); ctx.globalAlpha = 0.35; ctx.fillStyle = pal.me; ctx.fill(); ctx.globalAlpha = 1; }
    ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fillStyle = pal.me; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = '#fff'; ctx.stroke();
  }

  /* ---------- выбор и подсветка ---------- */
  function select(id) {
    state.sel = id || null;
    const card = $('#mapcard'); card.textContent = '';
    $('#v-map').classList.toggle('lifted', !!id);
    card.hidden = !id;
    if (id) {
      const t = byId[id], p = AG.pos();
      const meta = [t.kind && t.kind !== 'temple' ? AG.KINDS[t.kind] : null, t.kingName, t.built].filter(Boolean);
      if (p && !AG.farFromPark()) meta.push(AG.currentTemple() === t ? 'ты здесь' : AG.fmtDist(AG.dist(p, t)) + (p.src === 'manual' ? ' от отмеченного места' : ' от тебя'));
      card.append(h('h3', { text: label(t) }),
        h('div', { class: 'acts' }, h('button', { class: 'btn primary', type: 'button', onclick: () => AG.openTemple(id) }, 'Открыть'),
          h('button', { class: 'btn x', type: 'button', 'aria-label': 'Закрыть', onclick: () => select(null) }, '×')),
        h('div', { class: 'meta', text: meta.join(' · ') }));
    }
    redraw();
  }
  function setKing(k) {
    state.king = k && k.temples.length ? k : null;
    const chip = $('#kingchip'); chip.hidden = !state.king;
    if (state.king) {
      chip.textContent = state.king.name + ' · ' + state.king.temples.length + ' ✕';
      AG.go('map');
      const ts = state.king.temples.map(id => byId[id]);
      fitted = true;
      fit([Math.min(...ts.map(t => X(t.lon))) - 500, Math.min(...ts.map(t => Y(t.lat))) - 500, Math.max(...ts.map(t => X(t.lon))) + 500, Math.max(...ts.map(t => Y(t.lat))) + 500], 1.25);
    }
    select(null);
  }
  function showOn(id) {
    const t = byId[id]; AG.go('map');
    fitted = true; view.cx = X(t.lon); view.cy = Y(t.lat); view.z = Math.max(view.z, Math.min(1.2, W / (Math.max(t.r, 120) * 5)));
    select(id);
  }
  function center(p, span) { fitted = true; view.cx = X(p.lon); view.cy = Y(p.lat); if (span && W) view.z = W / span; redraw(); }
  function onMap(p) { const x = X(p.lon), y = Y(p.lat); return x > BOUNDS[0] && x < BOUNDS[2] && y > BOUNDS[1] && y < BOUNDS[3]; }

  /* ---------- жесты ---------- */
  function init() {
    load(); inited = true; paintRouteBar();
    const pts = new Map(); let moved = 0, pinch = 0, lastTap = 0;
    cv.addEventListener('pointerdown', e => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) moved = 0;
      if (pts.size === 2) { const a = [...pts.values()]; pinch = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); moved = 99; }
    });
    cv.addEventListener('pointermove', e => {
      const p = pts.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (pts.size === 1) { moved += Math.abs(dx) + Math.abs(dy); view.cx -= dx / view.z; view.cy += dy / view.z; redraw(); }
      p.x = e.clientX; p.y = e.clientY;
      if (pts.size === 2) {
        const a = [...pts.values()], d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y), r = cv.getBoundingClientRect();
        if (pinch > 0 && d > 0) zoomAt((a[0].x + a[1].x) / 2 - r.left, (a[0].y + a[1].y) / 2 - r.top, d / pinch);
        pinch = d;
      }
    });
    const up = e => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId); pinch = 0;
      if (e.type !== 'pointerup' || pts.size || moved >= 9) return;
      const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, now = Date.now();
      let best = null, bd = 26;
      shown.forEach(o => { const d = Math.hypot(o.x - x, o.y - y); if (d < bd) { bd = d; best = o; } });
      if (best) select(best.t.id);
      else if (now - lastTap < 320) zoomAt(x, y, 2);
      else select(null);
      lastTap = now;
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('pointerleave', up);
    cv.addEventListener('wheel', e => { e.preventDefault(); const r = cv.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.25 : 0.8); }, { passive: false });
    $('#z-in').addEventListener('click', () => zoomAt(W / 2, H / 2, 1.7));
    $('#z-out').addEventListener('click', () => zoomAt(W / 2, H / 2, 1 / 1.7));
    let wide = false;
    $('#z-fit').addEventListener('click', () => { wide = !wide; fit(wide ? BOUNDS : (routeBox() || CORE), wide ? 1.02 : routeBox() ? 1.2 : 1.04, !wide && routeBox() ? TOP : 0); });
    $('#z-me').addEventListener('click', () => { const p = AG.pos(); if (p && onMap(p)) center(p, 900); });
    $('#kingchip').addEventListener('click', () => setKing(null));
    window.addEventListener('resize', resize);
    const themed = () => { pal = null; redraw(); };
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', themed);
    new MutationObserver(themed).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    if (document.fonts && document.fonts.load) Promise.all([document.fonts.load('15px Forum'), document.fonts.load('500 12px "Golos Text"')]).then(redraw, () => {});
  }

  Object.assign(AG.map, { init, resize, redraw, select, setKing, showOn, center, onMap, setRoute, debug: () => ({ view, W, H, box: routeBox(), core: CORE }) });
})();
