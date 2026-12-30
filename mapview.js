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
  const TILT = 52, ROT = -18;
  const view = { cx: 0, cy: 0, z: 0.03, rot: ROT, tilt: TILT };
  const cl = (v, a, b) => Math.max(a, Math.min(b, v));
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  let W = 0, H = 0, dpr = 1, raf = 0, inited = false, fitted = false, pal = null, forestPat = null, scene = null, layer = store.get('layer', '3d'), anim = null, lift = 108;   /* lift — сколько места снизу занимает карточка */
  const is3 = () => layer === '3d' && !!scene;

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
    v.z = cl(v.z, zmin, is3() ? 7 : 5); v.cx = cl(v.cx, b[0], b[2]); v.cy = cl(v.cy, b[1], b[3]);
    v.tilt = cl(v.tilt, 0, 66); v.rot = ((v.rot + 180) % 360 + 360) % 360 - 180; return v;
  }
  /* свободное от кнопок и карточки поле экрана */
  const free = () => ({ x0: 26, x1: W - 26, y0: 92, y1: H - (state.sel ? lift + 10 : 44) });
  /* вид, в котором прямоугольник b целиком помещается в свободное поле */
  function frameBox(b, pad, o) {
    const v = Object.assign({}, view, o); v.cx = (b[0] + b[2]) / 2; v.cy = (b[1] + b[3]) / 2; v.z = Math.min(W / (b[2] - b[0]), H / (b[3] - b[1])) / pad;
    if (!is3()) return clamp(v);
    const f = free(), w = (f.x1 - f.x0) / pad * 1.12, hh = (f.y1 - f.y0) / pad * 1.12;
    for (let k = 0; k < 7; k++) {
      const c = camOf(v), q = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(p => GL.project(c, p[0], p[1], 0) || [W / 2, H * 2]), x0 = Math.min(...q.map(p => p[0])), x1 = Math.max(...q.map(p => p[0])), y0 = Math.min(...q.map(p => p[1])), y1 = Math.max(...q.map(p => p[1]));
      v.z *= Math.min(w / (x1 - x0), hh / (y1 - y0)); aim(v, ...ground((x0 + x1) / 2, (y0 + y1) / 2, v), W / 2, (f.y0 + f.y1) / 2);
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
  let whole = true;                                 /* false — изменились только подписи, сцену под ними не пересчитываем */
  function redraw() { whole = true; if (!raf && inited) raf = requestAnimationFrame(tick); }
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

  function draw(w) {
    if (!W) return;
    if (!pal) palette();
    clamp();
    if (is3()) draw3(w); else drawPlan();
    const z = view.z, step = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].find(s => s * z >= 46) || 20000;
    $('#scale-bar').style.width = Math.round(step * z) + 'px';
    $('#scale-t').textContent = step < 1000 ? step + ' м' : (step / 1000) + ' км';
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
    routeId = id || ''; store.set('mapRoute', routeId);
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
  function badge(x, y, r, txt, color) {
    ctx.font = '600 11.5px ' + FONT; spacing('0px'); const w = Math.max(2 * r, ctx.measureText(txt).width + 12);
    ctx.beginPath(); if (w <= 2 * r + 0.5) ctx.arc(x, y, r, 0, 7); else { ctx.moveTo(x - w / 2 + r, y - r); ctx.arcTo(x + w / 2, y - r, x + w / 2, y + r, r); ctx.arcTo(x + w / 2, y + r, x - w / 2, y + r, r); ctx.arcTo(x - w / 2, y + r, x - w / 2, y - r, r); ctx.arcTo(x - w / 2, y - r, x + w / 2, y - r, r); ctx.closePath(); }
    ctx.fillStyle = color; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = pal.surface; ctx.stroke();
    ctx.fillStyle = pal.accentInk; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(txt, x, y + 0.5); ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    return [x - w / 2, y - r, x + w / 2, y + r];
  }
  function drawMarks() {
    const z = view.z, placed = [], stops = routeStops(), king = state.king;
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
    ctx.globalAlpha = 1; drawGeo(placed);
  }
  function halo(txt, x, y, color, back) { ctx.lineJoin = 'round'; ctx.textAlign = 'left'; ctx.lineWidth = 3.6; ctx.strokeStyle = back; ctx.strokeText(txt, x, y); ctx.fillStyle = color; ctx.fillText(txt, x, y); }
  function drawGeo(placed) {
    GEO.forEach(gl => {
      const p = [sx(gl.x), sy(gl.y)]; if (p[0] < -80 || p[0] > W + 80 || p[1] < -20 || p[1] > H + 20 || view.z < (gl.minZ || 0)) return;
      const sel = gl.id && state.sel === gl.id; ctx.font = (gl.town ? '500 11px ' : sel ? '600 12.5px ' : 'italic 12.5px ') + FONT; spacing(gl.town ? '1.4px' : '0.3px');
      const txt = gl.town ? gl.t.toUpperCase() : gl.t, w = ctx.measureText(txt).width, box = [p[0] - w / 2 - 2, p[1] - 11, p[0] + w / 2 + 2, p[1] + 3];
      if (clash(placed, box) && !sel) return; placed.push(box);
      halo(txt, p[0] - w / 2, p[1], sel ? pal.accent : pal.muted, pal.land); spacing('0px');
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
  function draw3(w) {
    if (!w && scene.cam) { prev = performance.now(); overlay(); return; }
    /* если телефон не успевает, в движении снижаем чёткость, в покое возвращаем */
    const now = performance.now(), gap = now - prev; prev = now; const full = Math.min(window.devicePixelRatio || 1, 2.5);
    if (gap < 400) { slow = slow * 0.85 + gap * 0.15; if (slow > 34 && quality > 0.45) { quality *= 0.8; slow = 20; if (quality < 0.6) scene.light(); } } else slow = Math.min(slow, 20);
    const q = still ? full : Math.max(1, full * quality);
    const busy = scene.draw(view, W, H, q, { dark: pal.dark, accent: pal.rgb, route: routeId, stops: routeStops(), sel: state.sel, king: state.king && state.king.temples });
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
  const PIN = [[0, 0], [0, -15], [0, 13], [1, 0], [-1, 0], [0, -27], [0, 25], [1, -14], [-1, -14], [1, 14], [-1, 14], [0, -40], [0, 38]];
  function drop(t, now) { if (!t || !t.on) return; t.on = false; t.off = now; if (t.a > 0) t.old.push({ spot: t.spot, dx: t.dx, a: t.a }); t.a = 0; }
  function seat(t, spot, dx) {
    if (t.on && t.spot % 4 === spot % 4) { t.spot = spot; t.to = dx; t.z = view.z; return; }
    if (t.on) drop(t, -1e9); const k = t.old.findIndex(o => o.spot % 4 === spot % 4), was = k < 0 ? null : t.old.splice(k, 1)[0];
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
    const now = performance.now(), dt = Math.min(64, now - texted), c = scene.cam, spotNow = [c.x, c.y, c.z, c.rot, c.tilt, W, H].join(); texted = now;
    if (where && spotNow !== where) moved = now; where = spotNow; const moving = !!anim || now - moved < REST; clearTimeout(settle); if (moving) settle = setTimeout(retext, REST + 10);
    /* места под кнопками, маршрутами и масштабом: новая подпись туда не встаёт, а едущая проходит под ними */
    const at = (x, y, z) => GL.project(c, x, y, z || 0), up = state.sel ? lift : 12, tall = $('#z-me').hidden ? 240 : 290, ui = [[0, 0, W, 48], [W - 56, H - up - tall, W, H - up], [0, H - up - 40, 250, H]], placed = [], bodies = [], loose = [], king = state.king;
    [$('#routeinfo'), $('#kingchip')].filter(e => !e.hidden).forEach(e => { const x = 12 + e.offsetLeft, y = 50 + e.offsetTop; ui.push([x - 6, y - 4, x + e.offsetWidth + 6, y + e.offsetHeight + 4]); });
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
      const held = t && t.on, m = held ? -HOLD : moving ? GAP : 0, ok = view.z >= (gl.minZ || 0) * (held ? 0.94 : 1) && (sel || (!clash(placed, grow(b, m)) && ((held && moving) || !clash(ui, grow(b, m))) && !(moving && !held && t && now - t.off < WAIT)));
      if (ok) { if (!t) tags.set(key, t = { on: false, old: [], a: 0, off: -1e9 }); seat(t, 0, 0); placed.push(b); if (gl.id) shown.push({ id: gl.id, hit: inBox(b, 10) }); } else drop(t, now);
      if (!t) { spacing('0px'); return; } if (fade(t, dt)) go = true;
      (t.on ? [t] : t.old).forEach(q => { ctx.globalAlpha = q.a; halo(txt, p[0] - w / 2, p[1], sel ? pal.accent : pal.muted, pal.halo); }); ctx.globalAlpha = 1; spacing('0px');
    });
    drawMe(); if (go) retext();
  }

  /* ---------- выбор и подсветка ---------- */
  const spotOf = id => { const m = AG.models && AG.models.M[id], t = byId[id]; return m && m.at ? { x: m.at[0], y: m.at[1], size: Math.max(m.size, m.h * 1.6), flat: m.flat } : { x: X(t.lon), y: Y(t.lat), size: Math.max(t.r || 100, 100) * 2.2, flat: true }; };
  /* вид на одно место: модель в середине свободного поля */
  function viewOf(id) {
    const s = spotOf(id), t = byId[id], v = Object.assign({}, view), f = free();
    v.z = cl(W * (s.flat ? 0.8 : 0.46) / s.size, 0.05, 2.4); if (is3() && v.tilt < 20) v.tilt = TILT; if (!is3()) { v.z = Math.max(view.z, Math.min(1.2, W / (Math.max(t.r, 120) * 5))); v.cx = X(t.lon); v.cy = Y(t.lat); return v; }
    v.cx = s.x; v.cy = s.y; return aim(v, s.x, s.y, W / 2, (f.y0 + f.y1) / 2 + 14, scene.lift(id, v.z));
  }
  function select(id, move) {
    state.sel = id || null;
    const card = $('#mapcard'); card.textContent = '';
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
        h('button', { class: 'btn primary', type: 'button', onclick: e => { e.stopPropagation(); AG.openTemple(id); } }, 'Описание'));
      if (card.offsetHeight) { lift = card.offsetHeight + 13; $('#v-map').style.setProperty('--lift', lift + 'px'); }
      card._open = () => AG.openTemple(id); card._step = d => go(si + d);
      if (move !== false && is3() && W) reveal(id);
    }
    redraw();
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
    const t = byId[id]; if (!inside(t, BOUNDS) && scene) setLayer('3d', true);
    fitted = true; AG.go('map'); select(id, false); fly(viewOf(id));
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
    $('#z-me').addEventListener('click', () => { const p = AG.pos(); if (p && onMap(p)) center(p, 900); });
    $('#z-layer').addEventListener('click', () => setLayer(is3() ? 'plan' : '3d'));
    $('#kingchip').addEventListener('click', () => setKing(null));
    window.addEventListener('resize', resize);
    const themed = () => { pal = null; redraw(); };
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', themed);
    new MutationObserver(themed).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    if (document.fonts && document.fonts.load) Promise.all([document.fonts.load('15px Forum'), document.fonts.load('500 12px "Golos Text"')]).then(redraw, () => {});
  }
  /* портрет храма для карточки; false — показать нечего */
  const portrait = (id, canvas, o) => { if (!scene || !AG.models.M[id]) return false; const ok = scene.portrait(id, canvas, Object.assign({ dark: isDark() }, o)); if (ok && state.tab === 'map' && !state.open) redraw(); return ok; };

  Object.assign(AG.map, { init, resize, redraw, select, setKing, showOn, center, onMap, setRoute, setLayer, portrait, debug: () => ({ view, W, H, layer: is3() ? '3d' : 'plan', box: routeBox(), core: CORE, busy: !!anim, stats: scene ? scene.stats() : null, shown: shown.map(s => s.id || s.ids) }) });
})();
