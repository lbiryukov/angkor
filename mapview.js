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
  let down = null;                                  /* 3D временно не работает, вместо неё план; здесь — каким был вид */
  const is3 = () => layer === '3d' && !!scene && !down, docked = () => state.sel || state.pt;   /* docked — внизу открыта карточка места или детали */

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
  const free = () => ({ x0: 26, x1: W - 26, y0: state.king ? 56 : 34, y1: H - (docked() ? lift + 10 : 34) });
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
    if (r.width !== W || r.height !== H) {
      W = r.width; H = r.height; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); $('#v-map').style.setProperty('--h', H + 'px');
      if (docked()) { raise($('#mapcard')); if (state.pt) { const d = det(state.pt.id); keep(d, d.list.find(o => o.n === state.pt.n)); } }   /* повернули телефон или убрали панели браузера */
    }
    if (!fitted) {
      fitted = true; const q = home(), v = frameBox(q.b, q.pad); Object.assign(view, v);
      if (is3() && !calm.matches) { Object.assign(view, { rot: 0, tilt: 14, z: v.z * 0.8 }); fly(v, 1100); }   /* первый показ: карта приподнимается */
    }
    redraw();
  }

  /* ---------- движение ---------- */
  let whole = true;                                 /* false — изменились только подписи, сцену под ними не пересчитываем */
  function redraw() { whole = true; if (!raf && inited) { raf = requestAnimationFrame(tick); AG.remember(); } }
  function retext() { if (!raf && inited) raf = requestAnimationFrame(tick); }
  function tick(now) { raf = 0; const w = whole || !!anim; whole = false; if (anim && !anim(now)) anim = null; draw(w); if (anim) redraw(); }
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
    anim.to = b; redraw();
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

  /* hid — места, которые читатель попросил скрыть (посещённые, всё кроме избранного): ни модели, ни подписи, ни номера, ни меток. Выбранное и то, о чём спросили прямо (детали, храмы короля), видно всегда.
     fav — избранное, когда кроме него ничего не показываем: оно видно с любого расстояния, как остановки маршрута */
  let hid = new Set(), fav = new Set();
  function hush() { hid = AG.gone(true); fav = new Set(AG.picky() ? T.filter(t => AG.wish[t.id] && !hid.has(t.id)).map(t => t.id) : []); [state.sel, state.det, state.pt && state.pt.id].concat(state.king ? state.king.temples : []).forEach(id => hid.delete(id)); }
  function draw(w) {
    if (!W) return;
    /* холст подписей браузер тоже может отобрать. Вернёт сам (contextrestored), а если забыл — поможет новый размер */
    if (ctx.isContextLost && ctx.isContextLost()) { clearTimeout(mute); mute = setTimeout(() => { if (ctx.isContextLost()) cv.width = Math.round(W * dpr); redraw(); }, 800); return; }
    if (!pal) palette();
    clamp(); hush();
    if (is3()) try { if (scene.lost) doubt(); draw3(w); } catch (e) { AG.log('карта 3D', e); sink(); }
    if (!is3()) drawPlan();
    const z = view.z, step = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].find(s => s * z >= 36) || 20000;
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
  let routeId = '';                                 /* какой день показать, решает app.js: меню в шапке */
  function routeStops(rid) {
    const legs = MAPD.routes[rid || routeId] || [], ids = [];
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
    const drive = legs.filter(l => !l.walk), walk = legs.filter(l => l.walk), F = heads(Math.hypot(W, H) / 2 / view.z);
    lines(drive); stroke(pal.surface, 7); lines(drive); stroke(pal.accent, 4);
    lines(walk); stroke(pal.surface, 5); lines(walk); stroke(pal.accent, 2.6, [1, 6]);
    (GL ? GL.HEAD : []).forEach((q, i) => { points(F, q); ctx.fillStyle = i ? pal.accent : pal.surface; ctx.fill(); });
  }
  function points(F, shape) { ctx.beginPath(); F.forEach(h => { shape.forEach((q, i) => { const x = h[0] + (h[2] * q[0] - h[3] * q[1]) * h[4] / view.z, y = h[1] + (h[3] * q[0] + h[2] * q[1]) * h[4] / view.z; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.closePath(); }); }

  /* Направление движения: стрелки на линии. Одну дорогу за день проезжаешь и туда, и обратно, а то и трижды, поэтому маршрут сначала делим на куски без повторов:
     { l — перегон, a и b — от какого до какого метра, two — ездим в обе стороны, no — где стрелок не ставить }. Повтором считаем проход вдоль прежнего и не дальше SIDE метров от него вбок: соседняя дорожка — уже другая дорога. */
  const FLOW = new Map(), BIT = 20, NEAR = 26, SIDE = 11;
  function flow(id) {
    if (FLOW.has(id)) return FLOW.get(id); const Q = [], grid = new Map(), out = [], cell = (x, y) => Math.floor(x / NEAR) + ':' + Math.floor(y / NEAR); let run = 0;
    (LY.routes[id] || []).forEach(l => {
      if (!l.s) { l.s = [0]; for (let i = 2; i < l.p.length; i += 2) l.s.push(l.s[i / 2 - 1] + Math.hypot(l.p[i] - l.p[i - 2], l.p[i + 1] - l.p[i - 1])); }
      const L = l.s[l.s.length - 1], n = Math.max(1, Math.round(L / BIT));
      for (let i = 0; i < n; i++) { const a = L * i / n, b = L * (i + 1) / n, A = along(l, a), B = along(l, b), d = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, q = { l, a, b, x: (A[0] + B[0]) / 2, y: (A[1] + B[1]) / 2, u: (B[0] - A[0]) / d, v: (B[1] - A[1]) / d, n: Q.length, at: run + a }, k = cell(q.x, q.y); Q.push(q); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(q); }
      run += L;
    });
    Q.forEach(q => {
      q.t = 1; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) (grid.get(cell(q.x + i * NEAR, q.y + j * NEAR)) || []).forEach(o => {
        const c = q.u * o.u + q.v * o.v, x = o.x - q.x, y = o.y - q.y; if (Math.abs(c) < 0.75 || (c > 0 && Math.abs(o.at - q.at) < 4 * BIT) || Math.abs(x * q.u + y * q.v) > BIT * 0.8 || Math.abs(x * q.v - y * q.u) > SIDE) return;
        if (Math.abs(o.at - q.at) < 1.5 * BIT) q.tip = true; else if (o.n < q.n) q.t = 0; else if (c < 0 && q.t) q.t = 2;
      });
    });
    /* tip — разворот на месте: в самом его конце стрелка только запутает.
       Обрывки короче 60 м — неровности линии и заезды к воротам: относим их к куску, который шёл перед ними, но стрелок там не ставим */
    Q.forEach(q => { const w = out[out.length - 1]; if (w && w.l === q.l && w.t === q.t) w.b = q.b; else out.push({ l: q.l, a: q.a, b: q.b, t: q.t, no: [] }); if (q.tip) out[out.length - 1].no.push([q.a, q.b]); });
    for (let i = 1; i < out.length; i++) { const w = out[i - 1], q = out[i]; if (w.l === q.l && (q.b - q.a < 60 || q.t === w.t)) { if (q.t !== w.t) w.no.push([q.a, q.b]); w.no.push(...q.no); w.b = q.b; out.splice(i--, 1); } }
    const r = out.filter(q => q.t).map(q => ({ l: q.l, a: q.a, b: q.b, two: q.t === 2, no: q.no })); FLOW.set(id, r); return r;
  }
  /* точка перегона на метре s */
  function along(l, s) { let i = 0, j = l.s.length - 1; while (j - i > 1) { const m = (i + j) >> 1; if (l.s[m] <= s) i = m; else j = m; } const t = cl((s - l.s[i]) / (l.s[j] - l.s[i] || 1), 0, 1), p = l.p; return [p[2 * i] + (p[2 * j] - p[2 * i]) * t, p[2 * i + 1] + (p[2 * j + 1] - p[2 * i + 1]) * t]; }
  /* насколько прямая дорога на h метров в обе стороны от точки s: 1 — прямая, меньше — излом или край */
  const straight = (l, s, h) => { const a = along(l, s - h), b = along(l, s + h); return Math.hypot(b[0] - a[0], b[1] - a[1]) / 2 / h; };
  const barred = (q, s) => q.no.some(e => s >= e[0] && s <= e[1]);
  /* Стрелка делит свой отрезок lo–hi на два, в каждом потом вырастает следующая. Ставим её у середины, но на прямом месте; h — запас на неё в том масштабе, где она появляется */
  function node(q, lo, hi) {
    const w = hi - lo, h = (lo === q.a && hi === q.b ? Math.min(w * 0.2, 300) : w * 0.065) * (q.two ? 1.6 : 1); let best = -1, s = lo;
    for (const j of [0, 1, -1, 2, -2, 3, -3]) { const m = (lo + hi) / 2 + w * j / 16, v = barred(q, m) ? 0 : Math.min(straight(q.l, m, h), straight(q.l, m, h / 4)); if (v > best + 0.02) { best = v; s = m; } if (v > 0.97) break; }
    return { lo, hi, s, kids: [] };
  }
  /* Стрелки не дальше R метров от середины экрана: [x, y, куда — единичный вектор, размер, из пары ли]; пара идёт подряд. Место каждой на дороге постоянное, поэтому при сдвиге карты они по линии не ползут,
     а при приближении между прежними вырастают новые. У концов куска и на изломе стрелка сходит на нет. */
  const EVERY = [46, 54], HALF = 9, SEEN = 0.45;    /* пиксели: при каком шаге появляются новые одиночные и парные, полрасстояния между стрелками пары; SEEN — мельче этого стрелка у́же линии */
  function heads(R) {
    const out = [], z = view.z, h = 8 / z; R += 40 / z;
    const nose = (l, s, d) => { const p = along(l, s), a = along(l, s - h), b = along(l, s + h), u = b[0] - a[0], v = b[1] - a[1], n = Math.hypot(u, v) || 1; return [p[0], p[1], u / n * d, v / n * d, smooth(0.85, 0.97, n / 2 / h)]; };
    /* пару рисуем только целиком: одинокая стрелка на дороге туда и обратно врала бы */
    const put = (k, g) => { k *= Math.min(...g.map(q => q[4])); if (k > SEEN) g.forEach(q => { q[4] = k; q[5] = g.length > 1; out.push(q); }); };
    const sprout = (q, n, k) => {
      const l = q.l, s = n.s, p = along(l, s); if (Math.hypot(p[0] - view.cx, p[1] - view.cy) > R + Math.max(s - n.lo, n.hi - s)) return;
      k *= smooth(q.two ? 14 : 6, q.two ? 24 : 15, Math.min(s - q.a, q.b - s) * z) * (l.walk ? 0.82 : 1); if (k > SEEN && !barred(q, s)) put(k, q.two ? [nose(l, s + HALF / z, 1), nose(l, s - HALF / z, -1)] : [nose(l, s, 1)]);
      [[n.lo, s], [s, n.hi]].forEach((e, i) => { const w = (e[1] - e[0]) * z / 2 / EVERY[+q.two]; if (w > 1) sprout(q, n.kids[i] || (n.kids[i] = node(q, e[0], e[1])), smooth(0.85, 1.2, w)); });
    };
    flow(routeId).forEach(q => sprout(q, q.top || (q.top = node(q, q.a, q.b)), 1)); return out;
  }
  /* «72 км · 7 остановок» — для меню дня */
  function routeText(id) {
    const legs = MAPD.routes[id]; if (!legs) return '';
    const km = legs.reduce((s, l) => s + (l.km || 0), 0), n = routeStops(id).length, w = n % 10 === 1 && n % 100 !== 11 ? 'остановка' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'остановки' : 'остановок';
    return AG.fmtDist(km * 1000) + (legs.some(l => l.off) ? ' и путь за краем карты' : '') + ' · ' + n + '\u00a0' + w;
  }
  function setRoute(id, doFit) {
    routeId = id || ''; state.det = null; select(state.sel);   /* карточка места обновит номер остановки, карточка детали закроется */
    if (doFit) { const b = routeBox(); if (b && W) { fitted = true; fit(b, 1.16); } else fitted = false; }
    redraw();
  }

  /* ---------- план: метки и подписи ---------- */
  const TIER_Z = { 1: 0, 2: 0.02, 3: 0.055, 4: 0.16 };
  let shown = [];                                   /* что можно нажать: { id | ids, box, hit(x, y) } */
  const clash = (list, a) => list.some(b => !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]));
  const spacing = v => { if ('letterSpacing' in ctx) ctx.letterSpacing = v; };
  const FONT = '"Golos Text", system-ui, sans-serif';
  const foot = () => [0, H - (docked() ? lift : 4) - 20, 290, H];   /* ряд с копирайтом и линейкой */
  const pill = (x, y, w, r) => { ctx.beginPath(); if (w <= r + 0.25) ctx.arc(x, y, r, 0, 7); else { ctx.arc(x + w - r, y, r, -Math.PI / 2, Math.PI / 2); ctx.arc(x - w + r, y, r, Math.PI / 2, -Math.PI / 2); ctx.closePath(); } };   /* w — половина ширины */
  const digits = (txt, x, y, color) => { ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(txt, x, y + 0.5); ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; };
  /* номер на сплошной подложке: остановка маршрута — квадрат, чтобы не путать с метками деталей; px — кружок выбранной детали */
  function badge(x, y, r, txt, color, px) {
    ctx.font = '600 ' + (px || 11.5) + 'px ' + FONT; spacing('0px'); const w = Math.max(r, ctx.measureText(txt).width / 2 + 6);
    if (px || !ctx.roundRect) pill(x, y, w, r); else { ctx.beginPath(); ctx.roundRect(x - w, y - r, 2 * w, 2 * r, r * 0.52); } ctx.fillStyle = color; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = pal.surface; ctx.stroke(); digits(txt, x, y, pal.accentInk);
    return [x - w, y - r, x + w, y + r];
  }
  function drawMarks() {
    const z = view.z, placed = [foot()], stops = routeStops(), king = state.king, B = beat([view.cx, view.cy, view.z, W, H].join());
    shown = []; const P = layPins(flatAt, placed, B);
    const list = marks.filter(m => !hid.has(m.t.id)).map(m => {
      const t = m.t, si = stops.indexOf(t.id), sel = state.sel === t.id, hi = king && king.temples.includes(t.id);
      const on = sel || si >= 0 || hi || fav.has(t.id) || z >= (TIER_Z[t.tier || 3] || 0);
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
    ctx.globalAlpha = 1; drawGeo(placed); if (drawPins(P, placed, B)) retext();
  }
  function halo(txt, x, y, color, back, wide) { ctx.lineJoin = 'round'; ctx.textAlign = 'left'; ctx.lineWidth = wide || 3.6; ctx.strokeStyle = back; ctx.strokeText(txt, x, y); ctx.fillStyle = color; ctx.fillText(txt, x, y); }
  function drawGeo(placed) {
    GEO.forEach(gl => {
      const p = [sx(gl.x), sy(gl.y)]; if (hid.has(gl.id) || p[0] < -80 || p[0] > W + 80 || p[1] < -20 || p[1] > H + 20 || view.z < (fav.has(gl.id) ? 0 : gl.minZ || 0)) return;
      const sel = gl.id && state.sel === gl.id; ctx.font = (gl.town ? '500 11px ' : sel ? '600 12.5px ' : 'italic 12.5px ') + FONT; spacing(gl.town ? '1.4px' : '0.3px');
      const txt = gl.town ? gl.t.toUpperCase() : gl.t, w = ctx.measureText(txt).width, box = [p[0] - w / 2 - 2, p[1] - 11, p[0] + w / 2 + 2, p[1] + 3];
      if (clash(placed, box) && !sel) return; placed.push(box);
      halo(txt, p[0] - w / 2, p[1], sel ? pal.accent : pal.muted, pal.land); spacing('0px');
      if (gl.id) shown.push({ id: gl.id, hit: inBox(box, 10) });
    });
  }
  const inBox = (b, m) => (x, y) => (x > b[0] - m && x < b[2] + m && y > b[1] - m && y < b[3] + m ? 0.2 : 9);
  /* Точка «я здесь» и луч взгляда: отдельный слой #me поверх холста, поэтому компас поворачивает луч, не перерисовывая карту. Круг погрешности и луч лежат на земле и наклоняются вместе с ней:
     рисуем их в пикселях, как на плане, а matrix кладёт на место. Носик — на экране, чтобы в наклонённой карте не прятался за точкой */
  const me = $('#me'), BEAM = 76; let fan = 0;
  function drawMe() {
    if (!me) return; const p = AG.pos(), here = p && p.src === 'gps' && onMap(p) && W ? [X(p.lon), Y(p.lat)] : null, c = here && is3() ? scene.cam : null;
    const at = (a, b) => (c ? GL.project(c, a, b, scene.floor(here[0], here[1])) : [sx(a), sy(b), view.z]), o = here && (c || !is3()) ? at(here[0], here[1]) : null; me.toggleAttribute('hidden', !o); if (!o) return;
    const s = 12 / o[2], e = at(here[0] + s, here[1]), n = at(here[0], here[1] + s), h = AG.compass.heading(), put = (q, k, v) => { q = $(q, me); if (q.getAttribute(k) !== v) q.setAttribute(k, v); }; if (!e || !n) return;
    me.classList.toggle('old', !!p.old); me.classList.toggle('aimed', h != null);
    put('.land', 'transform', 'matrix(' + [(e[0] - o[0]) / 12, (e[1] - o[1]) / 12, (n[0] - o[0]) / 12, (n[1] - o[1]) / 12, o[0], o[1]].map(v => v.toFixed(3)).join() + ')');
    put('.acc', 'r', Math.min(Math.max(10, (p.acc || 0) * o[2]), 4 * Math.max(W, H)).toFixed(1)); put('.dot', 'cx', o[0].toFixed(1)); put('.dot', 'cy', o[1].toFixed(1)); if (h == null) return;
    const w = Math.round(AG.compass.spread()); if (w !== fan) { fan = w; const x = BEAM * Math.sin(w * Math.PI / 180), y = BEAM * Math.cos(w * Math.PI / 180); put('.beam', 'd', 'M0 0L' + -x + ' ' + y + 'A' + BEAM + ' ' + BEAM + ' 0 0 0 ' + x + ' ' + y + 'Z'); }
    const a = h * Math.PI / 180, dx = (e[0] - o[0]) * Math.sin(a) + (n[0] - o[0]) * Math.cos(a), dy = (e[1] - o[1]) * Math.sin(a) + (n[1] - o[1]) * Math.cos(a);
    put('.beam', 'transform', 'rotate(' + (-h).toFixed(1) + ')'); put('.nose', 'transform', 'translate(' + o[0].toFixed(1) + ' ' + o[1].toFixed(1) + ') rotate(' + (Math.atan2(dx, -dy) * 180 / Math.PI).toFixed(1) + ')');
  }

  /* ---------- сбои 3D ----------
     Видеокарту браузер у страницы иногда отбирает: в фоне, при нехватке памяти, при сбое драйвера. Обычно возвращает сразу (webglcontextrestored). Не вернул за полторы секунды или сцена не собралась —
     показываем план с подписями, маршрутом и метками, а 3D заводим заново, на новом холсте: через 3 секунды, потом всё реже, но не реже раза в полминуты, и ещё при возврате на страницу.
     После нескольких падений подряд Chrome минуты две вообще не даёт странице WebGL. */
  let mute = 0, wait = 0, fails = 0;
  function doubt() { if (!wait) wait = setTimeout(() => { wait = 0; if (scene.lost && is3()) sink(); }, 1500); }
  function sink() {
    if (!down) { down = Object.assign({}, view); anim = null; view.rot = view.tilt = 0; if (W) clamp(); down.as = spot3(); paintLayer(); redraw(); }
    clearTimeout(wait); wait = scene || fails < 4 ? setTimeout(() => { wait = 0; if (!document.hidden) revive(); }, Math.min(30e3, 3000 * Math.pow(2, fails++))) : 0;   /* сцены не было ни разу — браузер её, видимо, и не умеет */
  }
  function revive() {
    if (!down) return; clearTimeout(wait); wait = 0;
    if (!scene || scene.lost || fails > 1) { const old = $('#gl'), c = old.cloneNode(); old.replaceWith(c); const s = stage(); if (s) scene = s; }
    if (!scene || scene.lost) return sink();
    const d = down, same = d.as === spot3(); down = null; anim = null; Object.assign(view, { rot: d.rot, tilt: d.tilt }, same ? { cx: d.cx, cy: d.cy, z: d.z } : null); paintLayer(); redraw();
  }
  const spot3 = () => [view.cx, view.cy, view.z].join();   /* план у́же, чем 3D: если его не двигали, возвращаемся ровно туда, где были */
  function stage() {
    let s = null; try { s = GL && AG.models ? GL.create($('#gl'), LY, BOUNDS) : null; } catch (e) { AG.log('карта 3D', e); }
    if (s) { s.onLost = redraw; s.onRestore = () => { if (down && s === scene) revive(); else redraw(); }; } return s;
  }
  /* вернулись на страницу: пока её не было видно, браузер мог забрать холсты и ничего об этом не сказать */
  function wake() { if (!inited) return; fails = 0; pal = null; resize(); if (down) revive(); [300, 1500].forEach(ms => setTimeout(redraw, ms)); }

  /* что на карте сейчас: app.js запоминает это и возвращает, когда страницу открывают снова */
  const saved = () => { const v = Object.assign({}, anim && anim.to || view, down); return { v: [v.cx, v.cy, v.z, v.rot, v.tilt].map(n => +n.toPrecision(7)), sel: state.sel, pt: state.pt, det: state.det }; };
  function restore(o) {
    if (!o || !Array.isArray(o.v) || o.v.length !== 5 || !o.v.every(Number.isFinite)) return;
    [view.cx, view.cy, view.z, view.rot, view.tilt] = o.v; if (down) down = Object.assign({}, view, { as: spot3() }); if (!is3()) view.rot = view.tilt = 0; fitted = true;
    if (o.pt && byId[o.pt.id] && (byId[o.pt.id].pts || [])[o.pt.n]) pick(o.pt.id, o.pt.n, 'stay'); else if (byId[o.sel]) select(o.sel, false); if (byId[o.det]) state.det = o.det;
  }

  /* ---------- 3D: кадр и подписи ---------- */
  let sharp = 0, slow = 0, prev = 0, quality = 1, still = true;
  function draw3(w) {
    if (!w && scene.cam) { prev = performance.now(); overlay(); return; }
    /* если телефон не успевает, в движении снижаем чёткость, в покое возвращаем */
    const now = performance.now(), gap = now - prev; prev = now; const full = Math.min(window.devicePixelRatio || 1, 2.5);
    if (gap < 400) { slow = slow * 0.85 + gap * 0.15; if (slow > 34 && quality > 0.45) { quality *= 0.8; slow = 20; if (quality < 0.6) scene.light(); } } else slow = Math.min(slow, 20);
    const q = still ? full : Math.max(1, full * quality);
    const busy = scene.draw(view, W, H, q, { dark: pal.dark, accent: pal.rgb, route: routeId, heads: heads(H * 5 / view.z), stops: routeStops(), sel: state.sel, king: state.king && state.king.temples, off: hid, fav });
    overlay(); clearTimeout(sharp);
    if (busy || anim) { still = false; redraw(); } else if (!still && q < full) sharp = setTimeout(() => { still = true; redraw(); }, 160);
  }
  /* Подписи помнят своё место. Пока карта движется, подпись едет вместе с храмом и к другой его стороне не перескакивает: мешает соседней —
     плавно гаснет, освободилось место — плавно проявляется. Переставляем их, только когда карта остановилась, и тоже через проявление.
     tags: id → { on, spot — сторона, dx — сдвиг от края экрана, to — к какому сдвигу идём, a — непрозрачность, z — масштаб, old — гаснущие на прежних местах }.
     pins: номера остановок без названия, «4» или «4–7», ключ — список остановок. */
  const REST = 220, SHOW = 180, HIDE = 140, WAIT = 450, HOLD = 3, GAP = 4;   /* мс и пиксели: насколько можно заехать на соседа, не погаснув, и сколько надо свободного места, чтобы появиться */
  const tags = new Map(), pins = new Map(); let where = '', moved = -1e9, texted = 0, settle = 0;
  const grow = (b, m) => [b[0] - m, b[1] - m, b[2] + m, b[3] + m];
  /* Кнопки справа. Карточка у́же широкого экрана (телефон боком), там кнопки стоят сбоку от неё и не поднимаются. Когда между карточкой и верхом карты тесно,
     остаются те, что помещаются: первыми уходят плюс и минус, для них есть жест. Ответ — высота столбца: подписи под него не ставим */
  const low = () => (docked() && W < 640 ? lift : 12); let roomKey = '', tall = 240;
  function column() {
    const room = H - low() - (!$('#full-btn').hidden ? 60 : state.king ? 50 : 10), all = ['.mapui .grp', '#z-fit', '#z-layer', '#z-north'].map(q => $(q)), key = [room, $('#z-me').hidden].concat(all.map(e => e.hidden)).join(); if (key === roomKey) return tall; roomKey = key;
    const box = $('.mapui'); all.forEach(e => e.classList.remove('off')); for (const e of all) { if (box.offsetHeight <= room) break; e.classList.add('off'); }
    return (tall = box.offsetHeight);
  }
  /* один кадр подписей: сколько прошло с прошлого, движется ли карта, какие места заняты кнопками, плашками и масштабом.
     Новая подпись под кнопки не встаёт, а едущая проходит под ними */
  function beat(v) {
    const now = performance.now(), dt = Math.min(64, now - texted); texted = now; if (where && v !== where) moved = now; where = v;
    const moving = !!anim || now - moved < REST; clearTimeout(settle); if (moving) settle = setTimeout(retext, REST + 10);
    const up = low(), ui = [[W - 56, H - up - column(), W, H - up], foot()], king = $('#kingchip'), pt = $('#ptchip');
    if (!king.hidden) ui.push([king.offsetLeft - 6, 0, W, king.offsetTop + king.offsetHeight + 4]); if (!pt.hidden) ui.push([0, 0, pt.offsetLeft + pt.offsetWidth + 6, pt.offsetTop + pt.offsetHeight + 4]); if (!$('#full-btn').hidden) ui.push([W - 56, 0, W, 56]);
    return { now, dt, moving, ui };
  }
  const PIN = [[0, 0], [0, -15], [0, 13], [1, 0], [-1, 0], [0, -27], [0, 25], [1, -14], [-1, -14], [1, 14], [-1, 14], [0, -40], [0, 38]];
  function drop(t, now) { if (!t || !t.on) return; t.on = false; t.off = now; if (t.a > 0) t.old.push({ spot: t.spot, dx: t.dx, a: t.a }); t.a = 0; }
  const same = (a, b) => a === b || (a < 8 && b < 8 && a % 4 === b % 4);   /* 4–7 — те же стороны, но поверх соседней модели; 8–11 — углы у меток деталей */
  function seat(t, spot, dx) {
    if (t.on && same(t.spot, spot)) { t.spot = spot; t.to = dx; t.z = view.z; return; }
    if (t.on) drop(t, -1e9); const k = t.old.findIndex(o => same(o.spot, spot)), was = k < 0 ? null : t.old.splice(k, 1)[0];
    Object.assign(t, { on: true, spot, to: dx, dx: was ? was.dx : dx, a: was ? was.a : 0, z: view.z });
  }
  /* один шаг проявления; true — ещё не закончили */
  function fade(t, dt) {
    let go = false; const quick = calm.matches;
    if (t.on && t.a < 1) { t.a = quick ? 1 : Math.min(1, t.a + dt / SHOW); go = t.a < 1; }
    if (t.on && t.dx !== t.to) { t.dx += (t.to - t.dx) * (quick ? 1 : 1 - Math.exp(-dt / 70)); if (Math.abs(t.to - t.dx) < 0.3) t.dx = t.to; else go = true; }
    t.old = t.old.filter(o => (o.a = quick ? 0 : o.a - dt / HIDE) > 0); return go || t.old.length > 0;
  }
  function overlay() {
    screen(); ctx.clearRect(0, 0, W, H); shown = [];
    const c = scene.cam, B = beat([c.x, c.y, c.z, c.rot, c.tilt, W, H].join()), { now, dt, moving, ui } = B;
    const at = (x, y, z) => GL.project(c, x, y, z || 0), placed = [], bodies = [], loose = [], king = state.king, P = layPins((x, y, d, q) => at(x, y, d && q ? scene.level(d.id, x, y, q) : 0), placed, B);
    /* берём и то, что чуть за краем: подпись въезжает на экран уже на своём месте */
    const alive = id => { const t = tags.get(id); return t && (t.on || t.old.length); };
    const list = scene.items.filter(i => i.on || i.stop >= 0 || alive(i.id)).map(i => {
      const b = at(i.x, i.y, i.z), on = i.on && i.g > 0.4; if (!b || b[0] < -260 || b[0] > W + 260 || b[1] < -120 || b[1] > H + 200) { tags.delete(i.id); return null; }
      const o = { i, t: i.t, on, x: b[0], y: b[1], r: 0, low: b[1] + 5, top: b[1] - 6 };
      if (!i.m.flat) { const R = i.size * i.k * 0.5, f = at(i.x - c.f[0] * R * 0.86, i.y - c.f[1] * R * 0.86, i.z - (i.mound || 0) * i.g), t = at(i.x, i.y, i.z + i.m.h * i.k * i.vz); o.r = R * b[2]; o.low = f ? f[1] : b[1]; o.top = t ? t[1] : b[1]; }
      return o;
    }).filter(Boolean).sort((a, b) => a.i.pr - b.i.pr);
    list.forEach(o => {
      if (!o.on) return; const id = o.t.id, cy = (o.top + o.low) / 2, rx = Math.max(o.r * 0.95, 20), ry = Math.max((o.low - o.top) / 2, 18);
      if (o.i.m.flat) { const m = o.i.m, a = (m.rot || 0) * Math.PI / 180, e = m.half || [m.size * 0.08, m.size * 0.5]; shown.push({ id, hit: (x, y) => { const g = ground(x, y), dx = g[0] - o.i.x, dy = g[1] - o.i.y, u = Math.abs(dx * Math.cos(a) + dy * Math.sin(a)), v = Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)); return u < e[0] + 8 && v < e[1] + 8 ? 1.2 + m.size * 1e-3 : 9; } }); }
      else { bodies.push({ o, b: [o.x - o.r * 0.62, o.top + 2, o.x + o.r * 0.62, o.y + (o.low - o.y) * 0.4] }); shown.push({ id, hit: (x, y) => { const d = Math.hypot((x - o.x) / rx, (y - cy) / ry); return d < 1.12 ? 0.3 + d * 0.6 : 9; } }); }
    });

    /* размеры подписей и места, которые они занимают сейчас */
    const type = o => { ctx.font = o.big ? '15.5px Forum, Georgia, serif' : (o.i.sel || o.i.stop >= 0 ? '600 ' : '500 ') + '12px ' + FONT; spacing(o.big ? '0.8px' : '0px'); };
    const box = (o, s, dx) => { const p = o.at[s % 4]; return [p[0] + dx - 2, p[1] - 1, p[0] + dx + o.w + 2, p[1] + o.hgt + 3]; };
    list.forEach(o => {
      const i = o.i; o.big = i.tier === 1; o.txt = o.big ? label(o.t).toUpperCase() : label(o.t); type(o); o.hgt = o.big ? 15 : 13;
      o.n = i.stop < 0 ? 0 : i.sel ? ctx.measureText((i.stop + 1) + ' · ').width : 23; o.w = ctx.measureText(o.txt).width + o.n + (i.sel ? 14 : 0);
      /* под моделью, над ней, справа, слева */
      o.at = [[o.x - o.w / 2, o.low + 4], [o.x - o.w / 2, o.top - o.hgt - 7], [o.x + o.r * 0.8 + 4, o.y - o.hgt / 2], [o.x - o.r * 0.8 - 4 - o.w, o.y - o.hgt / 2]];
      const t = tags.get(o.t.id); o.now = t && t.on ? box(o, t.spot, t.to) : null;
    }); spacing('0px');
    const later = new Set(list.filter(o => o.now)), yields = b => [...later].some(o => clash([o.now], b));
    /* сдвиг, с которым подпись помещается по ширине; null — на этой стороне ей не место. Обрезанных краем не ставим: либо видна вся, либо ждёт за краем */
    const edge = (o, s) => {
      const p = o.at[s % 4], out = p[0] + o.w < 0 || p[0] > W; if (moving) return out || (p[0] >= 5 && p[0] + o.w <= W - 5) ? 0 : null; if (o.x <= 0 || o.x >= W) return out ? 0 : null;
      const dx = p[1] > o.y ? cl(p[0], 7, W - 7 - o.w) - p[0] : 0; return p[0] + dx < 5 || p[0] + dx + o.w > W - 5 ? null : dx;
    };
    const clear = (o, s, b, gap, body, under) => !clash(placed, grow(b, gap)) && (under || !clash(ui, grow(b, gap))) && (s > 3 || !bodies.some(q => q.o !== o && clash([q.b], grow(b, body))));
    const name = o => {
      const id = o.t.id, sel = o.i.sel; let t = tags.get(id); later.delete(o); if (!o.on) return drop(t, now);
      const take = (s, dx) => { if (!t) tags.set(id, t = { on: false, old: [], a: 0, off: -1e9 }); seat(t, s, dx); placed.push(box(o, s, dx)); return true; };
      /* сначала прежнее место; заново выбираем, если карта встала в заметно другом масштабе */
      if (t && t.on && (moving || Math.abs(Math.log(view.z / t.z)) < 0.35)) {
        let dx = moving ? t.to : edge(o, t.spot); const x = o.at[t.spot % 4][0] + t.to; if (dx !== null && x >= 5 && x + o.w <= W - 5 && (Math.abs(dx - t.to) < 12 || o.x < o.w + 30 || o.x > W - o.w - 30)) dx = t.to;   /* видна вся — не трогаем, пока храм не отъедет от края */
        if (dx !== null) { const b = box(o, t.spot, dx), z = t.z; if (sel || clear(o, t.spot, b, -HOLD, -2 * HOLD, moving)) { take(t.spot, dx); t.z = z; return true; } }
        if (moving && !sel) return drop(t, now);
      }
      if (moving && !sel && t && now - t.off < WAIT) return false;
      /* новое место: лучше там, где никого не потесним; главным храмам можно лечь и поверх соседней модели */
      for (const base of o.big ? [0, 4] : [0]) for (const soft of [true, false]) for (let s = base; s < base + 4; s++) {
        const dx = edge(o, s); if (dx === null) continue; const b = box(o, s, dx), gap = moving ? GAP : 0;
        if (sel || (clear(o, s, b, gap, gap) && !(soft && yields(b)))) return take(s, dx);
      }
      return drop(t, now);
    };
    const mine = o => o.i.sel || o.i.stop >= 0; list.filter(mine).forEach(o => { if (!name(o) && o.i.stop >= 0) loose.push({ ids: [o.i.stop], x: o.x, y: o.on ? o.low + 4 : o.y }); });

    /* номера, которым не хватило места, слипаются в «4–7»; нажатие приближает к ним. Слипшиеся расходятся позже, чем сошлись, — чтобы не мигали на границе */
    const kin = {}; pins.forEach((q, k) => { if (q.on && k.startsWith(routeId + ':')) q.ids.forEach(v => { kin[v] = k; }); }); const pos = {}; loose.forEach(l => { pos[l.ids[0]] = [l.x, l.y]; });
    const mid = ids => { const p = ids.map(v => pos[v]); return p.every(Boolean) ? [p.reduce((a, q) => a + q[0], 0) / p.length, p.reduce((a, q) => a + q[1], 0) / p.length] : null; };
    for (let k = 0; k < loose.length; k++) for (let j = k + 1; j < loose.length; j++) { const a = loose[k], b = loose[j], n = a.ids.length, m = b.ids.length, own = kin[a.ids[0]] !== undefined && a.ids.concat(b.ids).every(v => kin[v] === kin[a.ids[0]]) ? 1.35 : 1; if (Math.abs(a.x - b.x) < (24 + 5 * (n + m)) * own && Math.abs(a.y - b.y) < 21 * own) { a.x = (a.x * n + b.x * m) / (n + m); a.y = (a.y * n + b.y * m) / (n + m); a.ids = a.ids.concat(b.ids); loose.splice(j, 1); k = -1; break; } }
    const stops = routeStops(), live = new Set();
    loose.forEach(l => {
      const ids = l.ids.sort((a, b) => a - b), key = routeId + ':' + ids.join(), s = ids.map(v => v + 1), run = s.length > 1 && s[s.length - 1] - s[0] === s.length - 1, txt = s.length === 1 ? String(s[0]) : run ? s[0] + '–' + s[s.length - 1] : s.length < 4 ? s.join(', ') : s[0] + '…' + s[s.length - 1];
      const wide = 6 + 4 * txt.length, shift = d => [d[0] * (2 * wide + 12), d[1]], bx = d => { const v = shift(d); return [l.x + v[0] - wide, l.y + v[1] - 10, l.x + v[0] + wide, l.y + v[1] + 10]; }; let q = pins.get(key); live.add(key);
      const held = q && q.on && !clash(placed, grow(bx(q.d), -HOLD)) && (moving || !clash(ui, grow(bx(q.d), -HOLD))), d = held ? q.d : PIN.find(v => !clash(placed, bx(v)) && !clash(ui, bx(v)) && !yields(bx(v))) || PIN.find(v => !clash(placed, bx(v)) && !clash(ui, bx(v))) || PIN[0], v = shift(d);
      if (!q) pins.set(key, q = { a: 0, dx: v[0], dy: v[1] }); Object.assign(q, { on: true, ids, d, txt, x: l.x, y: l.y, tx: v[0], ty: v[1] }); placed.push(bx(d));
    });
    let go = false;
    pins.forEach((q, k) => {
      if (!live.has(k)) { q.on = false; const p = k.startsWith(routeId + ':') && (mid(q.ids) || (o => o && [o.x, o.on ? o.low + 4 : o.y])(list.find(o => o.i.stop === q.ids[0]))); if (p) [q.x, q.y] = p; else q.a = 0; }
      const e = calm.matches ? 1 : 1 - Math.exp(-dt / 70); q.a = calm.matches ? +q.on : cl(q.a + (q.on ? dt / SHOW : -dt / HIDE), 0, 1); q.dx += (q.tx - q.dx) * e; q.dy += (q.ty - q.dy) * e; if (Math.hypot(q.tx - q.dx, q.ty - q.dy) < 0.4) { q.dx = q.tx; q.dy = q.ty; }
      if (!q.on && q.a <= 0) { pins.delete(k); return; } if (q.a < 1 || q.dx !== q.tx || q.dy !== q.ty) go = true;
      ctx.globalAlpha = q.a; const b = badge(q.x + q.dx, q.y + q.dy, 10, q.txt, q.ids.every(v => AG.visited[stops[v]]) ? pal.ok : pal.accent); ctx.globalAlpha = 1; if (q.on) shown.push(q.ids.length === 1 ? { id: stops[q.ids[0]], hit: inBox(b, 8) } : { ids: q.ids.map(v => stops[v]), hit: inBox(b, 8) });
    });
    list.filter(o => !mine(o)).forEach(name);

    /* рисуем: номер остановки — слева от названия, выбранное место — поверх остальных */
    const paint = (o, s, dx, a) => {
      const t = o.t, i = o.i, sel = i.sel, p = o.at[s % 4], base = p[1] + o.hgt - (o.big ? 2 : 3), num = i.stop + 1; let x = p[0] + dx; if (x > W || x + o.w < 0) return; ctx.globalAlpha = a * (king && !i.hi && !sel ? 0.4 : 1); type(o);
      if (sel) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, p[1] - 3, o.w, o.hgt + 7, 6) : ctx.rect(x, p[1] - 3, o.w, o.hgt + 7); ctx.fillStyle = pal.accent; ctx.fill(); x += 7; }
      if (o.n) { if (sel) { ctx.fillStyle = pal.accentInk; ctx.fillText(num + ' ·', x, base); } else badge(x + 9.5, p[1] + o.hgt / 2 + 0.5, 9.5, String(num), AG.visited[t.id] ? pal.ok : pal.accent); type(o); x += o.n; }
      if (sel) { ctx.fillStyle = pal.accentInk; ctx.textAlign = 'left'; ctx.fillText(o.txt, x, base); } else halo(o.txt, x, base, AG.visited[t.id] && !o.n ? pal.ok : pal.ink, pal.halo);
    };
    list.sort((a, b) => a.i.sel - b.i.sel).forEach(o => {
      const t = tags.get(o.t.id); if (!t) return; if (fade(t, dt)) go = true;
      t.old.forEach(q => paint(o, q.spot, q.dx, q.a)); if (t.on) { paint(o, t.spot, t.dx, t.a); shown.push({ id: o.t.id, hit: inBox(box(o, t.spot, t.dx), 5) }); }
    }); ctx.globalAlpha = 1; spacing('0px');

    /* город и водоёмы: место у подписи одно, поэтому она только проявляется и гаснет */
    GEO.forEach(gl => {
      const key = 'geo:' + gl.t, p = at(gl.x, gl.y); let t = tags.get(key); if (!p || p[0] < -160 || p[0] > W + 160 || p[1] < -40 || p[1] > H + 40) { tags.delete(key); return; }
      const sel = !!gl.id && state.sel === gl.id; ctx.font = (gl.town ? '500 11px ' : sel ? '600 12.5px ' : 'italic 12.5px ') + FONT; spacing(gl.town ? '1.4px' : '0.3px'); const txt = gl.town ? gl.t.toUpperCase() : gl.t, w = ctx.measureText(txt).width, b = [p[0] - w / 2 - 2, p[1] - 11, p[0] + w / 2 + 2, p[1] + 3];
      const held = t && t.on, m = held ? -HOLD : moving ? GAP : 0, ok = !hid.has(gl.id) && view.z >= (fav.has(gl.id) ? 0 : gl.minZ || 0) * (held ? 0.94 : 1) && (sel || (!clash(placed, grow(b, m)) && ((held && moving) || !clash(ui, grow(b, m))) && !(moving && !held && t && now - t.off < WAIT)));
      if (ok) { if (!t) tags.set(key, t = { on: false, old: [], a: 0, off: -1e9 }); seat(t, 0, 0); placed.push(b); if (gl.id) shown.push({ id: gl.id, hit: inBox(b, 10) }); } else drop(t, now);
      if (!t) { spacing('0px'); return; } if (fade(t, dt)) go = true;
      (t.on ? [t] : t.old).forEach(q => { ctx.globalAlpha = q.a; halo(txt, p[0] - w / 2, p[1], sel ? pal.accent : pal.muted, pal.halo); }); ctx.globalAlpha = 1; spacing('0px');
    });
    if (drawPins(P, placed, B)) go = true; drawMe(); if (go) retext();
  }

  /* ---------- детали храма: пункты «Что смотреть» ----------
     Видны, когда место занимает почти весь экран, а если ты рядом по геопозиции или отметке — и при меньшем увеличении.
     Номера те же, что в карточке. Барельефы — линии по ходу обхода, пунктирный кружок — место примерное.
     Важность видна сразу. Главное — сплошной кружок в кольце, его метка и название встают первыми. Стоит посмотреть — тонкий контур. Что можно пропустить — мелкое и серое,
     встаёт последним и только на свободное место. Менее важное прячется под более важным и выходит, когда карту приблизят.
     LV: r — радиус метки, px и w — кегль и жирность номера, dot — радиус у второй и следующих частей пункта, nm и nw — кегль и жирность названия, way — толщина линии рельефа. */
  const LV = { 1: { r: 10.2, px: 10, w: 600, dot: 7.6, nm: 11, nw: 500, way: 3.2 }, 2: { r: 8.2, px: 9.5, w: 500, dot: 6.6, nm: 10.5, nw: 400, way: 2.2 }, 3: { r: 6.8, px: 8.5, w: 400, dot: 5.8, nm: 10, nw: 400, way: 1.4 } }, SEL = 11.5;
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
      list.push({ n, p, parts, v: AG.lv(p) });
    });
    const at = m && m.at ? m.at : [X(t.lon), Y(t.lat)], body = m && !m.flat && !t.geo ? m.size : 0; let mid = at, size = Math.max(40, body), all = 0;
    if (list.length) {
      const c = [0, 1].map(k => med(list.map(o => o.parts[0].m[k]))), far = list.map(o => Math.hypot(o.parts[0].m[0] - c[0], o.parts[0].m[1] - c[1])).sort((x, y) => x - y), span = Math.max(b[2] - b[0], b[3] - b[1]), most = 2 * far[Math.floor((list.length - 1) * 0.65)], core = t.geo ? span : Math.min(250, most); if (most > 600) all = span;
      if (core > size) { size = core; mid = t.geo ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : c; }
    }
    const r = body / 2, pad = Math.max(14, size * 0.18), box = [Math.min(b[0], at[0] - r) - pad, Math.min(b[1], at[1] - r) - pad, Math.max(b[2], at[0] + r) + pad, Math.max(b[3], at[1] + r) + pad], d = { id, t, list, at, size, mid, box, all, roofs: false };   /* all — размах места, разбросанного на километры: по просьбе показываем его целиком */
    DET.set(id, d); return d;
  }
  /* высоты крыш под метками; модель для этого собирается один раз, поэтому только перед первым показом */
  function roofs(d) {
    if (d.roofs || !is3()) return; d.roofs = true; const P = [], own = [];
    d.list.forEach(o => o.parts.forEach(q => { const g = q.q.g, n = P.length; if (g.length === 2) P.push(q.m); else for (let i = 2; i < g.length; i += 2) { const k = Math.max(1, Math.ceil(Math.hypot(g[i] - g[i - 2], g[i + 1] - g[i - 1]) / 6)); for (let j = i > 2 ? 1 : 0; j <= k; j++) P.push([g[i - 2] + (g[i] - g[i - 2]) * j / k, g[i - 1] + (g[i + 1] - g[i - 1]) * j / k]); } own.push([q, n, P.length]); }));
    const Z = scene.heights(d.id, P); own.forEach(w => { const z = Z.slice(w[1], w[2]); w[0].h = [med(z.map(v => v[0])), med(z.map(v => v[1]))]; w[0].way = P.slice(w[1], w[2]); });
  }
  const side = () => Math.min(W, H);
  /* места, у которых я стою: внутри или не дальше 60 м от детали; для города и водоёмов «внутри» не считается, они слишком велики */
  let atPos = null, atIds = new Set();
  function hereIds() {
    const p = AG.pos(); if (p === atPos) return atIds; atPos = p; const c = p && AG.currentTemple();
    return (atIds = new Set(!p || AG.farFromPark() ? [] : (p.src === 'gps' ? AG.nearPts(p, 60).map(q => q.id) : []).concat(c && !c.geo ? [c.id] : [])));
  }
  const need = (d, near) => side() * 0.6 / d.size * (near ? 0.36 : d.t.geo ? 0.45 : 1), wideZ = d => side() * 0.27 / d.all;
  /* чьи детали показывать: самое тесное место, которое заняло экран; у города и водоёмов — только если их попросили или я стою у их детали */
  function whose() {
    const f = free(), y = (f.y0 + f.y1) / 2, low = ground(W / 2, y), near = hereIds(), want = state.pt ? state.pt.id : state.det; let best = null;
    T.forEach(t => {
      if (hid.has(t.id)) return; const d = det(t.id), mine = want === t.id, by = near.has(t.id), up = is3() ? scene.lift(t.id, view.z) : 0, c = up ? ground(W / 2, y, null, up) : low; if (!d.list.length || (t.geo && !mine && !by) || c[0] < d.box[0] || c[0] > d.box[2] || c[1] < d.box[1] || c[1] > d.box[3]) return;
      const z = mine && d.all ? wideZ(d) : t.geo && !mine ? need({ size: 250, t }, true) : need(d, by), a = smooth(z * 0.92, z * 1.06, view.z); if (a <= 0) return;
      const rank = (mine ? -1e6 : 0) + d.size; if (!best || rank < best.rank) best = { d, a, rank, mine };
    });
    return best;
  }
  const smooth = (a, b, v) => { const t = cl((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const nums = s => (s.length === 1 ? String(s[0]) : s[s.length - 1] - s[0] === s.length - 1 && s.length > 2 ? s[0] + '–' + s[s.length - 1] : s.length < 4 ? s.join('·') : s[0] + '…' + s[s.length - 1]);
  /* место метки: p — { ns — номера пунктов, i — часть пункта, v — важность, x, y } */
  const textOf = p => nums(p.ns.map(n => n + 1)), half = p => { const s = LV[p.v]; return p.i ? s.dot : Math.max(s.r, s.r * 0.45 + s.px * 0.31 * textOf(p).length); };
  const boxOf = p => { const w = half(p) + 1, r = (p.i ? LV[p.v].dot : LV[p.v].r) + 1; return [p.x - w, p.y - r, p.x + w, p.y + r]; };
  /* Метки помнят себя, как подписи храмов: ключ → то же, что в tags, и чья это метка: kind — вид, id — место, ns — номера пунктов, i — часть пункта, v — важность, k — насколько проявлено место.
     Появляются и гаснут плавно; слипшиеся расходятся позже, чем сошлись; название в движении остаётся на своей стороне метки. */
  const notes = new Map();
  function note(key, spot, now, who, dx) { let t = notes.get(key); if (!t) notes.set(key, t = { on: false, old: [], a: 0, off: -1e9 }); seat(t, spot, dx || 0); return Object.assign(t, who, { seen: now }); }
  /* раскладка: at(x, y, d, высоты) → точка экрана. Места меток сразу занимаем, чтобы на них не легли названия храмов. low — то, что встанет последним: можно пропустить и вторые части пунктов */
  function layPins(at, placed, B) {
    const L = whose(), sel = state.pt, now = B.now, out = { at, d: L && L.d, k: L ? L.a : 0, pins: [], low: [], sel: null, bars: new Set() };
    const put = (d, q) => { const s = at(q.m[0], q.m[1], d, q.h); return s && s[0] > -60 && s[0] < W + 60 && s[1] > -40 && s[1] < H + 40 ? s : null; };
    if (sel) {
      const d = det(sel.id), o = d.list.find(v => v.n === sel.n); roofs(d);
      if (o) { out.sel = { d, o, at: o.parts.map(q => put(d, q)) }; out.sel.at.forEach((s, i) => { if (!s) return; const r = i ? 8 : SEL + 1, l = reach(o.parts[i].q, s); placed.push([s[0] - r, s[1] - r, s[0] + r, s[1] + r]); if (l) placed.push([Math.min(l[0][0], l[1][0]) - 4, Math.min(l[0][1], l[1][1]) - 4, Math.max(l[0][0], l[1][0]) + 4, Math.max(l[0][1], l[1][1]) + 4]); }); }
    }
    if (!L) return out;
    roofs(L.d); const id = L.d.id, k = L.a, P = [], kin = {}, first = out.sel && out.sel.at[0]; note('way:' + id, 0, now, { kind: 'way', id, k });
    L.d.list.forEach(o => {
      if ((sel && sel.id === id && sel.n === o.n) || (o.p.o && !L.mine)) return;   /* пункт города, который сам отдельное место, нумеруем только по просьбе */
      o.parts.forEach((q, i) => { const s = put(L.d, q); if (s && !(first && Math.hypot(s[0] - first[0], s[1] - first[1]) < SEL + 2)) (i ? out.low : P).push({ ns: [o.n], i, v: o.v, x: s[0], y: s[1], a: q.q.a, o, m: q.m }); });   /* из-под выбранной метки соседние не выглядывают */
    });
    notes.forEach((t, key) => { if (t.on && t.kind === 'pin' && t.id === id) t.ns.forEach(n => { kin[n] = key; }); });
    /* слипаются метки одной важности, которым тесно, — в «8–11», нажатие приближает к ним. Стоящие в одной точке не разойдутся никогда, поэтому они вместе при любой важности: вид и название — от главной */
    const join = (a, b) => { const n = a.ns.length, m = b.ns.length; return { ns: a.ns.concat(b.ns).sort((x, y) => x - y), i: 0, v: Math.min(a.v, b.v), x: (a.x * n + b.x * m) / (n + m), y: (a.y * n + b.y * m) / (n + m), a: a.a && b.a, o: a.v === b.v ? null : (a.v < b.v ? a : b).o, m: a.m }; };
    const merge = (Q, near) => { for (let i = 0; i < Q.length; i++) for (let j = i + 1; j < Q.length; j++) if (near(Q[i], Q[j])) { Q[i] = join(Q[i], Q[j]); Q.splice(j, 1); i = -1; break; } return Q; };
    const tight = (a, b) => { const own = kin[a.ns[0]] && a.ns.concat(b.ns).every(n => kin[n] === kin[a.ns[0]]) ? 1.35 : 1; return Math.abs(a.x - b.x) <= (half(a) + half(b)) * own && Math.abs(a.y - b.y) <= (2 * LV[a.v].r - 1) * own; };
    const set = p => { placed.push(p.b = boxOf(p)); out.pins.push(p); note('pin:' + id + ':' + p.ns.join(), 0, now, { kind: 'pin', id, ns: p.ns, i: 0, v: p.v, k, txt: textOf(p), dash: p.a }); };
    merge(P, (a, b) => Math.hypot(a.m[0] - b.m[0], a.m[1] - b.m[1]) * ZMAX < 24); out.low.push(...P.filter(p => p.v === 3));
    merge(P.filter(p => p.v === 1), tight).forEach(set);
    const top = out.pins.map(p => p.b), room = p => { const on = p.ns.every(n => kin[n]), t = notes.get('pin:' + id + ':' + p.ns.join()); return !clash(top, grow(boxOf(p), on ? -HOLD : B.moving ? GAP : 0)) && (on || !B.moving || !t || now - t.off > WAIT); };
    let Q = P.filter(p => p.v === 2 && room(p)), C;
    for (;;) {                                       /* слипшиеся съехали на главную метку — убираем из них ближнюю к ней */
      C = merge(Q.slice(), tight); const bad = C.find(p => p.ns.length > 1 && !room(p)), b = bad && top.find(b => clash([b], grow(boxOf(bad), GAP))); if (!b) break;
      const far = p => Math.hypot(p.x - (b[0] + b[2]) / 2, p.y - (b[1] + b[3]) / 2), out1 = Q.filter(p => bad.ns.includes(p.ns[0])).sort((x, y) => far(x) - far(y))[0]; Q = Q.filter(p => p !== out1);
    }
    C.forEach(set);
    /* линии рельефов: названия храмов на них не ложатся, а меткам и названиям деталей они не мешают */
    L.d.list.forEach(o => o.parts.forEach(q => { const p = q.L && trail(at, L.d, q); if (p) for (let i = 1; i < p.length; i++) { const [x, y] = p[i - 1], dx = p[i][0] - x, dy = p[i][1] - y, n = Math.min(200, Math.ceil(Math.hypot(dx, dy) / 12)); for (let j = 0; j <= n; j++) { const u = x + dx * j / (n || 1), v = y + dy * j / (n || 1); if (u > -200 && u < W + 200 && v > -40 && v < H + 40) out.bars.add([u - 4, v - 4, u + 4, v + 4]); } } }));
    placed.push(...out.bars); return out;
  }
  /* что можно пропустить и вторые части пунктов: только там, где после более важного осталось место */
  function layLow(P, v, placed, B) {
    const id = P.d.id; P.low.filter(p => p.v === v).sort((a, b) => a.i - b.i || a.ns[0] - b.ns[0]).forEach(p => {
      const key = (p.i ? 'dot:' : 'pin:') + id + ':' + p.ns.join() + (p.i ? ':' + p.i : ''), t = notes.get(key), stay = t && t.on, b = boxOf(p); if (clash(placed, grow(b, stay ? -HOLD : B.moving ? GAP : 0)) || (B.moving && !stay && t && B.now - t.off < WAIT)) return;
      placed.push(p.b = b); note(key, 0, B.now, { kind: p.i ? 'dot' : 'pin', id, ns: p.ns, i: p.i, v: p.v, k: P.k, txt: textOf(p), dash: p.a });
    });
  }
  /* линия пункта на экране; если часть её за камерой — ничего */
  function trail(at, d, q) { const w = q.way || [...Array(q.q.g.length / 2)].map((_, i) => [q.q.g[2 * i], q.q.g[2 * i + 1]]), p = w.map(v => at(v[0], v[1], d, q.h)); return p.every(Boolean) ? p : null; }
  const nameFont = v => { ctx.font = LV[v].nw + ' ' + LV[v].nm + 'px ' + FONT; spacing('0px'); }, wraps = new Map();
  function wrap(txt, v) {                            /* название в одну-две строки */
    const key = v + txt, most = LV[v].nm * 10.8; let r = wraps.get(key); if (r) return r; nameFont(v); const L = ['']; txt.split(' ').forEach(w => { const k = L.length - 1, s = L[k] ? L[k] + ' ' + w : w; if (L[k] && ctx.measureText(s).width > most) L.push(w); else L[k] = s; });
    if (L.length > 2) { L.length = 2; L[1] = L[1].replace(/[\s,:;.—-]+$/, '') + '…'; } const ws = L.map(s => ctx.measureText(s).width); r = { L, ws, v, w: Math.max(...ws), h: LV[v].nm + 1.5 }; wraps.set(key, r); return r;
  }
  function drawWay(at, d, q, v, on) {
    const p = q.L ? trail(at, d, q) : null, w = on ? 4.6 : LV[v].way; if (!p) return;
    ctx.lineJoin = ctx.lineCap = 'round'; const go = () => { ctx.beginPath(); p.forEach((s, i) => (i ? ctx.lineTo(s[0], s[1]) : ctx.moveTo(s[0], s[1]))); };
    go(); ctx.lineWidth = w + 2.4; ctx.strokeStyle = pal.halo; ctx.stroke(); go(); ctx.lineWidth = w; ctx.strokeStyle = v === 3 && !on ? pal.muted : pal.accent; if (q.q.a) ctx.setLineDash([6, 6]); ctx.stroke(); ctx.setLineDash([]); if (w < 3) return;
    /* стрелки: в какую сторону идти вдоль рельефа */
    let run = 0, next = 16; ctx.lineWidth = 1.3; ctx.strokeStyle = pal.surface;
    for (let i = 1; i < p.length; i++) {
      const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1], l = Math.hypot(dx, dy); if (l < 0.5) continue; const u = dx / l, g = dy / l, r = on ? 2.4 : 1.8;
      while (next <= run + l) { const t = next - run, x = p[i - 1][0] + u * t, y = p[i - 1][1] + g * t; ctx.beginPath(); ctx.moveTo(x - u * r - g * r, y - g * r + u * r); ctx.lineTo(x + u * r * 0.5, y + g * r * 0.5); ctx.lineTo(x - u * r + g * r, y - g * r - u * r); ctx.stroke(); next += 26; } run += l;
    }
  }
  /* место названия у метки: справа, слева, снизу, сверху, потом по углам */
  const SPOTS = [0, 1, 2, 3, 8, 9, 10, 11];
  function nameBox(k, x, y, s) {
    const hh = k.L.length * k.h, g = LV[k.v].r + 4.5, e = g * 0.66, a = s < 2 ? x + (s ? -g - k.w : g) : s < 4 ? x - k.w / 2 : x + (s % 2 ? -e - k.w : e), b = s < 2 ? y - hh / 2 : s === 2 ? y + g - 1 : s === 3 ? y - g - hh + 1 : s < 10 ? y - e - hh : y + e;
    return [a - 3, b + 1, a + k.w + 3, b + hh];
  }
  /* названия — меткам списка pins, начиная с главных и ближних; новое встаёт там, где не потеснит уже стоящих, не прижмётся к чужой метке и не ляжет на линию рельефа */
  function nameThem(P, pins, placed, B) {
    const id = P.d.id, { now, moving, ui } = B, near = hereIds().has(id) && AG.pos().src === 'gps' ? new Map(AG.nearPts(AG.pos(), 5000, id).map((q, i) => [q.n, i])) : null, way = p => (near.has(p.o.n) ? near.get(p.o.n) : 99), order = p => (near ? (way(p) < 2 ? 0 : p.v) * 100 + way(p) : p.v * 100 + p.o.n);
    const list = pins.filter(p => p.o && !p.o.p.o).sort((a, b) => order(a) - order(b)).map(p => { const key = 'name:' + id + ':' + p.o.n, t = notes.get(key), k = wrap(p.o.p.t, p.v); return { p, k, key, t, b: t && t.on ? nameBox(k, p.x, p.y, t.spot) : null }; });
    const later = new Set(list.filter(o => o.b)), bars = [...P.bars], dots = P.pins.concat(P.low).map(p => ({ p, b: grow(p.b || boxOf(p), 5) }));
    list.forEach(o => {
      later.delete(o); const t = o.t, stay = t && t.on, box = s => nameBox(o.k, o.p.x, o.p.y, s), rest = placed.filter(b => b !== o.p.b); let s = -1;
      const fits = (s, m, under) => { const b = box(s), c = grow(b, m); return (under || (b[0] >= 4 && b[2] <= W - 4 && !clash(ui, c))) && !clash(rest, c); };
      if (stay && fits(t.spot, -HOLD, moving)) s = t.spot;
      else if (!moving || !t || (!stay && now - t.off > WAIT)) for (const soft of [2, 1, 0]) if (!(s >= 0)) s = SPOTS.find(v => fits(v, moving ? GAP : 1) && !(soft && [...later].some(q => clash([q.b], box(v)))) && !(soft > 1 && (clash(bars, box(v)) || dots.some(q => q.p !== o.p && clash([q.b], box(v))))));
      if (s >= 0) { placed.push(box(s)); note(o.key, s, now, { kind: 'name', id, ns: [o.p.o.n], i: 0, v: o.p.v, at: o.p.ns, k: P.k, txt: o.p.o.p.t }); }
    });
  }
  /* плашка с названием выбранной детали: там, где закроет меньше соседних меток; рисуется последней */
  function plate(S, r, placed, B) {
    const [x, y] = S.at[0], key = 'plate:' + S.d.id + ':' + S.o.n, g = r + 5, low = H - (docked() ? lift : 12); let txt = S.o.p.t; ctx.font = '500 11.5px ' + FONT; spacing('0px'); let w = ctx.measureText(txt).width;
    if (w > W - 90) { const c = txt.lastIndexOf(' ', Math.floor(txt.length * (W - 100) / w)); txt = txt.slice(0, c > 0 ? c : 24) + '…'; w = ctx.measureText(txt).width; }
    /* у края экрана плашка снизу и сверху сдвигается, чтобы читалась целиком; в движении сдвиг прежний */
    const t = notes.get(key), left = x - w / 2, off = B.moving ? (t && t.on ? t.to : 0) : cl(left, 12, Math.max(12, W - 12 - w)) - left, at = [[left, y + g + 3], [left, y - g - 16], [x + g + 5, y - 6], [x - g - 5 - w, y - 6]], box = (i, dx) => [at[i][0] + dx - 6, at[i][1] - 3.5, at[i][0] + dx + w + 6, at[i][1] + 15.5], shift = i => (i < 2 ? off : 0);
    const cost = at.map((_, i) => { const b = box(i, shift(i)); return placed.reduce((n, a) => n + (clash([a], b) ? 1 : 0), i * 0.1) + (b[0] < 4 || b[2] > W - 4 || b[1] < 4 || b[3] > low || clash(B.ui, b) ? 50 : 0); }); let s = cost.indexOf(Math.min(...cost)); if (t && t.on && (B.moving || cost[t.spot] < cost[s] + 0.5)) s = t.spot;
    placed.push(box(s, shift(s))); note(key, s, B.now, { kind: 'plate', id: S.d.id, ns: [S.o.n], k: 1 }, shift(s));
    return () => { const n = notes.get(key); (n.on ? [n] : []).concat(n.old).forEach(q => { const b = box(q.spot, q.dx); ctx.globalAlpha = q.a; ctx.font = '500 11.5px ' + FONT; spacing('0px'); ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(b[0], b[1], b[2] - b[0], b[3] - b[1], 6); else ctx.rect(b[0], b[1], b[2] - b[0], b[3] - b[1]); ctx.fillStyle = pal.accent; ctx.fill(); ctx.fillStyle = pal.accentInk; ctx.textAlign = 'left'; ctx.fillText(txt, b[0] + 6, b[1] + 13.3); }); ctx.globalAlpha = 1; };
  }
  /* метка детали. Главное — сплошной кружок в кольце, остальное — контур; пунктир — место примерное */
  function mark(x, y, t) {
    const s = LV[t.v], r = t.kind === 'dot' ? s.dot : s.r, ink = t.v === 3 ? pal.muted : pal.accent; ctx.font = s.w + ' ' + (t.kind === 'dot' ? s.px - 1 : s.px) + 'px ' + FONT; spacing('0px');
    const w = Math.max(r, ctx.measureText(t.txt).width / 2 + r * 0.45); pill(x, y, w, r); ctx.lineWidth = 3.4; ctx.strokeStyle = pal.halo; ctx.stroke(); ctx.fillStyle = pal.surface; ctx.fill();
    ctx.lineWidth = t.v === 3 ? 0.9 : 1.2; ctx.strokeStyle = ink; if (t.dash) ctx.setLineDash([2.6, 2.3]); ctx.stroke(); ctx.setLineDash([]); if (t.v === 1) { pill(x, y, w - 2, r - 2); ctx.fillStyle = ink; ctx.fill(); }
    digits(t.txt, x, y, t.v === 1 ? pal.accentInk : ink); return [x - w, y - r, x + w, y + r];
  }
  /* рисуем метки; true — проявление ещё идёт, нужен следующий кадр */
  function drawPins(P, placed, B) {
    placed = placed.filter(b => !P.bars.has(b));
    const S = P.sel, first = S && S.at[0], tag = first ? plate(S, SEL, placed, B) : null, by = { way: [], dot: [], pin: [], name: [] }; let go = false;
    if (P.d) { [1, 2, 3].forEach(v => { nameThem(P, P.pins.filter(p => p.v === v), placed, B); layLow(P, v, placed, B); }); if (view.z > need(P.d, false) * 1.5) nameThem(P, P.low.filter(p => p.b && !p.i), placed, B); }
    notes.forEach((t, key) => { if (t.seen !== B.now) drop(t, B.now); if (fade(t, B.dt)) go = true; if (!t.on && !t.old.length) { if (B.now - t.off > WAIT) notes.delete(key); } else if (by[t.kind]) by[t.kind].push(t); });
    /* где метка сейчас: гаснущие тоже едут вместе с храмом */
    const spot = t => { const d = det(t.id), p = (t.at || t.ns).map(n => d.list.find(o => o.n === n).parts[t.i]).map(q => P.at(q.m[0], q.m[1], d, q.h)); return p.every(Boolean) ? [p.reduce((a, q) => a + q[0], 0) / p.length, p.reduce((a, q) => a + q[1], 0) / p.length] : null; };
    const each = (t, f) => { const s = spot(t); if (s) (t.on ? [t] : []).concat(t.old).forEach(q => { ctx.globalAlpha = q.a * t.k; f(s, q.spot); }); return s; }, less = (a, b) => b.v - a.v;
    by.way.forEach(t => { const d = det(t.id); ctx.globalAlpha = (t.on ? t.a : t.old[0].a) * t.k; d.list.slice().sort(less).forEach(o => { if (!S || S.d !== d || S.o !== o) o.parts.forEach(q => drawWay(P.at, d, q, o.v)); }); });
    by.dot.sort(less).forEach(t => { let b; each(t, s => { b = mark(s[0], s[1], t); }); if (t.on && b) shown.push({ pt: [t.id, t.ns[0]], hit: inBox(b, 6) }); });
    by.pin.sort(less).forEach(t => {
      let r = 0; const c = each(t, s => { const b = mark(s[0], s[1], t); r = (b[2] - b[0] - b[3] + b[1]) / 2; }); if (!t.on || !c) return;
      shown.push({ [t.ns.length > 1 ? 'pts' : 'pt']: [t.id, t.ns.length > 1 ? t.ns : t.ns[0]], hit: (x, y) => { const d = Math.hypot(Math.max(0, Math.abs(x - c[0]) - r), y - c[1]); return d < 24 ? d / 100 : 9; }, xy: c });
    });
    by.name.sort(less).forEach(t => { const k = wrap(t.txt, t.v); let b; nameFont(t.v); each(t, (s, i) => { b = nameBox(k, s[0], s[1], i); k.L.forEach((v, j) => halo(v, b[0] + 3 + (k.w - k.ws[j]) * (i === 2 || i === 3 ? 0.5 : i % 2), b[1] + k.h * (j + 1) - 3.6, t.v === 3 ? pal.muted : pal.ink, pal.halo, 3)); if (t.on && i === t.spot) { const q = b; shown.push({ pt: [t.id, t.ns[0]], hit: inBox(q, 2) }); } }); });
    ctx.globalAlpha = 1; if (!S) return go;
    S.o.parts.forEach(q => drawWay(P.at, S.d, q, S.o.v, true));
    S.at.forEach((s, i) => { if (s) look(S.o.parts[i].q, s); });
    S.at.forEach((s, i) => { if (s && i) shown.push({ pt: [S.d.id, S.o.n], hit: inBox(badge(s[0], s[1], 7.5, String(S.o.n + 1), pal.accent, 9), 6) }); });
    if (first) { const b = badge(first[0], first[1], SEL, String(S.o.n + 1), pal.accent, 12); shown.push({ pt: [S.d.id, S.o.n], hit: inBox(b, 8), xy: first }); tag(); }
    return go;
  }
  /* куда смотреть: от точки обзора — луч, к стене — стрелка с той стороны, где стоит зритель */
  function ray(q) { const az = q.v != null ? q.v : q.f; if (az == null) return null; const a = (az - (is3() ? view.rot : 0)) * Math.PI / 180, fy = is3() ? Math.cos(view.tilt * Math.PI / 180) : 1; return (s, r, b) => [s[0] + Math.sin(a + (b || 0)) * r, s[1] - Math.cos(a + (b || 0)) * r * fy]; }
  const reach = (q, s) => { const on = ray(q); return on && (q.v != null ? [s, on(s, 58)] : [on(s, 46), on(s, 20)]); };
  function look(q, s) {
    const on = ray(q); if (!on) return;
    if (q.v != null) { ctx.beginPath(); ctx.moveTo(s[0], s[1]); for (let i = -6; i <= 6; i++) { const p = on(s, 58, i / 6 * 0.42); ctx.lineTo(p[0], p[1]); } ctx.closePath(); ctx.fillStyle = pal.accent; ctx.globalAlpha = 0.3; ctx.fill(); ctx.globalAlpha = 1; return; }
    const [A, B] = reach(q, s), l = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, u = (B[0] - A[0]) / l, v = (B[1] - A[1]) / l; ctx.lineCap = ctx.lineJoin = 'round';
    [[5, pal.halo], [2.4, pal.accent]].forEach(k => { ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.moveTo(B[0] - u * 7 - v * 6, B[1] - v * 7 + u * 6); ctx.lineTo(B[0], B[1]); ctx.lineTo(B[0] - u * 7 + v * 6, B[1] - v * 7 - u * 6); ctx.lineWidth = k[0]; ctx.strokeStyle = k[1]; ctx.stroke(); });
  }
  /* строка над картой: чьи метки видны и что значат их знаки, а рядом с деталью — какая ближе всех */
  let chipKey = '', chipGo = null;
  function paintChip() {
    const e = $('#ptchip'), p = AG.pos(), n = p && p.src === 'gps' && !AG.farFromPark() ? AG.nearPts(p, Math.max(35, Math.min(60, p.acc || 0)))[0] : null, L = n ? null : whose(), on = n && !(state.pt && state.pt.id === n.id && state.pt.n === n.n) ? n : null;
    const key = on ? 'n' + n.id + n.n + AG.fmtNear(n.d, p.acc) : L && !state.pt ? 'd' + L.d.id : ''; if (key === chipKey) return; chipKey = key; e.hidden = !key; e.textContent = ''; e.classList.toggle('two', !on); if (!key) return;
    if (on) { const far = AG.fmtNear(n.d, p.acc); e.append('Рядом: ', h('b', { text: n.pt.t }), far === 'рядом' ? '' : ' · ' + far); chipGo = () => showPt(n.id, n.n); }
    else { e.append(h('b', { text: label(L.d.t) }), AG.legend(L.d.list.map(o => o.p)) || 'что смотреть: ' + L.d.list.length); chipGo = () => AG.openTemple(L.d.id, 0); }
  }

  /* ---------- выбор и подсветка ---------- */
  const spotOf = id => { const m = AG.models && AG.models.M[id], t = byId[id]; return m && m.at ? { x: m.at[0], y: m.at[1], size: Math.max(m.size, m.h * 1.6), flat: m.flat } : { x: X(t.lon), y: Y(t.lat), size: Math.max(t.r || 100, 100) * 2.2, flat: true }; };
  /* вид на одно место: модель в середине свободного поля */
  function viewOf(id) {
    const s = spotOf(id), t = byId[id], v = Object.assign({}, view), f = free();
    v.z = cl(W * (s.flat ? 0.8 : 0.46) / s.size, 0.05, 2.4); if (is3() && v.tilt < 20) v.tilt = TILT; if (!is3()) { v.z = Math.max(view.z, Math.min(1.2, W / (Math.max(t.r, 120) * 5))); v.cx = X(t.lon); v.cy = Y(t.lat); return v; }
    v.cx = s.x; v.cy = s.y; return aim(v, s.x, s.y, W / 2, (f.y0 + f.y1) / 2 + 14, scene.lift(id, v.z));
  }
  /* высота нижней карточки поднимает кнопки карты; описание длиннее отведённого места прокручивается внутри карточки */
  function raise(card) {
    if (!card.offsetHeight) return; const p = card.querySelector('p'); if (p) { card.classList.remove('long'); card.classList.toggle('long', p.scrollHeight > p.clientHeight + 4); }
    lift = card.offsetHeight + 13; $('#v-map').style.setProperty('--lift', lift + 'px');
  }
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
        h('div', { class: 'go' }, AG.star(id, 'btn'), det(id).list.length ? h('button', { class: 'btn', type: 'button', onclick: e => { e.stopPropagation(); showDetails(id); } }, 'Что смотреть · ' + det(id).list.length) : null,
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
    const pics = AG.pics.row(id, o.p.t, 'mini'), card = $('#mapcard'); card.textContent = ''; card.className = 'mapcard one v' + o.v + (pics ? ' pic' : ''); card.hidden = false; $('#v-map').classList.add('lifted');
    card.append(
      h('h3', null, h('i', { text: n + 1 }), h('span', { text: o.p.t })),
      h('div', { class: 'nav' }, step(-1), h('span', { text: (n + 1) + ' из ' + t.pts.length }), step(1), h('button', { class: 'ic', type: 'button', 'aria-label': 'Закрыть', onclick: e => { e.stopPropagation(); select(null); } }, h('span', { text: '×' }))),
      h('div', { class: 'meta' }, o.v === 1 ? [h('b', { text: 'Главное' }), ' · '] : o.v === 3 ? [h('b', { text: 'Можно пропустить' }), (o.p.y ? ': ' + o.p.y : '') + ' · '] : null, label(t) + (o.p.w ? ' · ' + o.p.w : '')), h('p', { text: o.p.d }), h('div', { class: 'fx', id: 'pt-fx' }), pics || '',
      h('button', { class: 'btn', type: 'button', onclick: e => { e.stopPropagation(); AG.openTemple(id, n); } }, 'Описание'));
    paintFx(); raise(card); card._open = () => AG.openTemple(id, n); card._step = q => go(i + q);
    if (W && how === 'fly') fly(ptView(id, o)); else if (W && how !== 'stay') keep(d, o);
    redraw();
  }
  /* подвинуть карту, чтобы деталь не пряталась под карточкой и за краем; если она далеко или карта мелкая — подлететь */
  function keep(d, o) {
    const s = ptAt(d, o, view), f = free(), x = s && cl(s[0], f.x0 + 26, f.x1 - 50), y = s && cl(s[1], f.y0 + 22, f.y1 - 30);
    if (!s || view.z < need(d, true) || Math.abs(x - s[0]) > W || Math.abs(y - s[1]) > H) fly(ptView(d.id, o)); else if (Math.hypot(x - s[0], y - s[1]) > 4) fly(aim(Object.assign({}, view), o.parts[0].m[0], o.parts[0].m[1], x, y, zOf(d, o)), 420);
  }
  const zOf = (d, o, z) => { roofs(d); return is3() ? scene.level(d.id, o.parts[0].m[0], o.parts[0].m[1], o.parts[0].h, z) : 0; };
  const ptAt = (d, o, v) => { const m = o.parts[0].m; return is3() ? GL.project(camOf(v), m[0], m[1], zOf(d, o, v.z)) : [W / 2 + (m[0] - v.cx) * v.z, H / 2 - (m[1] - v.cy) * v.z]; };
  /* вид на деталь: соседние метки не слипаются, барельеф виден целиком */
  function ptView(id, o) {
    const d = det(id), q = o.parts[0], v = Object.assign({}, view), f = free(), lo = need(d, false) * 1.12; if (is3()) v.tilt = Math.min(v.tilt < 20 ? TILT : v.tilt, 44);
    const gap = d.list.filter(k => k !== o).map(k => Math.hypot(k.parts[0].m[0] - q.m[0], k.parts[0].m[1] - q.m[1])).sort((a, b) => a - b)[1] || 1e3, z = Math.max(lo, W / 95); v.z = cl(36 / Math.max(gap, 0.5), z, Math.min(z * 1.8, ZMAX * 0.85)); if (q.L) v.z = Math.max(Math.min(v.z, W * 0.72 / q.L), Math.min(lo, 1)); v.cx = q.m[0]; v.cy = q.m[1]; return aim(v, q.m[0], q.m[1], W / 2, (f.y0 + f.y1) / 2, zOf(d, o, v.z));
  }
  /* всё место целиком, с метками. Если главное оказалось за краем или под кнопками, сдвигаемся к нему и отъезжаем, но не дальше масштаба, на котором метки гаснут:
     пробуем каждый главный пункт вместе с ближайшими и берём кадр, где главного видно больше, а из равных — самый крупный */
  function detView(id) {
    const d = det(id), f = free(), y = (f.y0 + f.y1) / 2, v = Object.assign({}, view), up = z => (is3() ? scene.lift(id, z) : 0); if (is3()) v.tilt = Math.min(v.tilt < 20 ? TILT : v.tilt, 44); if (d.t.geo || d.all) return frameBox(d.box, 1.15, { tilt: v.tilt }, id);
    v.z = cl(side() * 0.86 / d.size, 0.05, ZMAX * 0.7); v.cx = d.mid[0]; v.cy = d.mid[1]; aim(v, d.mid[0], d.mid[1], W / 2, y, up(v.z));
    const main = d.list.filter(o => o.v === 1), col = H - low() - column() - 12, under = s => (s[0] > W - 72 && s[1] > col ? s[1] - col : 0);
    const seen = w => main.map(o => ptAt(d, o, w)).filter(s => s && s[0] > 20 && s[0] < W - 20 && s[1] > f.y0 + 14 && s[1] < f.y1), count = w => seen(w).filter(s => !under(s)).length; let best = v, most = count(v);
    if (most < main.length) main.forEach(a => {
      const way = o => Math.hypot(o.parts[0].m[0] - a.parts[0].m[0], o.parts[0].m[1] - a.parts[0].m[1]), Q = main.slice().sort((p, q) => way(p) - way(q));
      for (let k = Q.length; k; k--) {
        const q = Q.slice(0, k).map(o => o.parts[0].m).concat([d.at]), xs = q.map(p => p[0]), ys = q.map(p => p[1]), w = frameBox([Math.min(...xs) - 5, Math.min(...ys) - 5, Math.max(...xs) + 5, Math.max(...ys) + 5], 1.06, { tilt: v.tilt }, id), g = ground(W / 2, y, w, up(w.z));
        w.z = cl(w.z, need(d, false) * 1.08, v.z); aim(w, g[0], g[1], W / 2, y, up(w.z)); const dy = Math.max(0, ...seen(w).map(under)); if (dy) aim(w, g[0], g[1], W / 2, y - dy - 2, up(w.z));
        const n = count(w); if (n > most || (n === most && best !== v && w.z > best.z)) { best = w; most = n; }
      }
    });
    return best;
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
      around(state.king.temples.map(id => byId[id]).filter(t => is3() || onMap(t)));
    }
  }
  function around(ts) { if (ts.length) fit([Math.min(...ts.map(t => X(t.lon))) - 500, Math.min(...ts.map(t => Y(t.lat))) - 500, Math.max(...ts.map(t => X(t.lon))) + 500, Math.max(...ts.map(t => Y(t.lat))) + 500], 1.25); }
  /* оставили на карте только эти места, а на экране ни одного из них: показываем все, иначе карта выглядит пустой */
  function seek(ids) {
    let ts = ids.map(id => byId[id]); const f = free(); if (!W || !ts.length) return;
    if (!is3()) { const near = ts.filter(t => inside(t, BOUNDS)); if (near.length) ts = near; else if (scene) setLayer('3d', true); else return; }
    if (!ts.some(t => { const s = spotOf(t.id), p = is3() ? GL.project(camOf(view), s.x, s.y, 0) : [sx(s.x), sy(s.y)]; return p && p[0] > f.x0 && p[0] < f.x1 && p[1] > f.y0 && p[1] < f.y1; })) around(ts);
  }
  function showOn(id) {
    goMap(id); select(id, false); fly(viewOf(id));
  }
  function center(p, span) { fitted = true; if (!is3() && !inside(p, BOUNDS) && scene) setLayer('3d', true); const v = Object.assign({}, view, { cx: X(p.lon), cy: Y(p.lat) }); if (span && W) v.z = W / span; fly(v); }
  const inside = (p, b) => { const x = X(p.lon), y = Y(p.lat); return x > b[0] && x < b[2] && y > b[1] && y < b[3]; };
  function onMap(p) { return inside(p, scene ? WIDE : BOUNDS); }

  /* ---------- слой, компас, подсказка ---------- */
  function setLayer(l, quiet) {
    if (down && l === '3d') return revive(); if (l === layer || (l === '3d' && !scene)) return; const flat = l === 'plan';
    const swap = () => { layer = l; store.set('layer', l); paintLayer(); };
    if (flat && !quiet && !calm.matches) { fly({ rot: 0, tilt: 0 }, 420); const a = anim; anim = now => { const go = a(now); if (!go) { swap(); view.rot = view.tilt = 0; } return go; }; return; }
    swap(); if (flat) view.rot = view.tilt = 0; else if (quiet) Object.assign(view, { rot: ROT, tilt: TILT }); else fly({ rot: ROT, tilt: TILT }, 700); redraw();
  }
  function paintLayer() {
    const b = $('#z-layer'), on = is3(); b.hidden = !scene; b.textContent = on ? 'План' : '3D'; b.setAttribute('aria-label', on ? 'Показать плоский план' : 'Показать 3D-карту');
    $('#gl').hidden = !on; $('#z-north').hidden = !on;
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
    scene = stage(); if (!scene && layer === '3d') sink(); if (!is3()) view.rot = view.tilt = 0;
    cv.addEventListener('contextrestored', () => { pal = null; redraw(); }); AG.compass.on(drawMe);
    paintLayer(); gestures(); compass(); cardSwipe(); hint();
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
  const portrait = (id, canvas, o) => { if (!scene || !AG.models.M[id]) return false; let ok = false; try { ok = scene.portrait(id, canvas, Object.assign({ dark: isDark() }, o)); } catch (e) { AG.log('портрет', e); } if (ok && state.tab === 'map' && !state.open) redraw(); return ok; };

  Object.assign(AG.map, { init, resize, redraw, wake, saved, restore, select, seek, setKing, showOn, showPt, showDetails, onPos: paintFx, center, onMap, setRoute, routeText, setLayer, portrait, debug: () => ({ view, W, H, layer: is3() ? '3d' : 'plan', route: routeId, heads: () => heads(1e6), box: routeBox(), core: CORE, busy: !!anim, stats: scene ? scene.stats() : null, shown: shown.map(s => s.id || s.ids).filter(Boolean), pins: shown.map(s => s.pt || s.pts).filter(Boolean), at: shown.filter(s => s.xy).map(s => (s.pt || s.pts).concat(s.xy)), live: (l => l && { id: l.d.id, a: l.a })(whose()), chip: chipKey, down: !!down }) });
})();
