/* Карта: два слоя с общим видом, выбором и маршрутом. Главный — 3D-сцена (map3d.js), поверх неё здесь рисуются подписи и номера.
   Запасной — плоский план на холсте: лес, вода, дороги, стены и контуры храмов из OpenStreetMap; он же включается, если в браузере нет WebGL2.
   Жесты: палец двигает, два пальца приближают, поворачивают и наклоняют, касание выбирает место. */
(function () {
  'use strict';
  const AG = window.AG, { T, byId, MAPD, store, h, $, state, label } = AG, GL = AG.scene;
  const cv = $('#map'), ctx = cv.getContext('2d');
  const O = MAPD.origin || [103.859, 13.4412], KX = MAPD.k ? MAPD.k[0] : 108271, KY = MAPD.k ? MAPD.k[1] : 110574;
  const X = lon => (lon - O[0]) * KX, Y = lat => (lat - O[1]) * KY;
  const BOUNDS = MAPD.bounds || [-12000, -14000, 14000, 20000];
  const WIDE = [-12000, -21000, 76500, 41000];                /* 3D шире плана: Бенг Меалеа, Кулен и Кох Кер стоят на условной земле */
  const CORE = [X(103.823), Y(13.400), X(103.960), Y(13.474)];
  const TILT = 52, ROT = -18, ZMAX = 16;                     /* ZMAX — на экран телефона помещается 25 метров */
  const view = { cx: 0, cy: 0, z: 0.03, rot: ROT, tilt: TILT };
  const cl = (v, a, b) => Math.max(a, Math.min(b, v));
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  let W = 0, H = 0, dpr = 1, raf = 0, inited = false, fitted = false, pal = null, forestPat = null, scene = null, layer = store.get('layer', '3d'), anim = null, lift = 108;   /* lift — сколько места снизу занимает карточка */
  const is3 = () => layer === '3d' && !!scene, held = () => state.sel || state.pt;   /* held — внизу открыта карточка места или детали */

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
    const src = MAPD.layers || {}, far = MAPD.far || {}, all = k => (src[k] || []).concat(far[k] || []);   /* far — дороги и вода у дальних мест за краем плана */
    ['wline', 'ra', 'rb', 'rc', 'rd', 'wall', 'bld'].forEach(k => { LY[k] = all(k).map(dec); });
    ['forest', 'water'].forEach(k => { LY[k] = all(k).map(rings => { const rs = rings.map(dec); return { rings: rs, b: rs[0].b }; }); });
    LY.routes = {};
    Object.keys(MAPD.routes || {}).forEach(id => { LY.routes[id] = MAPD.routes[id].filter(l => l.p).map(l => { const d = dec(l.p); return { from: l.a, to: l.b, walk: l.walk, p: d.p, b: d.b }; }); });
  }
  const marks = T.filter(t => !t.geo).map(t => ({ t, x: X(t.lon), y: Y(t.lat) }));
  /* подписи без значка: город и большие водоёмы; у мест из списка они тоже нажимаются */
  const GEO = [{ t: 'Сием-Рип', x: X(103.8560), y: Y(13.3560), town: true }].concat(T.filter(t => t.geo).map(t => ({ t: label(t), id: t.id, x: X(t.lon), y: Y(t.lat) + (t.id === 'angkor-thom' ? 1150 : 420), minZ: 0.02 })));

  /* ---------- палитра ---------- */
  function isDark() {
    const th = document.documentElement.getAttribute('data-theme');
    return th ? th === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  function palette() {
    const cs = getComputedStyle(document.documentElement), v = n => cs.getPropertyValue(n).trim();
    const d = isDark();
    pal = d ? { land: '#101713', forest: '#16241B', dot: 'rgba(120,160,125,.16)', water: '#143039', shore: '#2F6975', ra: '#515B4E', raC: '#161C17', rb: '#3F483E', rc: '#2C352D', foot: '#77836F', wall: '#B4AF9C', bld: '#8F8B79', bldE: '#CFC9B4', dry: '#5E6A60', halo: 'rgba(15,21,18,.86)' }
      : { land: '#EAEEE3', forest: '#D5E2CB', dot: 'rgba(70,110,70,.13)', water: '#BBDCE3', shore: '#79AEBA', ra: '#FFFFFF', raC: '#B5AD98', rb: '#FCFAF2', rc: '#F2EFE4', foot: '#8F8672', wall: '#5E594C', bld: '#857D6C', bldE: '#57523F', dry: '#9AA391', halo: 'rgba(249,250,243,.88)' };
    pal.dark = d; pal.ink = v('--ink'); pal.muted = v('--muted'); pal.accent = v('--accent'); pal.accentInk = v('--accent-ink'); pal.ok = v('--ok'); pal.surface = v('--surface'); pal.me = v('--water');
    pal.rgb = [1, 3, 5].map(i => parseInt(pal.accent.slice(i, i + 2), 16) / 255);
    const c = document.createElement('canvas'); c.width = c.height = 14;
    const g = c.getContext('2d'); g.fillStyle = pal.dot;
    [[3, 4, 1.3], [10, 9, 1.5], [9, 2, 0.9], [2, 11, 1]].forEach(d2 => { g.beginPath(); g.arc(d2[0], d2[1], d2[2], 0, 7); g.fill(); });
    forestPat = ctx.createPattern(c, 'repeat');
  }

  /* ---------- вид ---------- */
  const sx = x => W / 2 + (x - view.cx) * view.z, sy = y => H / 2 - (y - view.cy) * view.z;
  function world() { ctx.setTransform(dpr * view.z, 0, 0, -dpr * view.z, dpr * (W / 2 - view.cx * view.z), dpr * (H / 2 + view.cy * view.z)); }
  function screen() { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
  const camOf = v => GL.camera(v, W, H);
  /* что лежит под точкой экрана */
  const ground = (px, py, v, z) => { v = v || view; return is3() ? GL.unproject(camOf(v), px, py, 4, z) : [v.cx + (px - W / 2) / v.z, v.cy - (py - H / 2) / v.z]; };
  function clamp(v) {
    v = v || view; const b = is3() ? WIDE : BOUNDS, zmin = Math.min(W / (b[2] - b[0]), H / (b[3] - b[1])) * (is3() ? 0.84 : 0.8);
    v.z = cl(v.z, zmin, ZMAX); v.cx = cl(v.cx, b[0], b[2]); v.cy = cl(v.cy, b[1], b[3]);
    v.tilt = cl(v.tilt, 0, 66); v.rot = ((v.rot + 180) % 360 + 360) % 360 - 180; return v;
  }
  /* свободное от кнопок и карточки поле экрана */
  const free = () => ({ x0: 26, x1: W - 26, y0: 92, y1: H - (held() ? lift + 10 : 44) });
  /* вид, в котором прямоугольник b целиком помещается в свободное поле */
  function frameBox(b, pad, o, hill) {                /* hill — место на холме: рамка берётся на высоте его вершины */
    const v = Object.assign({}, view, o); v.cx = (b[0] + b[2]) / 2; v.cy = (b[1] + b[3]) / 2; v.z = Math.min(W / (b[2] - b[0]), H / (b[3] - b[1])) / pad;
    if (!is3()) return clamp(v);
    const f = free(), w = (f.x1 - f.x0) / pad * 1.12, hh = (f.y1 - f.y0) / pad * 1.12;
    for (let k = 0; k < 7; k++) {
      const up = hill ? scene.lift(hill, v.z) : 0, c = camOf(v), q = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(p => GL.project(c, p[0], p[1], up) || [W / 2, H * 2]), x0 = Math.min(...q.map(p => p[0])), x1 = Math.max(...q.map(p => p[0])), y0 = Math.min(...q.map(p => p[1])), y1 = Math.max(...q.map(p => p[1]));
      v.z *= Math.min(w / (x1 - x0), hh / (y1 - y0)); aim(v, ...ground((x0 + x1) / 2, (y0 + y1) / 2, v, up), W / 2, (f.y0 + f.y1) / 2, up);
    }
    return clamp(v);
  }
  /* сдвинуть вид так, чтобы точка (x, y) на высоте z оказалась на экране в (px, py) */
  function aim(v, x, y, px, py, z) { const g = ground(px, py, v, z); v.cx += x - g[0]; v.cy += y - g[1]; return v; }
  function fit(b, pad, o) { if (W) fly(frameBox(b, pad || 1.1, o)); }
  function zoomAt(px, py, f) { const a = ground(px, py); view.z *= f; clamp(); aim(view, a[0], a[1], px, py); clamp(); redraw(); }
  const home = () => { const r = routeBox(); return { b: r || CORE, pad: r ? 1.16 : 1.04 }; };
  function resize() {
    const r = cv.getBoundingClientRect(); if (!r.width || !r.height) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (r.width !== W || r.height !== H) { W = r.width; H = r.height; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    if (!fitted) {
      fitted = true; const q = home(), v = frameBox(q.b, q.pad); Object.assign(view, v);
      if (is3() && !calm.matches) { Object.assign(view, { rot: 0, tilt: 14, z: v.z * 0.8 }); fly(v, 1100); }   /* первый показ: карта приподнимается */
    }
    redraw();
  }

  /* ---------- движение ---------- */
  function redraw() { if (!raf && inited) raf = requestAnimationFrame(tick); }
  function tick(now) { raf = 0; if (anim && !anim(now)) anim = null; draw(); if (anim) redraw(); }
  const turn = (a, b) => ((b - a + 180) % 360 + 360) % 360 - 180;
  /* плавный перелёт с отдалением на длинных дистанциях (van Wijk, Nuij, 2003) */
  function fly(to, ms) {
    const a = Object.assign({}, view), b = clamp(Object.assign({}, view, to)); if (calm.matches || !W) { Object.assign(view, b); anim = null; return redraw(); }
    const w0 = W / a.z, w1 = W / b.z, dx = b.cx - a.cx, dy = b.cy - a.cy, d = Math.hypot(dx, dy), rho = 1.25; let S, at;
    if (d < w0 * 1e-3) { S = Math.abs(Math.log(w1 / w0)) / rho; at = s => [s, w0 * Math.pow(w1 / w0, s)]; }
    else {
      const r2 = rho * rho, b0 = (w1 * w1 - w0 * w0 + r2 * r2 * d * d) / (2 * w0 * r2 * d), b1 = (w1 * w1 - w0 * w0 - r2 * r2 * d * d) / (2 * w1 * r2 * d), r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
      S = (r1 - r0) / rho; at = s => { const q = s * S * rho, u = w0 / (r2 * d) * (Math.cosh(r0) * Math.tanh(q + r0) - Math.sinh(r0)); return [u, w0 * Math.cosh(r0) / Math.cosh(q + r0)]; };
    }
    const dr = turn(a.rot, b.rot), T1 = ms || cl(S * 420, 380, 1700); let t0 = 0;
    anim = now => {
      t0 = t0 || now; const t = cl((now - t0) / T1, 0, 1), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(2 - 2 * t, 3) / 2, p = at(e);
      if (t >= 1) { Object.assign(view, b); return false; } view.cx = a.cx + dx * p[0]; view.cy = a.cy + dy * p[0]; view.z = W / p[1]; view.rot = a.rot + dr * e; view.tilt = a.tilt + (b.tilt - a.tilt) * e; return true;
    };
    redraw();
  }

  /* ---------- план: отрисовка ---------- */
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
  function stroke(color, wpx, dash) { ctx.strokeStyle = color; ctx.lineWidth = px(wpx); ctx.setLineDash(dash ? dash.map(px) : []); ctx.stroke(); }

  function draw() {
    if (!W) return;
    if (!pal) palette();
    clamp();
    if (is3()) draw3(); else drawPlan();
    const z = view.z, step = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].find(s => s * z >= 46) || 20000;
    $('#scale-bar').style.width = Math.round(step * z) + 'px';
    $('#scale-t').textContent = step < 1000 ? step + ' м' : (step / 1000) + ' км';
    paintChip();
    $('#needle').style.transform = is3() ? 'rotateX(' + (view.tilt * 0.75).toFixed(1) + 'deg) rotateZ(' + (-view.rot).toFixed(1) + 'deg)' : '';
  }
  function drawPlan() {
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
  }
  const flatAt = (x, y) => [sx(x), sy(y), view.z];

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
    const now = bar.querySelector('[aria-pressed="true"]'); if (now) bar.scrollLeft = now.offsetLeft - (bar.clientWidth - now.offsetWidth) / 2;
    const info = $('#routeinfo'), legs = MAPD.routes[routeId];
    info.hidden = !legs;
    if (legs) {
      const R = AG.D.routes.find(r => r.id === routeId), km = legs.reduce((s, l) => s + (l.km || 0), 0), off = legs.some(l => l.off);
      const n = routeStops().length, w = n % 10 === 1 && n % 100 !== 11 ? 'остановка' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'остановки' : 'остановок';
      info.textContent = (R ? R.name : '') + ' · ' + AG.fmtDist(km * 1000) + (off ? ' плюс дорога за краем карты' : '') + ' · ' + n + ' ' + w;
    }
  }
  function setRoute(id, doFit) {
    routeId = id || ''; store.set('mapRoute', routeId); state.pt = state.det = null; if (!state.sel) select(null);
    const ri = AG.D.routes.findIndex(r => r.id === routeId); if (ri >= 0) store.set('route', ri);
    paintRouteBar(); if (state.sel) select(state.sel);
    if (doFit) { const b = routeBox(); if (b && W) { fitted = true; fit(b, 1.16); } else fitted = false; }
    redraw();
  }

  /* ---------- план: метки и подписи ---------- */
  const TIER_Z = { 1: 0, 2: 0.02, 3: 0.055, 4: 0.16 };
  let shown = [];                                   /* что можно нажать: { id | ids, box, hit(x, y) } */
  const clash = (list, a) => list.some(b => !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]));
  const spacing = v => { if ('letterSpacing' in ctx) ctx.letterSpacing = v; };
  const FONT = '"Golos Text", system-ui, sans-serif';
  function badge(x, y, r, txt, color, o) {                    /* o — метка детали: { ink, line, dash, px } вместо сплошного кружка */
    ctx.font = '600 ' + (o && o.px || 11.5) + 'px ' + FONT; spacing('0px'); const w = Math.max(2 * r, ctx.measureText(txt).width + 12);
    ctx.beginPath(); if (w <= 2 * r + 0.5) ctx.arc(x, y, r, 0, 7); else { ctx.moveTo(x - w / 2 + r, y - r); ctx.arcTo(x + w / 2, y - r, x + w / 2, y + r, r); ctx.arcTo(x + w / 2, y + r, x - w / 2, y + r, r); ctx.arcTo(x - w / 2, y + r, x - w / 2, y - r, r); ctx.arcTo(x - w / 2, y - r, x + w / 2, y - r, r); ctx.closePath(); }
    if (o && o.line) { ctx.lineWidth = 5; ctx.strokeStyle = pal.halo; ctx.stroke(); }
    ctx.fillStyle = color; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = o && o.line || pal.surface; if (o && o.dash) ctx.setLineDash([3.2, 2.6]); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = o && o.ink || pal.accentInk; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(txt, x, y + 0.5); ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    return [x - w / 2, y - r, x + w / 2, y + r];
  }
  function drawMarks() {
    const z = view.z, placed = [], stops = routeStops(), king = state.king;
    shown = []; const pins = layPins(flatAt, placed);
    const list = marks.map(m => {
      const t = m.t, si = stops.indexOf(t.id), sel = state.sel === t.id, hi = king && king.temples.includes(t.id);
      const on = sel || si >= 0 || hi || z >= (TIER_Z[t.tier || 3] || 0);
      return { m, t, si, sel, hi, on, pr: (sel ? 0 : si >= 0 ? 1 : hi ? 2 : 2 + (t.tier || 3)) };
    }).filter(o => o.on && o.m.x > vb[0] - 400 && o.m.x < vb[2] + 400 && o.m.y > vb[1] - 400 && o.m.y < vb[3] + 400).sort((a, b) => a.pr - b.pr);

    /* значки */
    list.forEach(o => {
      const x = sx(o.m.x), y = sy(o.m.y), t = o.t, big = (t.tier || 3) === 1;
      ctx.globalAlpha = king && !o.hi && !o.sel ? 0.3 : 1;
      if (o.si >= 0) { badge(x, y, 10.5, String(o.si + 1), AG.visited[t.id] ? pal.ok : pal.accent); o.rad = 12; }
      else {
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
      o.x = x; o.y = y; placed.push([x - o.rad, y - o.rad, x + o.rad, y + o.rad]);
      shown.push({ id: t.id, hit: (a, b) => { const d = Math.hypot(x - a, y - b); return d < 26 ? d / 26 : 9; } });
    });
    ctx.globalAlpha = 1;

    /* подписи: пробуем справа, слева, снизу, сверху; что не влезло — пропускаем */
    ctx.lineJoin = 'round';
    list.forEach(o => {
      const t = o.t, big = (t.tier || 3) === 1, txt = big ? label(t).toUpperCase() : label(t);
      ctx.font = big ? '15px Forum, Georgia, serif' : (o.si >= 0 || o.sel ? '600 ' : '500 ') + '12px ' + FONT; spacing(big ? '0.9px' : '0px');
      const w = ctx.measureText(txt).width, hgt = big ? 15 : 12, g = o.rad + 4;
      const tries = [[o.x + g, o.y + hgt * 0.36], [o.x - g - w, o.y + hgt * 0.36], [o.x - w / 2, o.y + g + hgt], [o.x - w / 2, o.y - g - 2]];
      for (const c of tries) {
        const box = [c[0] - 2, c[1] - hgt, c[0] + w + 2, c[1] + 3];
        if (clash(placed, box) && !o.sel) continue;
        placed.push(box);
        ctx.globalAlpha = king && !o.hi && !o.sel ? 0.35 : 1; halo(txt, c[0], c[1], pal.ink, pal.land);
        break;
      }
    });
    ctx.globalAlpha = 1; drawGeo(placed, g => [sx(g.x), sy(g.y)]); drawPins(pins, placed);
  }
  function halo(txt, x, y, color, back) { ctx.lineJoin = 'round'; ctx.textAlign = 'left'; ctx.lineWidth = 3.6; ctx.strokeStyle = back; ctx.strokeText(txt, x, y); ctx.fillStyle = color; ctx.fillText(txt, x, y); }
  function drawGeo(placed, at) {
    GEO.forEach(gl => {
      const p = at(gl); if (!p || p[0] < -80 || p[0] > W + 80 || p[1] < -20 || p[1] > H + 20 || view.z < (gl.minZ || 0)) return;
      const sel = gl.id && state.sel === gl.id; ctx.font = (gl.town ? '500 11px ' : sel ? '600 12.5px ' : 'italic 12.5px ') + FONT; spacing(gl.town ? '1.4px' : '0.3px');
      const txt = gl.town ? gl.t.toUpperCase() : gl.t, w = ctx.measureText(txt).width, box = [p[0] - w / 2 - 2, p[1] - 11, p[0] + w / 2 + 2, p[1] + 3];
      if (clash(placed, box) && !sel) return; placed.push(box);
      halo(txt, p[0] - w / 2, p[1], sel ? pal.accent : pal.muted, is3() ? pal.halo : pal.land); spacing('0px');
      if (gl.id) shown.push({ id: gl.id, hit: inBox(box, 10) });
    });
  }
  const inBox = (b, m) => (x, y) => (x > b[0] - m && x < b[2] + m && y > b[1] - m && y < b[3] + m ? 0.2 : 9);
  function drawMe() {
    const p = AG.pos(); if (!p || p.src !== 'gps' || !onMap(p)) return;
    const wx = X(p.lon), wy = Y(p.lat), c = is3() ? scene.cam : null, at = (a, b) => (c ? GL.project(c, a, b, 0) : [sx(a), sy(b), view.z]), o = at(wx, wy); if (!o) return;
    const R = Math.max(10 / o[2], p.acc || 0), path = (r, a0, a1, n) => { for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n, q = at(wx + r * Math.sin(a), wy + r * Math.cos(a)); if (q) ctx.lineTo(q[0], q[1]); } };
    ctx.beginPath(); path(R, 0, 6.2832, 40); ctx.closePath(); ctx.globalAlpha = 0.18; ctx.fillStyle = pal.me; ctx.fill(); ctx.globalAlpha = 1; ctx.lineWidth = 1; ctx.strokeStyle = pal.me; ctx.stroke();
    const hd = AG.cam.heading && AG.cam.heading();
    if (hd != null) { const a = hd * Math.PI / 180; ctx.beginPath(); ctx.moveTo(o[0], o[1]); path(30 / o[2], a - 0.45, a + 0.45, 8); ctx.closePath(); ctx.globalAlpha = 0.4; ctx.fillStyle = pal.me; ctx.fill(); ctx.globalAlpha = 1; }
    ctx.beginPath(); ctx.arc(o[0], o[1], 7, 0, 7); ctx.fillStyle = pal.me; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = '#fff'; ctx.stroke();
  }

  /* ---------- 3D: кадр и подписи ---------- */
  let sharp = 0, slow = 0, prev = 0, quality = 1, still = true;
  function draw3() {
    /* если телефон не успевает, в движении снижаем чёткость, в покое возвращаем */
    const now = performance.now(), gap = now - prev; prev = now; const full = Math.min(window.devicePixelRatio || 1, 2.5);
    if (gap < 400) { slow = slow * 0.85 + gap * 0.15; if (slow > 34 && quality > 0.45) { quality *= 0.8; slow = 20; if (quality < 0.6) scene.light(); } } else slow = Math.min(slow, 20);
    const q = still ? full : Math.max(1, full * quality);
    const busy = scene.draw(view, W, H, q, { dark: pal.dark, accent: pal.rgb, route: routeId, stops: routeStops(), sel: state.sel, king: state.king && state.king.temples });
    overlay(); clearTimeout(sharp);
    if (busy || anim) { still = false; redraw(); } else if (!still && q < full) sharp = setTimeout(() => { still = true; redraw(); }, 160);
  }
  function overlay() {
    screen(); ctx.clearRect(0, 0, W, H); shown = [];
    /* места, занятые кнопками, маршрутами и масштабом, подписям не достаются */
    const c = scene.cam, at = (x, y, z) => GL.project(c, x, y, z || 0), up = held() ? lift : 12, tall = $('#z-me').hidden ? 240 : 290, placed = [[0, 0, W, 48], [W - 56, H - up - tall, W, H - up], [0, H - up - 40, 250, H]], bodies = [], loose = [], king = state.king;
    [$('#routeinfo'), $('#ptchip'), $('#kingchip')].filter(e => !e.hidden).forEach(e => { const x = 12 + e.offsetLeft, y = 50 + e.offsetTop; placed.push([x - 6, y - 4, x + e.offsetWidth + 6, y + e.offsetHeight + 4]); });
    const pins = layPins((x, y, d, q) => at(x, y, d && q ? scene.level(d.id, x, y, q) : 0), placed);
    const list = scene.items.filter(i => i.on || i.stop >= 0).map(i => {
      const b = at(i.x, i.y, i.z), on = i.on && i.g > 0.4; if (!b || b[0] < -120 || b[0] > W + 120 || b[1] < -60 || b[1] > H + 160) return null;
      const o = { i, t: i.t, on, x: b[0], y: b[1], r: 0, low: b[1] + 5, top: b[1] - 6 };
      if (on && !i.m.flat) { const R = i.size * i.k * 0.5, f = at(i.x - c.f[0] * R * 0.86, i.y - c.f[1] * R * 0.86, i.z - (i.mound || 0) * i.g), t = at(i.x, i.y, i.z + i.m.h * i.k * i.vz); o.r = R * b[2]; o.low = f ? f[1] : b[1]; o.top = t ? t[1] : b[1]; }
      return o;
    }).filter(Boolean).sort((a, b) => a.i.pr - b.i.pr);
    list.forEach(o => {
      if (!o.on) return; const id = o.t.id, cy = (o.top + o.low) / 2, rx = Math.max(o.r * 0.95, 20), ry = Math.max((o.low - o.top) / 2, 18);
      if (o.i.m.flat) { const m = o.i.m, a = (m.rot || 0) * Math.PI / 180, e = m.half || [m.size * 0.08, m.size * 0.5]; shown.push({ id, hit: (x, y) => { const g = ground(x, y), dx = g[0] - o.i.x, dy = g[1] - o.i.y, u = Math.abs(dx * Math.cos(a) + dy * Math.sin(a)), v = Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)); return u < e[0] + 8 && v < e[1] + 8 ? 1.2 + m.size * 1e-3 : 9; } }); }
      else { bodies.push({ o, b: [o.x - o.r * 0.62, o.top + 2, o.x + o.r * 0.62, o.y + (o.low - o.y) * 0.4] }); shown.push({ id, hit: (x, y) => { const d = Math.hypot((x - o.x) / rx, (y - cy) / ry); return d < 1.12 ? 0.3 + d * 0.6 : 9; } }); }
    });
    /* подпись под моделью, номер остановки — слева от названия */
    const name = o => {
      const t = o.t, i = o.i, big = i.tier === 1, sel = i.sel, si = i.stop; if (!o.on) { if (si >= 0) loose.push({ ids: [si], x: o.x, y: o.y, r: 10 }); return; }
      const txt = big ? label(t).toUpperCase() : label(t); ctx.font = big ? '15.5px Forum, Georgia, serif' : (sel || si >= 0 ? '600 ' : '500 ') + '12px ' + FONT; spacing(big ? '0.8px' : '0px');
      const tw = ctx.measureText(txt).width, hgt = big ? 15 : 13, n = si < 0 ? 0 : sel ? ctx.measureText((si + 1) + ' · ').width : 23, w = tw + n + (sel ? 14 : 0), dim = king && !i.hi && !sel;
      const tries = [[o.x - w / 2, o.low + 4], [o.x - w / 2, o.top - hgt - 7], [o.x + o.r * 0.8 + 4, o.y - hgt / 2], [o.x - o.r * 0.8 - 4 - w, o.y - hgt / 2]]; let done = false;
      /* главным храмам можно лечь поверх соседней модели, если рядом с ней места нет */
      for (const p of big ? tries.concat(tries.map(q => q.concat(1))) : tries) {
        if (o.x > 0 && o.x < W && p[1] > o.y) p[0] = cl(p[0], 7, W - 7 - w); if (p[0] < 5 || p[0] + w > W - 5) continue;
        const box = [p[0] - 2, p[1] - 1, p[0] + w + 2, p[1] + hgt + 3]; if (!sel && (clash(placed, box) || (!p[2] && bodies.some(b => b.o !== o && clash([b.b], box))))) continue;
        placed.push(box); done = true; ctx.globalAlpha = dim ? 0.4 : 1; const base = p[1] + hgt - (big ? 2 : 3); let x = p[0];
        if (sel) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(p[0], p[1] - 3, w, hgt + 7, 6) : ctx.rect(p[0], p[1] - 3, w, hgt + 7); ctx.fillStyle = pal.accent; ctx.fill(); x += 7; }
        if (n) { const f = ctx.font, ls = big ? '0.8px' : '0px'; if (sel) { ctx.fillStyle = pal.accentInk; ctx.fillText((si + 1) + ' ·', x, base); } else badge(x + 9.5, p[1] + hgt / 2 + 0.5, 9.5, String(si + 1), AG.visited[t.id] ? pal.ok : pal.accent); ctx.font = f; spacing(ls); x += n; }
        if (sel) { ctx.fillStyle = pal.accentInk; ctx.textAlign = 'left'; ctx.fillText(txt, x, base); } else halo(txt, x, base, AG.visited[t.id] && !n ? pal.ok : pal.ink, pal.halo);
        ctx.globalAlpha = 1; shown.push({ id: t.id, hit: inBox(box, 5) }); break;
      }
      if (!done && si >= 0) loose.push({ ids: [si], x: o.x, y: o.low + 4, r: 10 });
    };
    const mine = o => o.i.sel || o.i.stop >= 0; list.filter(mine).forEach(name); spacing('0px');
    /* номера, которым не хватило места, слипаются в «4–7»; нажатие приближает к ним */
    for (let k = 0; k < loose.length; k++) for (let j = k + 1; j < loose.length; j++) { const a = loose[k], b = loose[j]; if (Math.abs(a.x - b.x) < 24 + 5 * (a.ids.length + b.ids.length) && Math.abs(a.y - b.y) < 21) { const n = a.ids.length, m = b.ids.length; a.x = (a.x * n + b.x * m) / (n + m); a.y = (a.y * n + b.y * m) / (n + m); a.ids = a.ids.concat(b.ids); loose.splice(j, 1); k = -1; break; } }
    const stops = routeStops();
    loose.forEach(l => {
      const s = l.ids.sort((a, b) => a - b).map(v => v + 1), run = s.length > 1 && s[s.length - 1] - s[0] === s.length - 1, txt = s.length === 1 ? String(s[0]) : run ? s[0] + '–' + s[s.length - 1] : s.length < 4 ? s.join(', ') : s[0] + '…' + s[s.length - 1];
      const wide = 6 + 4 * txt.length, far = wide + 12, spot = [[0, 0], [0, -15], [0, 13], [far, 0], [-far, 0], [0, -27], [0, 25], [far, -14], [-far, -14], [far, 14], [-far, 14], [0, -40], [0, 38]].find(d => !clash(placed, [l.x + d[0] - wide, l.y + d[1] - 10, l.x + d[0] + wide, l.y + d[1] + 10])) || [0, 0];
      const box = badge(l.x + spot[0], l.y + spot[1], 10, txt, s.every(v => AG.visited[stops[v - 1]]) ? pal.ok : pal.accent); placed.push(box); shown.push(s.length === 1 ? { id: stops[s[0] - 1], hit: inBox(box, 8) } : { ids: s.map(v => stops[v - 1]), hit: inBox(box, 8) });
    });
    list.filter(o => !mine(o)).forEach(name); spacing('0px'); drawGeo(placed, g => at(g.x, g.y));
    drawPins(pins, placed); drawMe();
  }

  /* ---------- детали храма: пункты «Что смотреть» ----------
     Видны, когда место занимает почти весь экран, а если ты рядом по геопозиции или отметке — и при меньшем увеличении.
     Номера те же, что в карточке. Барельефы — линии по ходу обхода, пунктирный кружок — место примерное. */
  const DET = new Map(), med = a => a.slice().sort((x, y) => x - y)[a.length >> 1];
  function middle(g) {                               /* середина ломаной по длине */
    let L = 0; for (let i = 2; i < g.length; i += 2) L += Math.hypot(g[i] - g[i - 2], g[i + 1] - g[i - 1]); let t = L / 2;
    for (let i = 2; i < g.length; i += 2) { const l = Math.hypot(g[i] - g[i - 2], g[i + 1] - g[i - 1]); if (t <= l && l) return { m: [g[i - 2] + (g[i] - g[i - 2]) * t / l, g[i - 1] + (g[i + 1] - g[i - 1]) * t / l], L }; t -= l; }
    return { m: [g[0], g[1]], L: 0 };
  }
  /* детали места: середины частей, область вокруг них и поперечник, по которому решаем, что место заняло экран */
  function det(id) {
    if (DET.has(id)) return DET.get(id); const t = byId[id], m = AG.models && AG.models.M[id], list = [], b = [1e9, 1e9, -1e9, -1e9];
    (t.pts || []).forEach((p, n) => {
      if (!p.s) return;
      const parts = p.s.map(q => { for (let i = 0; i < q.g.length; i += 2) { b[0] = Math.min(b[0], q.g[i]); b[2] = Math.max(b[2], q.g[i]); b[1] = Math.min(b[1], q.g[i + 1]); b[3] = Math.max(b[3], q.g[i + 1]); } return Object.assign({ q, h: [0, 0] }, middle(q.g)); });
      list.push({ n, p, parts });
    });
    const at = m && m.at ? m.at : [X(t.lon), Y(t.lat)], body = m && !m.flat && !t.geo ? m.size : 0; let mid = at, size = Math.max(40, body), all = 0;
    if (list.length) {
      const c = [0, 1].map(k => med(list.map(o => o.parts[0].m[k]))), far = list.map(o => Math.hypot(o.parts[0].m[0] - c[0], o.parts[0].m[1] - c[1])).sort((x, y) => x - y), span = Math.max(b[2] - b[0], b[3] - b[1]), most = 2 * far[Math.floor((list.length - 1) * 0.65)], core = t.geo ? span : Math.min(250, most); if (most > 600) all = span;
      if (core > size) { size = core; mid = t.geo ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : c; }
    }
    const r = body / 2, pad = Math.max(14, size * 0.18), box = [Math.min(b[0], at[0] - r) - pad, Math.min(b[1], at[1] - r) - pad, Math.max(b[2], at[0] + r) + pad, Math.max(b[3], at[1] + r) + pad], d = { id, t, list, size, mid, box, all, roofs: false };   /* all — размах места, разбросанного на километры: по просьбе показываем его целиком */
    DET.set(id, d); return d;
  }
  /* высоты крыш под метками; модель для этого собирается один раз, поэтому только перед первым показом */
  function roofs(d) {
    if (d.roofs || !is3()) return; d.roofs = true; const P = [], own = [];
    d.list.forEach(o => o.parts.forEach(q => { const g = q.q.g, n = P.length; if (g.length === 2) P.push(q.m); else for (let i = 2; i < g.length; i += 2) { const k = Math.max(1, Math.ceil(Math.hypot(g[i] - g[i - 2], g[i + 1] - g[i - 1]) / 6)); for (let j = i > 2 ? 1 : 0; j <= k; j++) P.push([g[i - 2] + (g[i] - g[i - 2]) * j / k, g[i - 1] + (g[i + 1] - g[i - 1]) * j / k]); } own.push([q, n, P.length]); }));
    const Z = scene.heights(d.id, P); own.forEach(w => { const z = Z.slice(w[1], w[2]); w[0].h = [med(z.map(v => v[0])), med(z.map(v => v[1]))]; w[0].way = P.slice(w[1], w[2]); });
  }
  const side = () => Math.min(W, H);
  /* места, у которых я стою: внутри или не дальше 60 м от детали */
  let atPos = null, atIds = new Set();
  function hereIds() {
    const p = AG.pos(); if (p === atPos) return atIds; atPos = p; const c = p && AG.currentTemple();
    return (atIds = new Set(!p || AG.farFromPark() ? [] : (p.src === 'gps' ? AG.nearPts(p, 60).map(q => q.id) : []).concat(c ? [c.id] : [])));
  }
  const need = (d, near) => side() * 0.6 / d.size * (near ? 0.36 : d.t.geo ? 0.45 : 1), wideZ = d => side() * 0.27 / d.all;
  /* чьи детали показывать: самое тесное место, которое заняло экран; у города и водоёмов — только если их попросили */
  function live() {
    const f = free(), y = (f.y0 + f.y1) / 2, low = ground(W / 2, y), near = hereIds(), want = state.pt ? state.pt.id : state.det; let best = null;
    T.forEach(t => {
      const d = det(t.id), mine = want === t.id, up = is3() ? scene.lift(t.id, view.z) : 0, c = up ? ground(W / 2, y, null, up) : low; if (!d.list.length || (t.geo && !mine) || c[0] < d.box[0] || c[0] > d.box[2] || c[1] < d.box[1] || c[1] > d.box[3]) return;
      const z = mine && d.all ? wideZ(d) : need(d, near.has(t.id)), a = smooth(z * 0.92, z * 1.06, view.z); if (a <= 0) return;
      const rank = (mine ? -1e6 : 0) + d.size; if (!best || rank < best.rank) best = { d, a, rank };
    });
    return best;
  }
  const smooth = (a, b, v) => { const t = cl((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const nums = s => (s.length === 1 ? String(s[0]) : s[s.length - 1] - s[0] === s.length - 1 && s.length > 2 ? s[0] + '–' + s[s.length - 1] : s.length < 4 ? s.join('·') : s[0] + '…' + s[s.length - 1]);
  const wide = txt => Math.max(10.5, 5.5 + 3.5 * txt.length);
  /* раскладка: at(x, y, d, высоты) → точка экрана. Места меток сразу занимаем, чтобы на них не легли названия храмов */
  function layPins(at, placed) {
    const L = live(), sel = state.pt, out = { a: L ? L.a : 0, d: L && L.d, pins: [], dots: [], ways: [], sel: null }; if (!L && !sel) return out;
    const put = (d, o, q) => { const s = at(q.m[0], q.m[1], d, q.h); return s && s[0] > -60 && s[0] < W + 60 && s[1] > -40 && s[1] < H + 40 ? s : null; };
    const way = (d, q, on) => { if (!q.L) return; const w = q.way || [...Array(q.q.g.length / 2)].map((_, i) => [q.q.g[2 * i], q.q.g[2 * i + 1]]), p = w.map(v => at(v[0], v[1], d, q.h)); if (p.every(Boolean)) out.ways.push({ p, on, a: q.q.a }); };
    if (sel) {
      const d = det(sel.id), o = d.list.find(v => v.n === sel.n); roofs(d);
      if (o) { out.sel = { d, o, at: o.parts.map(q => put(d, o, q)) }; o.parts.forEach(q => way(d, q, true)); out.sel.at.forEach((s, i) => { if (!s) return; const r = i ? 9 : 14, l = reach(o.parts[i].q, s); placed.push([s[0] - r, s[1] - r, s[0] + r, s[1] + r]); if (l) placed.push([Math.min(l[0][0], l[1][0]) - 4, Math.min(l[0][1], l[1][1]) - 4, Math.max(l[0][0], l[1][0]) + 4, Math.max(l[0][1], l[1][1]) + 4]); }); }
    }
    if (!L) return out;
    roofs(L.d); const small = [];
    L.d.list.forEach(o => {
      if (sel && sel.id === L.d.id && sel.n === o.n) return;
      o.parts.forEach((q, i) => { way(L.d, q, false); const s = put(L.d, o, q); if (!s) return; if (i) small.push({ n: o.n, x: s[0], y: s[1], a: q.q.a }); else out.pins.push({ ns: [o.n], x: s[0], y: s[1], a: q.q.a, o }); });
    });
    /* метки, которым тесно, слипаются в «8–11»; нажатие приближает к ним */
    const P = out.pins; const w = p => wide(nums(p.ns.map(n => n + 1)));
    for (let k = 0; k < P.length; k++) for (let j = k + 1; j < P.length; j++) {
      const a = P[k], b = P[j]; if (Math.abs(a.x - b.x) > w(a) + w(b) - 1 || Math.abs(a.y - b.y) > 20) continue;
      const n = a.ns.length, m = b.ns.length; P[k] = { ns: a.ns.concat(b.ns).sort((x, y) => x - y), x: (a.x * n + b.x * m) / (n + m), y: (a.y * n + b.y * m) / (n + m), a: a.a && b.a }; P.splice(j, 1); k = -1; break;
    }
    P.forEach(p => { p.txt = nums(p.ns.map(n => n + 1)); p.w = wide(p.txt); placed.push([p.x - p.w - 1, p.y - 11.5, p.x + p.w + 1, p.y + 11.5]); });
    /* остальные части того же пункта — мельче, если рядом свободно */
    small.forEach(p => { const b = [p.x - 8, p.y - 8, p.x + 8, p.y + 8]; if (clash(placed, b)) return; placed.push(b); out.dots.push(p); });
    return out;
  }
  const wraps = new Map();
  function wrap(txt) {                               /* название в одну-две строки */
    let r = wraps.get(txt); if (r) return r; const L = ['']; txt.split(' ').forEach(v => { const k = L.length - 1, s = L[k] ? L[k] + ' ' + v : v; if (L[k] && ctx.measureText(s).width > 124) L.push(v); else L[k] = s; });
    if (L.length > 2) { L.length = 2; L[1] += '…'; } r = { L, w: Math.max(...L.map(s => ctx.measureText(s).width)) }; wraps.set(txt, r); return r;
  }
  function drawWay(w) {
    const p = w.p; ctx.lineJoin = ctx.lineCap = 'round'; const go = () => { ctx.beginPath(); p.forEach((s, i) => (i ? ctx.lineTo(s[0], s[1]) : ctx.moveTo(s[0], s[1]))); };
    go(); ctx.lineWidth = w.on ? 9 : 7; ctx.strokeStyle = pal.halo; ctx.stroke(); go(); ctx.lineWidth = w.on ? 6 : 4; ctx.strokeStyle = pal.accent; if (w.a) ctx.setLineDash([7, 7]); ctx.stroke(); ctx.setLineDash([]);
    /* стрелки: в какую сторону идти вдоль рельефа */
    let run = 0, next = 16; ctx.lineWidth = 1.6; ctx.strokeStyle = pal.surface;
    for (let i = 1; i < p.length; i++) {
      const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1], l = Math.hypot(dx, dy); if (l < 0.5) continue; const u = dx / l, v = dy / l, q = w.on ? 3 : 2.2;
      while (next <= run + l) { const t = next - run, x = p[i - 1][0] + u * t, y = p[i - 1][1] + v * t; ctx.beginPath(); ctx.moveTo(x - u * q - v * q, y - v * q + u * q); ctx.lineTo(x + u * q * 0.5, y + v * q * 0.5); ctx.lineTo(x - u * q + v * q, y - v * q - u * q); ctx.stroke(); next += 26; } run += l;
    }
  }
  /* название рядом с меткой: справа, слева, снизу или сверху, если там свободно */
  function title(txt, x, y, r, placed) {
    ctx.font = '500 11.5px ' + FONT; spacing('0px'); const k = wrap(txt), hh = k.L.length * 13, g = r + 5;
    for (const p of [[x + g, y - hh / 2], [x - g - k.w, y - hh / 2], [x - k.w / 2, y + g - 1], [x - k.w / 2, y - g - hh + 1]]) {
      const b = [p[0] - 3, p[1] - 1, p[0] + k.w + 3, p[1] + hh + 1]; if (b[0] < 4 || b[2] > W - 4 || clash(placed, b)) continue;
      placed.push(b); k.L.forEach((s, i) => halo(s, p[0], p[1] + 10 + i * 13, pal.ink, pal.halo)); return b;
    }
    return null;
  }
  /* плашка с названием выбранной детали: там, где закроет меньше соседних меток; рисуется последней */
  function plate(txt, x, y, r, placed) {
    ctx.font = '600 12.5px ' + FONT; spacing('0px'); let w = ctx.measureText(txt).width, g = r + 6;
    if (w > W - 90) { const c = txt.lastIndexOf(' ', Math.floor(txt.length * (W - 100) / w)); txt = txt.slice(0, c > 0 ? c : 24) + '…'; w = ctx.measureText(txt).width; }
    const mid = cl(x - w / 2, 12, Math.max(12, W - 12 - w)), low = H - (held() ? lift : 12);
    const best = [[mid, y + g + 3], [mid, y - g - 17], [x + g + 5, y - 6.5], [x - g - 5 - w, y - 6.5]].map((p, i) => { const b = [p[0] - 7, p[1] - 4, p[0] + w + 7, p[1] + 17]; return { p, b, c: placed.reduce((n, a) => n + (clash([a], b) ? 1 : 0), i * 0.1) + (b[0] < 4 || b[2] > W - 4 || b[1] < 52 || b[3] > low ? 50 : 0) }; }).sort((a, b) => a.c - b.c)[0];
    placed.push(best.b); const b = best.b;
    return () => { ctx.font = '600 12.5px ' + FONT; spacing('0px'); ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(b[0], b[1], b[2] - b[0], b[3] - b[1], 6); else ctx.rect(b[0], b[1], b[2] - b[0], b[3] - b[1]); ctx.fillStyle = pal.accent; ctx.fill(); ctx.fillStyle = pal.accentInk; ctx.textAlign = 'left'; ctx.fillText(txt, best.p[0], best.p[1] + 10.5); };
  }
  function drawPins(P, placed) {
    if (!P.d && !P.sel) return; const id = P.d && P.d.id, near = hereIds().has(id) && AG.pos().src === 'gps' ? new Map(AG.nearPts(AG.pos(), 5000, id).map((q, i) => [q.n, i])) : null;
    const S = P.sel, first = S && S.at[0], tag = first ? plate(S.o.p.t, first[0], first[1], 13, placed) : null;
    ctx.globalAlpha = P.a; P.ways.filter(w => !w.on).forEach(drawWay);
    P.dots.forEach(p => { const b = badge(p.x, p.y, 7, String(p.n + 1), pal.surface, { ink: pal.accent, line: pal.accent, dash: p.a, px: 9 }); shown.push({ pt: [id, p.n], hit: inBox(b, 6) }); });
    P.pins.forEach(p => { const b = badge(p.x, p.y, 10.5, p.txt, pal.surface, { ink: pal.accent, line: pal.accent, dash: p.a }), hit = (x, y) => { const d = Math.hypot(Math.max(0, Math.abs(x - p.x) - p.w + 10.5), y - p.y); return d < 24 ? d / 100 : 9; }; shown.push(p.ns.length > 1 ? { pts: [id, p.ns], hit, xy: [p.x, p.y] } : { pt: [id, p.ns[0]], hit, xy: [p.x, p.y] }); });
    /* названия — одиночным меткам, начиная с ближних */
    P.pins.filter(p => p.o && !p.o.p.o).sort((a, b) => (near ? near.get(a.ns[0]) - near.get(b.ns[0]) : a.ns[0] - b.ns[0])).forEach(p => { const b = title(p.o.p.t, p.x, p.y, 10.5, placed); if (b) shown.push({ pt: [id, p.ns[0]], hit: inBox(b, 2) }); });
    ctx.globalAlpha = 1; if (!S) return;
    P.ways.filter(w => w.on).forEach(drawWay);
    S.at.forEach((s, i) => { if (s) look(S.o.parts[i].q, s); });
    S.at.forEach((s, i) => { if (s && i) shown.push({ pt: [S.d.id, S.o.n], hit: inBox(badge(s[0], s[1], 8.5, String(S.o.n + 1), pal.accent, { px: 10 }), 6) }); });
    if (!first) return; const b = badge(first[0], first[1], 13, String(S.o.n + 1), pal.accent, { px: 13 }); shown.push({ pt: [S.d.id, S.o.n], hit: inBox(b, 8) }); tag();
  }
  /* куда смотреть: от точки обзора — луч, к стене — стрелка с той стороны, где стоит зритель */
  function ray(q) { const az = q.v != null ? q.v : q.f; if (az == null) return null; const a = (az - (is3() ? view.rot : 0)) * Math.PI / 180, fy = is3() ? Math.cos(view.tilt * Math.PI / 180) : 1; return (s, r, b) => [s[0] + Math.sin(a + (b || 0)) * r, s[1] - Math.cos(a + (b || 0)) * r * fy]; }
  const reach = (q, s) => { const on = ray(q); return on && (q.v != null ? [s, on(s, 58)] : [on(s, 46), on(s, 20)]); };
  function look(q, s) {
    const on = ray(q); if (!on) return;
    if (q.v != null) { ctx.beginPath(); ctx.moveTo(s[0], s[1]); for (let i = -6; i <= 6; i++) { const p = on(s, 58, i / 6 * 0.42); ctx.lineTo(p[0], p[1]); } ctx.closePath(); ctx.fillStyle = pal.accent; ctx.globalAlpha = 0.3; ctx.fill(); ctx.globalAlpha = 1; return; }
    const [A, B] = reach(q, s), l = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, u = (B[0] - A[0]) / l, v = (B[1] - A[1]) / l; ctx.lineCap = ctx.lineJoin = 'round';
    [[6, pal.halo], [3, pal.accent]].forEach(k => { ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.moveTo(B[0] - u * 7 - v * 6, B[1] - v * 7 + u * 6); ctx.lineTo(B[0], B[1]); ctx.lineTo(B[0] - u * 7 + v * 6, B[1] - v * 7 - u * 6); ctx.lineWidth = k[0]; ctx.strokeStyle = k[1]; ctx.stroke(); });
  }
  /* строка над картой: чьи метки видны, а рядом с деталью — какая ближе всех */
  let chipKey = '', chipGo = null;
  function paintChip() {
    const e = $('#ptchip'), p = AG.pos(), n = p && p.src === 'gps' && !AG.farFromPark() ? AG.nearPts(p, Math.max(35, Math.min(60, p.acc || 0)))[0] : null, L = n ? null : live(), on = n && !(state.pt && state.pt.id === n.id && state.pt.n === n.n) ? n : null;
    const key = on ? 'n' + n.id + n.n + AG.fmtNear(n.d, p.acc) : L && !state.pt ? 'd' + L.d.id : ''; if (key === chipKey) return; chipKey = key; e.hidden = !key; e.textContent = ''; if (!key) return;
    if (on) { e.append('Рядом: ', h('b', { text: n.pt.t }), ' · ' + AG.fmtNear(n.d, p.acc).replace('рядом', 'в двух шагах')); chipGo = () => showPt(n.id, n.n); }
    else { e.append(h('b', { text: label(L.d.t) }), ' · что смотреть: ' + L.d.list.length); chipGo = () => AG.openTemple(L.d.id, 0); }
  }

  /* ---------- выбор и подсветка ---------- */
  const spotOf = id => { const m = AG.models && AG.models.M[id], t = byId[id]; return m && m.at ? { x: m.at[0], y: m.at[1], size: Math.max(m.size, m.h * 1.6), flat: m.flat } : { x: X(t.lon), y: Y(t.lat), size: Math.max(t.r || 100, 100) * 2.2, flat: true }; };
  /* вид на одно место: модель в середине свободного поля */
  function viewOf(id) {
    const s = spotOf(id), t = byId[id], v = Object.assign({}, view), f = free();
    v.z = cl(W * (s.flat ? 0.8 : 0.46) / s.size, 0.05, 2.4); if (is3() && v.tilt < 20) v.tilt = TILT; if (!is3()) { v.z = Math.max(view.z, Math.min(1.2, W / (Math.max(t.r, 120) * 5))); v.cx = X(t.lon); v.cy = Y(t.lat); return v; }
    v.cx = s.x; v.cy = s.y; return aim(v, s.x, s.y, W / 2, (f.y0 + f.y1) / 2 + 14, scene.lift(id, v.z));
  }
  /* открыть нижнюю карточку: fill наполняет её, высота поднимает кнопки карты */
  function raise(card) { if (card.offsetHeight) { lift = card.offsetHeight + 13; $('#v-map').style.setProperty('--lift', lift + 'px'); } }
  function select(id, move) {
    state.sel = id || null; state.pt = null; if (id && id !== state.det) state.det = null;
    const card = $('#mapcard'); card.textContent = ''; card.className = 'mapcard';
    $('#v-map').classList.toggle('lifted', !!id);
    card.hidden = !id;
    if (id) {
      const t = byId[id], p = AG.pos(), stops = routeStops(), si = stops.indexOf(id);
      const near = p && !AG.farFromPark() ? (AG.currentTemple() === t ? 'ты здесь' : AG.fmtDist(AG.dist(p, t)) + (p.src === 'manual' ? ' от отметки' : ' от тебя')) : null;
      const step = d => h('button', { class: 'ic', type: 'button', 'aria-label': d < 0 ? 'Предыдущая остановка' : 'Следующая остановка', disabled: !stops[si + d], onclick: e => { e.stopPropagation(); go(si + d); } }, h('span', { text: d < 0 ? '‹' : '›' }));
      const go = k => { if (stops[k]) { select(stops[k]); fly(viewOf(stops[k])); } };
      card.append(
        h('h3', { text: label(t) }),
        h('div', { class: 'nav' }, si >= 0 && stops.length > 1 ? [step(-1), h('span', { text: (si + 1) + ' из ' + stops.length }), step(1)] : null,
          h('button', { class: 'ic', type: 'button', 'aria-label': 'Закрыть', onclick: e => { e.stopPropagation(); select(null); } }, h('span', { text: '×' }))),
        h('div', { class: 'meta', text: AG.brief(t) }),
        h('div', { class: 'fx' }, [['≈ ' + AG.fmtDur(t.dur)], [AG.hoursText(t)], near ? [near] : null].filter(Boolean).map(x => h('span', { text: x[0] }))),
        h('div', { class: 'go' }, det(id).list.length ? h('button', { class: 'btn', type: 'button', onclick: e => { e.stopPropagation(); showDetails(id); } }, 'Что смотреть · ' + det(id).list.length) : null,
          h('button', { class: 'btn primary', type: 'button', onclick: e => { e.stopPropagation(); AG.openTemple(id); } }, 'Описание')));
      raise(card); card._open = () => AG.openTemple(id); card._step = d => go(si + d);
      if (move !== false && is3() && W) reveal(id);
    }
    redraw();
  }
  /* ---------- карточка детали ---------- */
  function pick(id, n, how) {                        /* how: 'stay' — карту не двигать, 'fly' — приблизить к детали */
    const t = byId[id], d = det(id), k = d.list.findIndex(o => o.n === n), o = d.list[k]; if (!o) return;
    if (o.p.o) return showOn(o.p.o);
    const all = d.list.filter(q => !q.p.o), i = all.indexOf(o), go = j => { if (all[j]) pick(id, all[j].n); };
    state.sel = null; state.pt = { id, n }; state.det = id;
    const step = q => h('button', { class: 'ic', type: 'button', 'aria-label': q < 0 ? 'Предыдущая деталь' : 'Следующая деталь', disabled: !all[i + q], onclick: e => { e.stopPropagation(); go(i + q); } }, h('span', { text: q < 0 ? '‹' : '›' }));
    const card = $('#mapcard'); card.textContent = ''; card.className = 'mapcard one'; card.hidden = false; $('#v-map').classList.add('lifted');
    card.append(
      h('h3', null, h('i', { text: n + 1 }), h('span', { text: o.p.t })),
      h('div', { class: 'nav' }, step(-1), h('span', { text: (n + 1) + ' из ' + t.pts.length }), step(1), h('button', { class: 'ic', type: 'button', 'aria-label': 'Закрыть', onclick: e => { e.stopPropagation(); select(null); } }, h('span', { text: '×' }))),
      h('div', { class: 'meta', text: label(t) + (o.p.w ? ' · ' + o.p.w : '') }), h('p', { text: o.p.d }), h('div', { class: 'fx', id: 'pt-fx' }),
      h('button', { class: 'btn', type: 'button', onclick: e => { e.stopPropagation(); AG.openTemple(id, n); } }, 'Описание'));
    paintFx(); raise(card); card._open = () => AG.openTemple(id, n); card._step = q => go(i + q);
    if (W && how === 'fly') fly(ptView(id, o)); else if (W && how !== 'stay') { const s = ptAt(d, o, view), f = free(); if (!s || view.z < need(d, true)) fly(ptView(id, o)); else { const x = cl(s[0], f.x0 + 26, f.x1 - 50), y = cl(s[1], f.y0 + 22, f.y1 - 30); if (Math.abs(x - s[0]) > W || Math.abs(y - s[1]) > H) fly(ptView(id, o)); else if (Math.hypot(x - s[0], y - s[1]) > 4) fly(aim(Object.assign({}, view), o.parts[0].m[0], o.parts[0].m[1], x, y, zOf(d, o)), 420); } }
    redraw();
  }
  const zOf = (d, o, z) => { roofs(d); return is3() ? scene.level(d.id, o.parts[0].m[0], o.parts[0].m[1], o.parts[0].h, z) : 0; };
  const ptAt = (d, o, v) => { const m = o.parts[0].m; return is3() ? GL.project(camOf(v), m[0], m[1], zOf(d, o)) : [W / 2 + (m[0] - v.cx) * v.z, H / 2 - (m[1] - v.cy) * v.z]; };
  /* вид на деталь: соседние метки не слипаются, барельеф виден целиком */
  function ptView(id, o) {
    const d = det(id), q = o.parts[0], v = Object.assign({}, view), f = free(), lo = need(d, false) * 1.12; if (is3()) v.tilt = Math.min(v.tilt < 20 ? TILT : v.tilt, 44);
    const gap = d.list.filter(k => k !== o).map(k => Math.hypot(k.parts[0].m[0] - q.m[0], k.parts[0].m[1] - q.m[1])).sort((a, b) => a - b)[1] || 1e3, z = Math.max(lo, W / 95); v.z = cl(36 / Math.max(gap, 0.5), z, Math.min(z * 1.8, ZMAX * 0.85)); if (q.L) v.z = Math.max(Math.min(v.z, W * 0.72 / q.L), Math.min(lo, 1)); v.cx = q.m[0]; v.cy = q.m[1]; return aim(v, q.m[0], q.m[1], W / 2, (f.y0 + f.y1) / 2, zOf(d, o, v.z));
  }
  /* всё место целиком, с метками */
  function detView(id) {
    const d = det(id), v = Object.assign({}, view), f = free(); if (is3()) v.tilt = Math.min(v.tilt < 20 ? TILT : v.tilt, 44); if (d.t.geo || d.all) return frameBox(d.box, 1.15, { tilt: v.tilt }, id);
    v.z = cl(side() * 0.86 / d.size, 0.05, ZMAX * 0.7); v.cx = d.mid[0]; v.cy = d.mid[1]; return aim(v, d.mid[0], d.mid[1], W / 2, (f.y0 + f.y1) / 2, is3() ? scene.lift(id, v.z) : 0);
  }
  /* под описанием: сколько до детали и куда повернуться; обновляется вместе с геопозицией */
  function paintFx() {
    const e = $('#pt-fx'); if (!e || !state.pt) return; const p = AG.pos(), pt = byId[state.pt.id].pts[state.pt.n], f = p && p.src === 'gps' ? AG.ptFrom(pt, p) : null, q = f ? f.q : pt.s[0], to = AG.lookAt(q), out = []; e.textContent = '';
    if (f && f.d < 3000) out.push(AG.fmtNear(f.d, p.acc) + (f.d > 12 ? ' на ' + AG.windName(f.brg) : '')); if (to != null) out.push((q.v != null ? 'отсюда смотри на ' : 'смотри на ') + AG.windName(to)); if (q.a) out.push('место примерное');
    e.append(...out.map(x => h('span', { text: x })));
  }
  function goMap(id) { const t = byId[id]; if (!inside(t, BOUNDS) && scene) setLayer('3d', true); fitted = true; AG.go('map'); }
  function showPt(id, n) { const p = byId[id].pts[n]; if (p.o) return showOn(p.o); goMap(id); pick(id, n, 'fly'); }
  function showDetails(id) { goMap(id); select(null); state.det = id; fly(detView(id)); }
  /* касание слипшихся меток: приблизить, а если они в одной точке — открыть первую или следующую за открытой */
  function openPts(id, ns) {
    const d = det(id), P = ns.map(n => d.list.find(o => o.n === n).parts[0].m), x = P.map(p => p[0]), y = P.map(p => p[1]), b = [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)], w = Math.max(b[2] - b[0], b[3] - b[1]);
    if (w * ZMAX < 40 || view.z > ZMAX * 0.95) return pick(id, state.pt && state.pt.id === id && ns.includes(state.pt.n + 1) ? state.pt.n + 1 : ns[0]);
    const v = Object.assign({}, view), f = free(), o = d.list.find(q => q.n === ns[0]); v.z = cl(side() * 0.6 / w, view.z * 1.5, Math.min(ZMAX, view.z * 4)); state.det = id; fly(aim(v, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2, W / 2, (f.y0 + f.y1) / 2, zOf(d, o, v.z)));
  }
  /* выбранное место не должно прятаться под карточкой или за краем */
  function reveal(id) {
    const s = spotOf(id), c = camOf(view), up = scene.lift(id, view.z), p = GL.project(c, s.x, s.y, up), f = free(); if (!p) return fly(viewOf(id));
    const x = cl(p[0], f.x0 + 30, f.x1 - 60), y = cl(p[1], f.y0 + 30, f.y1 - 40); if (Math.abs(x - p[0]) > W || Math.abs(y - p[1]) > H) return fly(viewOf(id));
    if (Math.hypot(x - p[0], y - p[1]) > 4) fly(aim(Object.assign({}, view), s.x, s.y, x, y, up), 420);
  }
  function setKing(k) {
    state.king = k && k.temples.length ? k : null;
    const chip = $('#kingchip'); chip.hidden = !state.king;
    select(null);
    if (state.king) {
      chip.textContent = state.king.name + ' · ' + state.king.temples.length + ' ✕';
      fitted = true; AG.go('map');
      const ts = state.king.temples.map(id => byId[id]).filter(t => is3() || onMap(t));
      if (ts.length) fit([Math.min(...ts.map(t => X(t.lon))) - 500, Math.min(...ts.map(t => Y(t.lat))) - 500, Math.max(...ts.map(t => X(t.lon))) + 500, Math.max(...ts.map(t => Y(t.lat))) + 500], 1.25);
    }
  }
  function showOn(id) {
    goMap(id); select(id, false); fly(viewOf(id));
  }
  function center(p, span) { fitted = true; const v = Object.assign({}, view, { cx: X(p.lon), cy: Y(p.lat) }); if (span && W) v.z = W / span; fly(v); }
  const inside = (p, b) => { const x = X(p.lon), y = Y(p.lat); return x > b[0] && x < b[2] && y > b[1] && y < b[3]; };
  function onMap(p) { return inside(p, scene ? WIDE : BOUNDS); }

  /* ---------- слой, компас, подсказка ---------- */
  function setLayer(l, quiet) {
    if (l === layer || (l === '3d' && !scene)) return; const flat = l === 'plan';
    const swap = () => { layer = l; store.set('layer', l); paintLayer(); };
    if (flat && !quiet && !calm.matches) { fly({ rot: 0, tilt: 0 }, 420); const a = anim; anim = now => { const go = a(now); if (!go) { swap(); view.rot = view.tilt = 0; } return go; }; return; }
    swap(); if (flat) view.rot = view.tilt = 0; else if (quiet) Object.assign(view, { rot: ROT, tilt: TILT }); else fly({ rot: ROT, tilt: TILT }, 700); redraw();
  }
  function paintLayer() {
    const b = $('#z-layer'), on = is3(); b.hidden = !scene; b.textContent = on ? 'План' : '3D'; b.setAttribute('aria-label', on ? 'Показать плоский план' : 'Показать 3D-карту');
    $('#gl').hidden = !on; $('#z-north').hidden = !on; $('#credit').textContent = '© участники OpenStreetMap' + (on ? ' · модели схематичные' : '');
  }
  function hint() {
    const b = $('#maphint'); if (!is3() || store.get('mapHint', 0)) return; b.hidden = false;
    if (window.matchMedia('(hover:hover) and (pointer:fine)').matches) { b.childNodes[0].textContent = 'Правой кнопкой мыши'; b.childNodes[1].textContent = ' карту можно повернуть и наклонить, колёсиком — приблизить. '; }
    b.onclick = () => { b.hidden = true; store.set('mapHint', 1); };
  }
  const learned = () => { const b = $('#maphint'); if (!b.hidden) { b.hidden = true; store.set('mapHint', 1); } };

  /* ---------- жесты ---------- */
  function gestures() {
    const pts = new Map(); let g = null, lastTap = { t: 0, x: 0, y: 0 };
    const pos = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const pair = () => { const a = [...pts.values()], dx = a[1].x - a[0].x, dy = a[1].y - a[0].y; return { a: a[0], b: a[1], x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2, d: Math.hypot(dx, dy) || 1, w: Math.atan2(dy, dx) * 180 / Math.PI }; };
    const pan = (x0, y0, x1, y1) => { const a = ground(x0, y0), b = ground(x1, y1), m = Math.max(W, H) * 1.5 / view.z, dx = a[0] - b[0], dy = a[1] - b[1], k = Math.min(1, m / (Math.hypot(dx, dy) || 1)); view.cx += dx * k; view.cy += dy * k; };
    cv.addEventListener('contextmenu', e => e.preventDefault());
    cv.addEventListener('pointerdown', e => {
      const [x, y] = pos(e), now = performance.now(); try { cv.setPointerCapture(e.pointerId); } catch (er) { /* указатель уже отпущен */ }
      clearTimeout(second); anim = null; still = false; pts.set(e.pointerId, { x, y, x0: x, y0: y });
      if (pts.size === 1) {
        const again = now - lastTap.t < 320 && Math.hypot(x - lastTap.x, y - lastTap.y) < 34;
        g = { mode: is3() && (e.button === 2 || e.ctrlKey || e.shiftKey) ? 'spin' : again ? 'zoom' : 'pan', x, y, t: now, moved: 0, trail: [[now, x, y]] };
      } else if (pts.size === 2) { const p = pair(); g = { mode: 'two', kind: is3() ? null : 'free', p, p0: p, t: now, moved: 0, turn: false }; }
    });
    cv.addEventListener('pointermove', e => {
      const p = pts.get(e.pointerId); if (!p || !g) return; const [x, y] = pos(e), dx = x - p.x, dy = y - p.y; g.moved += Math.abs(dx) + Math.abs(dy);
      if (pts.size === 1 && g.mode !== 'two') {
        if (g.mode === 'spin') { view.rot += dx * 0.4; view.tilt -= dy * 0.3; learned(); }
        else if (g.mode === 'zoom') { if (g.moved > 8) zoomAt(g.x, g.y, Math.pow(2, dy / 95)); }
        else if (g.moved > 8) { pan(p.x, p.y, x, y); const n = performance.now(); g.trail.push([n, x, y]); while (g.trail.length > 2 && n - g.trail[0][0] > 90) g.trail.shift(); }
      }
      p.x = x; p.y = y;
      if (pts.size === 2 && g.mode === 'two') {
        const q = pair(), o = g.p, z = g.p0;
        if (!g.kind) {
          const ya = q.a.y - q.a.y0, yb = q.b.y - q.b.y0, grown = Math.abs(Math.log(q.d / z.d)), tw = Math.abs(turn(z.w, q.w)), side = Math.max(Math.abs(q.a.x - q.a.x0), Math.abs(q.b.x - q.b.x0));
          if (Math.min(Math.abs(ya), Math.abs(yb)) > 6 && ya * yb > 0 && grown < 0.1 && tw < 9 && side < Math.min(Math.abs(ya), Math.abs(yb)) * 1.2) g.kind = 'tilt';
          else if (grown > 0.07 || tw > 8 || side > 14 || Math.max(Math.abs(ya), Math.abs(yb)) > 22) g.kind = 'free'; else return;
          g.p = q; g.p0 = Object.assign({}, z, { w: z.w }); return;
        }
        if (g.kind === 'tilt') { view.tilt -= (q.y - o.y) * 0.32; learned(); }
        else {
          const a = ground(o.x, o.y); view.z *= q.d / o.d;
          if (is3()) { if (!g.turn && Math.abs(turn(z.w, q.w)) > 9) { g.turn = true; learned(); } else if (g.turn) view.rot -= turn(o.w, q.w); }
          clamp(); aim(view, a[0], a[1], q.x, q.y);
        }
        g.p = q;
      }
      redraw();
    });
    const up = e => {
      if (!pts.has(e.pointerId)) return; const p = pts.get(e.pointerId), now = performance.now(); pts.delete(e.pointerId); still = !anim; const ok = e.type === 'pointerup';
      if (pts.size) { /* второй палец ещё на экране: дальше двигаем карту им */ if (g && g.mode === 'two' && ok && now - g.t < 260 && g.moved < 12) g.quick = true; const r = [...pts.values()][0]; g = { mode: 'pan', x: r.x, y: r.y, t: now, moved: g && g.quick ? 0 : 99, trail: [[now, r.x, r.y]], quick: g && g.quick }; redraw(); return; }
      const s = g; g = null; if (!s || !ok) { redraw(); return; }
      if (s.quick) { if (s.moved < 10) smoothZoom(p.x, p.y, 0.5); return; }
      if (s.mode === 'zoom' && s.moved <= 8) { lastTap.t = 0; smoothZoom(p.x, p.y, 2); return; }
      if (s.moved > 8) {
        const t = s.trail, a = t && t[0], dt = a ? now - a[0] : 0; if (s.mode === 'pan' && dt > 8 && dt < 160 && !calm.matches) glide((p.x - a[1]) / dt, (p.y - a[2]) / dt, p.x, p.y); redraw(); return;
      }
      if (e.button === 2) return;
      lastTap = { t: now, x: p.x, y: p.y }; tap(p.x, p.y);
    };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(n => cv.addEventListener(n, up));
    function glide(vx, vy, x, y) {
      const v = Math.hypot(vx, vy); if (v < 0.25) return; const k = Math.min(1, 3.2 / v); vx *= k; vy *= k; let t = performance.now(); const cx = cl(x, W * 0.2, W * 0.8), cy = cl(y, H * 0.45, H * 0.8);
      anim = now => { const dt = Math.min(40, now - t); t = now; if (dt <= 0) return true; pan(cx, cy, cx + vx * dt, cy + vy * dt); const f = Math.exp(-dt / 240); vx *= f; vy *= f; return Math.hypot(vx, vy) > 0.02; }; redraw();
    }
    cv.addEventListener('wheel', e => { e.preventDefault(); const [x, y] = pos(e); anim = null; zoomAt(x, y, Math.pow(2, -cl(e.deltaY * (e.deltaMode ? 30 : 1), -160, 160) / 260)); }, { passive: false });
    cv.addEventListener('blur', () => cv.classList.remove('kb'));
    cv.addEventListener('keydown', e => {
      cv.classList.add('kb');
      const s = e.shiftKey && is3(), k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (k) { e.preventDefault(); if (s) { view.rot += k[0] * 8; view.tilt -= k[1] * 5; } else pan(W / 2, H / 2, W / 2 - k[0] * 60, H / 2 - k[1] * 60); redraw(); }
      else if (e.key === '+' || e.key === '=') smoothZoom(W / 2, H / 2, 1.6); else if (e.key === '-') smoothZoom(W / 2, H / 2, 1 / 1.6); else if (e.key === 'Escape') select(null);
    });
  }
  function smoothZoom(x, y, f) {
    const a = ground(x, y), v = Object.assign({}, view); v.z *= f; clamp(v); const z0 = view.z, z1 = v.z, T1 = calm.matches ? 1 : 260; let t0 = 0; const hold = is3() ? { rot: view.rot, tilt: view.tilt } : null;
    anim = now => { t0 = t0 || now; const t = cl((now - t0) / T1, 0, 1), e = 1 - Math.pow(1 - t, 3); view.z = z0 * Math.pow(z1 / z0, e); if (hold) Object.assign(view, hold); aim(view, a[0], a[1], x, y); return t < 1; }; redraw();
  }
  let second = 0;
  function tap(x, y) {
    let best = null, bd = 2; shown.forEach(o => { const d = o.hit(x, y); if (d < bd) { bd = d; best = o; } });
    if (!best) return select(null);
    if (best.pts) return openPts(...best.pts);
    if (best.pt) { const [id, n] = best.pt, same = () => state.pt && state.pt.id === id && state.pt.n === n; if (same()) second = setTimeout(() => { if (same() && state.tab === 'map') AG.openTemple(id, n); }, 330); else pick(id, n); return; }
    if (best.ids) { const p = best.ids.map(spotOf), b = [Math.min(...p.map(s => s.x)), Math.min(...p.map(s => s.y)), Math.max(...p.map(s => s.x)), Math.max(...p.map(s => s.y))], m = Math.max(160, (b[2] - b[0] + b[3] - b[1]) * 0.12); return fit([b[0] - m, b[1] - m, b[2] + m, b[3] + m], 1.2); }
    /* второе касание выбранного места открывает описание; пауза нужна, чтобы не спутать с двойным касанием */
    if (best.id === state.sel) { second = setTimeout(() => { if (state.sel === best.id && state.tab === 'map') AG.openTemple(best.id); }, 330); return; }
    select(best.id);
  }
  /* компас: касание — на север, потом сверху, потом снова наклон; потянуть — повернуть и наклонить одним пальцем */
  function compass() {
    const b = $('#z-north'); let p = null;
    b.addEventListener('pointerdown', e => { delete b.dataset.drag; p = { x: e.clientX, y: e.clientY, m: 0 }; try { b.setPointerCapture(e.pointerId); } catch (er) { /* указатель уже отпущен */ } });
    b.addEventListener('pointermove', e => { if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; p.m += Math.abs(dx) + Math.abs(dy); p.x = e.clientX; p.y = e.clientY; if (p.m > 6) { anim = null; view.rot += dx * 0.7; view.tilt -= dy * 0.45; learned(); redraw(); } });
    const end = () => { if (p && p.m > 6) b.dataset.drag = '1'; p = null; }; b.addEventListener('pointerup', end); b.addEventListener('pointercancel', end);
    b.addEventListener('click', () => { if (b.dataset.drag) { delete b.dataset.drag; return; } if (Math.abs(view.rot) > 1.5) fly({ rot: 0 }, 420); else fly({ rot: 0, tilt: view.tilt > 8 ? 0 : TILT }, 480); });
  }
  /* карточка: вверх — описание, вниз — закрыть, вбок — соседняя остановка маршрута */
  function cardSwipe() {
    const c = $('#mapcard'); let p = null;
    c.addEventListener('pointerdown', e => { p = { x: e.clientX, y: e.clientY, b: !!e.target.closest('button') }; });
    c.addEventListener('pointerup', e => {
      if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y, a = Math.abs(dx), b = Math.abs(dy), btn = p.b; p = null;
      if (Math.max(a, b) < 9) { if (!btn && c._open) c._open(); } else if (b > a && b > 26) { if (dy < 0) { if (c._open) c._open(); } else select(null); } else if (a > 36 && c._step) c._step(dx < 0 ? 1 : -1);
    });
    c.addEventListener('pointercancel', () => { p = null; });
  }

  function init() {
    load(); inited = true;
    try { scene = GL && AG.models ? GL.create($('#gl'), LY, BOUNDS) : null; } catch (e) { scene = null; }
    if (scene) scene.onRestore = redraw; else { layer = 'plan'; } if (!is3()) view.rot = view.tilt = 0;
    paintLayer(); paintRouteBar(); gestures(); compass(); cardSwipe(); hint();
    $('#z-in').addEventListener('click', () => smoothZoom(W / 2, H / 2, 1.7));
    $('#z-out').addEventListener('click', () => smoothZoom(W / 2, H / 2, 1 / 1.7));
    let step = 0;
    $('#z-fit').addEventListener('click', () => { const q = home(), list = [[q.b, q.pad], [BOUNDS, 1.02]].concat(is3() ? [[WIDE, 1]] : []); const near = Math.abs(Math.log(frameBox(q.b, q.pad).z / view.z)) < 0.12; step = near ? 1 : step && step + 1 < list.length ? step + 1 : 0; const s = list[step]; fit(s[0], s[1]); });
    $('#z-me').addEventListener('click', () => { const p = AG.pos(); if (p && onMap(p)) { const n = p.src === 'gps' && AG.nearPts(p, 60)[0], d = n && det(n.id); center(p, d ? cl(W / side() * d.size, 70, n.d < 25 ? 110 : 260) : 900); } });
    $('#z-layer').addEventListener('click', () => setLayer(is3() ? 'plan' : '3d'));
    $('#kingchip').addEventListener('click', () => setKing(null)); $('#ptchip').addEventListener('click', () => { if (chipGo) chipGo(); });
    window.addEventListener('resize', resize);
    const themed = () => { pal = null; redraw(); };
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', themed);
    new MutationObserver(themed).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    if (document.fonts && document.fonts.load) Promise.all([document.fonts.load('15px Forum'), document.fonts.load('500 12px "Golos Text"')]).then(() => { wraps.clear(); redraw(); }, () => {});
  }
  /* портрет храма для карточки; false — показать нечего */
  const portrait = (id, canvas, o) => { if (!scene || !AG.models.M[id]) return false; const ok = scene.portrait(id, canvas, Object.assign({ dark: isDark() }, o)); if (ok && state.tab === 'map' && !state.open) redraw(); return ok; };

  Object.assign(AG.map, { init, resize, redraw, select, setKing, showOn, showPt, showDetails, onPos: paintFx, center, onMap, setRoute, setLayer, portrait, debug: () => ({ view, W, H, layer: is3() ? '3d' : 'plan', box: routeBox(), core: CORE, busy: !!anim, stats: scene ? scene.stats() : null, shown: shown.map(s => s.id || s.ids).filter(Boolean), pins: shown.map(s => s.pt || s.pts).filter(Boolean), at: shown.filter(s => s.xy).map(s => (s.pt || s.pts).concat(s.xy)), live: (l => l && { id: l.d.id, a: l.a })(live()), chip: chipKey }) });
})();
