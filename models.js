/* Модели мест для 3D-карты: набор каменных деталей (башни, галереи, ярусы, лестницы) и сборка каждого храма из них.
   Планы прикинуты по контурам OpenStreetMap, высоты — по текстам карточек, где они названы, остальные на глаз; мелкие детали условные.
   Метры: x на восток, y на север, z вверх, ноль — середина святилища. Поля модели:
   at — где стоит (метры карты), rot — поворот против часовой в градусах, size — поперечник главной части, h — высота,
   core — главная часть (издали рисуется крупнее масштаба), site — окружение (только вблизи, в своём размере; при solo заменяет главную часть),
   also — где стоят такие же, reach — докуда тянется окружение, если дальше пяти поперечников (метры), flat — длинная группа, которую не увеличиваем (half — её полуразмеры для нажатия), hill — стоит на холме,
   card — модель только для карточки, pic — [x, y, радиус] крупного плана в карточке. */
(function () {
  'use strict';
  const AG = window.AG;
  const rgb = s => [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16));
  const SAND = rgb('DACCAC'), GREY = rgb('CEC6AF'), MOSS = rgb('C3C1A3'), LAT = rgb('BF9474'), BRICK = rgb('CC8869'), PINK = rgb('E0A28A'), DARK = rgb('6A5F4D'),
    GOLD = rgb('E0B75C'), WHITE = rgb('F2ECDF'), TILE = rgb('CF7748'), WOOD = rgb('93795B'), LEAF = rgb('7FA765'), LEAF2 = rgb('93B873'), BARK = rgb('A8987C'),
    WATER = rgb('7FBFCB'), GRASS = rgb('C3D3A6'), ROCK = rgb('A9A48F'), GLASS = rgb('9DB9BD');
  const DIR = [[1, 0], [0, 1], [-1, 0], [0, -1]];            /* восток, север, запад, юг */
  const PI2 = Math.PI * 2;

  /* ---------- планы (многоугольники против часовой стрелки) ---------- */
  const rect = (x, y, a, b) => [[x - a, y - b], [x + a, y - b], [x + a, y + b], [x - a, y + b]];
  function plus(x, y, r, a) {                                 /* квадрат с одним уступом на углу */
    const q = a * r; return [[q, -r], [q, -q], [r, -q], [r, q], [q, q], [q, r], [-q, r], [-q, q], [-r, q], [-r, -q], [-q, -q], [-q, -r]].map(p => [x + p[0], y + p[1]]);
  }
  function redent(x, y, r) {                                  /* два уступа: главные башни */
    const c = [[1, -0.52], [1, 0.52], [0.84, 0.52], [0.84, 0.84], [0.52, 0.84], [0.52, 1]], o = [];
    for (let k = 0; k < 4; k++) { const s = [0, 1, 0, -1][k], t = [1, 0, -1, 0][k]; for (let i = 1; i < 6; i++) o.push([x + r * (c[i][0] * t - c[i][1] * s), y + r * (c[i][0] * s + c[i][1] * t)]); }
    return o;
  }
  const oval = (x, y, a, b, n, f) => Array.from({ length: n }, (_, i) => { const t = (i + (f || 0)) / n * PI2; return [x + a * Math.cos(t), y + b * Math.sin(t)]; });

  function Kit() {
    const P = [], N = [], K = [], I = [];
    let tx = 0, ty = 0, tz = 0, cs = 1, sn = 0, seed = 7;
    const rnd = () => ((seed = seed * 16807 % 2147483647) / 2147483647);
    function put(p, nx, ny, nz, c, s) {
      P.push(p[0] * cs - p[1] * sn + tx, p[0] * sn + p[1] * cs + ty, p[2] + tz);
      if (s < 1) s = 1 - (1 - s) * 0.74; N.push(nx * cs - ny * sn, nx * sn + ny * cs, nz); K.push(c[0] * s, c[1] * s, c[2] * s);
    }
    /* четырёхугольник: s0 — яркость нижней кромки (a, b), s1 — верхней (c, d) */
    function quad(a, b, c, d, col, s0, s1) {
      const ux = c[0] - a[0], uy = c[1] - a[1], uz = c[2] - a[2], wx = d[0] - b[0], wy = d[1] - b[1], wz = d[2] - b[2];
      let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx; const l = Math.hypot(nx, ny, nz); if (l < 1e-7) return;
      nx /= l; ny /= l; nz /= l; const i = P.length / 3; if (s0 == null) s0 = 1; if (s1 == null) s1 = s0;
      put(a, nx, ny, nz, col, s0); put(b, nx, ny, nz, col, s0); put(c, nx, ny, nz, col, s1); put(d, nx, ny, nz, col, s1);
      I.push(i, i + 1, i + 2, i, i + 2, i + 3);
    }
    function fan(poly, z, col, s) {
      let cx = 0, cy = 0; poly.forEach(p => { cx += p[0] / poly.length; cy += p[1] / poly.length; });
      const i = P.length / 3; put([cx, cy, z], 0, 0, 1, col, s); poly.forEach(p => put([p[0], p[1], z], 0, 0, 1, col, s));
      for (let k = 0; k < poly.length; k++) I.push(i, i + 1 + k, i + 1 + (k + 1) % poly.length);
    }
    /* тело по сечениям: [[многоугольник, высота, яркость], …] снизу вверх */
    function loft(L, col, open) {
      for (let k = 0; k + 1 < L.length; k++) {
        const A = L[k], B = L[k + 1], n = A[0].length;
        for (let i = 0; i < n; i++) { const j = (i + 1) % n, a = A[0][i], b = A[0][j], c = B[0][j], d = B[0][i]; quad([a[0], a[1], A[1]], [b[0], b[1], A[1]], [c[0], c[1], B[1]], [d[0], d[1], B[1]], col, A[2], B[2]); }
      }
      const t = L[L.length - 1]; if (!open) fan(t[0], t[1], col, t[2]);
    }
    const box = (x, y, z, w, d, h, col, s) => loft([[rect(x, y, w / 2, d / 2), z, (s || 1) * 0.8], [rect(x, y, w / 2, d / 2), z + h, s || 1]], col);
    /* каменный ярус с профилем: полка, отступ, полка */
    function slab(x, y, z, w, d, h, col, m) {
      if (m == null) m = Math.min(0.5, h * 0.14); const a = w / 2, b = d / 2, R = q => rect(x, y, a - q, b - q);
      loft([[R(0), z, 0.72], [R(0), z + h * 0.16, 0.84], [R(m), z + h * 0.26, 0.76], [R(m), z + h * 0.74, 0.92], [R(0), z + h * 0.84, 0.98], [R(0), z + h, 1.05]], col);
    }
    /* ступенчатая пирамида: [[ширина, глубина, высота], …]; возвращает высоту верха */
    function pyr(x, y, z, T, col) { T.forEach(t => { slab(x, y, z, t[0], t[1], t[2], col); z += t[2]; }); return z; }
    /* лестница: от кромки (x, y) на высоте z1 вниз и наружу по стороне k до z0 */
    function stair(x, y, z0, z1, k, w, run, col) {
      const D = DIR[k], S = [-D[1], D[0]], n = Math.max(3, Math.min(12, Math.round((z1 - z0) / 1.1))), dh = (z1 - z0) / n, dr = run / n, q = w / 2;
      const p = (t, u, z) => [x + D[0] * t + S[0] * u, y + D[1] * t + S[1] * u, z];
      for (let i = 0; i < n; i++) {
        const t0 = dr * i, t1 = t0 + dr, zt = z1 - dh * i, zb = zt - dh;
        quad(p(t0, -q, zb), p(t0, q, zb), p(t0, q, zt), p(t0, -q, zt), col, 0.62, 0.74);
        if (i < n - 1) {
          quad(p(t0, -q, zb), p(t1, -q, zb), p(t1, q, zb), p(t0, q, zb), col, 1.08, 1.08);
          quad(p(t0, -q, z0), p(t1, -q, z0), p(t1, -q, zb), p(t0, -q, zb), col, 0.76, 0.92); quad(p(t1, q, z0), p(t0, q, z0), p(t0, q, zb), p(t1, q, zb), col, 0.76, 0.92);
        }
      }
    }
    const stairs4 = (x, y, z0, z1, a, b, w, run, col, ks) => (ks || [0, 1, 2, 3]).forEach(k => stair(x + DIR[k][0] * a, y + DIR[k][1] * b, z0, z1, k, w, run, col));
    /* свод по профилю [[вбок, вверх], …] справа налево вдоль оси; ends: 0 — без торцов, 1 — с торцами, 2 — ещё и с проёмами */
    function vault(x0, y0, x1, y1, z, prof, col, ends, side) {
      const L = Math.hypot(x1 - x0, y1 - y0), ax = (x1 - x0) / L, ay = (y1 - y0) / L, n = prof.length, top = Math.max(...prof.map(p => p[1])), wd = prof[n - 1][0];
      const pt = (t, u, h) => [x0 + ax * t - ay * u, y0 + ay * t + ax * u, z + h], sh = h => 0.78 + 0.27 * h / top;
      for (let i = 0; i + 1 < n; i++) { const a = prof[i], b = prof[i + 1], up = Math.abs(b[0] - a[0]) > 0.02; quad(pt(0, a[0], a[1]), pt(L, a[0], a[1]), pt(L, b[0], b[1]), pt(0, b[0], b[1]), col, up ? sh(a[1]) : 0.76, up ? sh(b[1]) : 0.92); }
      if (ends) [0, 1].forEach(e => {
        const t = e * L, s = e ? 1 : -1;
        for (let i = 0; i + 1 < n; i++) { const a = prof[i], b = prof[i + 1]; if (e) quad(pt(t, 0, 0), pt(t, b[0], b[1]), pt(t, a[0], a[1]), pt(t, 0, 0), col, 0.86, 0.9); else quad(pt(t, 0, 0), pt(t, a[0], a[1]), pt(t, b[0], b[1]), pt(t, 0, 0), col, 0.86, 0.9); }
        if (ends === 2) { const o = t + s * 0.08, q = wd * 0.42, g = top * 0.46; if (e) quad(pt(o, q, 0), pt(o, -q, 0), pt(o, -q, g), pt(o, q, g), DARK, 0.8, 1); else quad(pt(o, -q, 0), pt(o, q, 0), pt(o, q, g), pt(o, -q, g), DARK, 0.8, 1); }
      });
      if (side) { /* проёмы между столбами вдоль стен: 1 — справа, 2 — слева, 3 — с обеих сторон */
        const m = Math.max(1, Math.round(L / side[1])), st = L / m, g = prof[1][1];
        [-1, 1].forEach((s, q) => { if (!(side[0] >> q & 1)) return; const u = s * (wd + 0.07);
          for (let i = 0; i < m; i++) { const c = st * (i + 0.5), r = st * 0.29; if (s < 0) quad(pt(c - r, u, g * 0.14), pt(c + r, u, g * 0.14), pt(c + r, u, g * 0.86), pt(c - r, u, g * 0.86), DARK, 0.85, 1); else quad(pt(c + r, u, g * 0.14), pt(c - r, u, g * 0.14), pt(c - r, u, g * 0.86), pt(c + r, u, g * 0.86), DARK, 0.85, 1); }
        });
      }
    }
    const mirror = (w, h, a) => a.map(p => [-p[0] * w / 2, p[1] * h]).concat(a.slice(0, -1).reverse().map(p => [p[0] * w / 2, p[1] * h]));
    const AISLE = [[1, 0], [1, 0.46], [0.6, 0.6], [0.56, 0.7], [0.32, 0.92], [0, 1]], GABLE = [[1, 0], [1, 0.56], [0.62, 0.78], [0.3, 0.93], [0, 1]];
    /* галерея с нефом и полусводом; o.win: 1 справа, 2 слева, 3 обе стороны; o.ends — торцы */
    const gal = (x0, y0, x1, y1, z, w, h, col, o) => vault(x0, y0, x1, y1, z, mirror(w, h, o && o.simple ? GABLE : AISLE), col, o && o.ends != null ? o.ends : 1, o && o.win ? [o.win, o.step || 3.2] : null);
    /* прямоугольник галерей: наружный размер w×d */
    function cloister(x, y, z, w, d, gw, gh, col, o) {
      const a = w / 2 - gw / 2, b = d / 2 - gw / 2, q = gw / 2, W = (o && o.win) == null ? 1 : o.win, s = { win: W, step: o && o.step, simple: o && o.simple };
      gal(x - a - q, y - b, x + a + q, y - b, z, gw, gh, col, s); gal(x + a + q, y + b, x - a - q, y + b, z, gw, gh, col, s);
      gal(x + a, y - b, x + a, y + b, z, gw, gh, col, s); gal(x - a, y + b, x - a, y - b, z, gw, gh, col, s);
    }
    function porch(x, y, z, k, w, h, p, col) { const D = DIR[k]; vault(x - D[0] * p * 0.4, y - D[1] * p * 0.4, x + D[0] * p, y + D[1] * p, z, mirror(w, h, GABLE), col, 2); }

    /* башня-прасат. Стили: lotus — бутон времён Ангкор-Вата, brick — кирпичная ступенчатая, stub — без верха, flue — высокая труба.
       o: n — ярусов, fine — подробный план, round — круглая, doors — стороны с портиками, porch — вынос портика, cap — только верх без корпуса */
    function tower(x, y, z, w, h, st, col, o) {
      o = o || {}; const R = w / 2, L = [], pl = o.round ? r => oval(x, y, r, r, 14, 0.5) : o.fine ? r => redent(x, y, r) : r => plus(x, y, r, 0.76);
      const add = (r, t, s) => L.push([pl(r * R), z + t * h, s == null ? 1 : s]);
      const bt = o.cap ? 0 : st === 'stub' ? 0.62 : st === 'flue' ? 0.3 : st === 'brick' ? 0.4 : 0.34;
      if (!o.cap) { add(1.2, 0, 0.7); add(1.2, bt * 0.12, 0.88); add(1, bt * 0.2, 0.76); add(1, bt * 0.86, 0.98); add(1.12, bt * 0.9, 1); add(1.12, bt, 1.05); }
      if (st === 'stub') { add(0.86, bt, 0.8); add(0.84, 0.8, 0.96); add(0.92, 0.83, 1); add(0.9, 0.88, 1.02); add(0.6, 0.88, 0.8); add(0.5, 1, 0.98); }
      else if (st === 'flue') { add(0.94, bt, 0.82); add(0.74, 0.62, 0.96); add(0.6, 0.94, 1); add(0.66, 0.96, 1.02); add(0.62, 1, 1.05); }
      else {
        const n = o.n || (st === 'brick' ? 4 : 5), q = st === 'brick' ? 0.86 : 0.84, top = 0.9, sum = (1 - Math.pow(q, n)) / (1 - q); let t = bt;
        for (let i = 0; i < n; i++) {
          const dz = (top - bt) * Math.pow(q, i) / sum, e = (t - bt) / (top - bt), r = st === 'brick' ? 0.92 - 0.6 * e : Math.pow(Math.cos(e * 1.22), 0.78) * 0.98;
          if (st === 'brick') { add(r, t, 0.76); add(r * 0.97, t + dz * 0.68, 0.96); add(r * 1.06, t + dz * 0.74, 1); add(r * 1.04, t + dz * 0.98, 1.05); }
          else { add(r * 0.95, t, 0.76); add(r * 0.92, t + dz * 0.56, 0.94); add(r * 1.05, t + dz * 0.66, 1.02); add(r * 1.0, t + dz * 0.9, 1.06); }
          t += dz;
        }
        const r = st === 'brick' ? 0.3 : 0.4; add(r * 0.8, top, 0.8); add(r, top + 0.03, 1); add(r * 0.7, top + 0.06, 1); add(0.03, 1, 1.08);
      }
      loft(L, col);
      if (!o.cap) (o.doors || [0, 1, 2, 3]).forEach(k => porch(x + DIR[k][0] * R, y + DIR[k][1] * R, z, k, w * 0.52, h * bt * (o.ph || 0.94), w * (o.porch || 0.14), col));
    }
    /* лик на стене: x, y, z — подбородок по середине, k — куда смотрит */
    function face(x, y, z, k, w, h, col) {
      const D = DIR[k], S = [-D[1], D[0]], f = (u, v, o) => [x + S[0] * u * w + D[0] * o * w, y + S[1] * u * w + D[1] * o * w, z + v * h];
      const out = [[-0.3, 0.02], [0.3, 0.02], [0.47, 0.24], [0.5, 0.62], [0.42, 0.9], [-0.42, 0.9], [-0.5, 0.62], [-0.47, 0.24]], r = (s, o) => out.map(p => f(p[0] * s, 0.46 + (p[1] - 0.46) * s, o));
      const A = r(1, 0), B = r(0.9, 0.13), Q = r(0.62, 0.2);
      for (let i = 0; i < 8; i++) { const j = (i + 1) % 8; quad(A[i], A[j], B[j], B[i], col, 0.84, 1); quad(B[i], B[j], Q[j], Q[i], col, 1, 1.06); }
      quad(Q[0], Q[1], Q[2], Q[7], col, 1.06, 1.08); quad(Q[7], Q[2], Q[3], Q[6], col, 1.08, 1.08); quad(Q[6], Q[3], Q[4], Q[5], col, 1.08, 1.08);
      const bar = (u0, u1, v0, v1, o0, o1, c, s) => { quad(f(u0, v0, o1), f(u1, v0, o1), f(u1, v1, o1), f(u0, v1, o1), c, s); quad(f(u0, v1, o1), f(u1, v1, o1), f(u1, v1, o0), f(u0, v1, o0), c, s * 1.1); quad(f(u1, v0, o1), f(u1, v0, o0), f(u1, v1, o0), f(u1, v1, o1), c, s * 0.8); quad(f(u0, v0, o0), f(u0, v0, o1), f(u0, v1, o1), f(u0, v1, o0), c, s * 0.8); };
      bar(-0.07, 0.07, 0.36, 0.6, 0.18, 0.29, col, 1.06); bar(-0.23, 0.23, 0.24, 0.3, 0.17, 0.23, DARK, 1.15); bar(-0.34, -0.1, 0.57, 0.62, 0.16, 0.215, DARK, 1.05); bar(0.1, 0.34, 0.57, 0.62, 0.16, 0.215, DARK, 1.05); bar(-0.44, 0.44, 0.8, 0.94, 0, 0.17, col, 1.1);
    }
    /* башня с четырьмя ликами и лотосовым навершием; cap — без нижнего корпуса */
    function faces(x, y, z, w, h, col, cap) {
      const R = w / 2, L = [], add = (r, t, s) => L.push([plus(x, y, r * R, 0.72), z + t * h, s]), b = cap ? 0 : 0.36, u = 1 - b;
      if (!cap) { add(1.16, 0, 0.72); add(1.16, 0.05, 0.9); add(1, 0.07, 0.78); add(1, 0.32, 0.98); add(1.1, 0.33, 1); add(1.1, b, 1.04); }
      add(0.92, b, 0.78); add(0.94, b + u * 0.5, 0.96); add(1.02, b + u * 0.53, 1); add(1, b + u * 0.6, 1.04); add(0.74, b + u * 0.62, 0.82); add(0.8, b + u * 0.7, 1); add(0.52, b + u * 0.74, 0.84); add(0.56, b + u * 0.82, 1.02); add(0.28, b + u * 0.88, 0.94); add(0.03, 1, 1.08);
      loft(L, col);
      for (let k = 0; k < 4; k++) face(x + DIR[k][0] * R * 0.92, y + DIR[k][1] * R * 0.92, z + h * (b + u * 0.03), k, w * 0.74, h * u * 0.52, col);
    }
    /* ворота-гопура: k — сторона, куда ведёт проход; L — длина вдоль стены, D — глубина; o.t — стиль башни, 0 — низкая ступенчатая кровля; o.sides — малые башни на крыльях */
    function gate(x, y, z, k, L, D, h, col, o) {
      o = o || {}; const a = DIR[k], b = [-a[1], a[0]], t = o.t === undefined ? 'lotus' : o.t, sh = Math.min(1.2, h * 0.08), q = D * 0.44, L2 = L / 2, D2 = D / 2, bx = (l, d) => (k % 2 ? box(x, y, z, l, d, sh, col, 0.95) : box(x, y, z, d, l, sh, col, 0.95));
      const along = (s, w, g, e, win) => gal(x - b[0] * s, y - b[1] * s, x + b[0] * s, y + b[1] * s, z, w, g, col, { simple: 1, ends: e, win: win, step: 3 }), thru = (s, w, g, e) => vault(x - a[0] * s, y - a[1] * s, x + a[0] * s, y + a[1] * s, z, mirror(w, g, GABLE), col, e);
      bx(L + 1.2, q + 1.6); bx(q + 1.6, D + 1.2); z += sh; h -= sh; const g = h * (t ? 0.46 : 0.74);
      along(L2, q * 0.9, g * 0.74, 2, L > D * 1.5 ? 3 : 0); along(L2 * 0.62, q, g, 1); thru(D2, q * 0.76, g * 0.74, 2); thru(D2 * 0.72, q * 0.94, g, 1);
      if (t) tower(x, y, z + g * 0.62, q * 0.98, h - g * 0.62, t, col, { cap: 1, n: 4 });
      else { const r = q * 0.5, T = [[0.98, 0.52, 0.8], [0.98, 0.72, 1], [0.76, 0.72, 0.8], [0.74, 0.86, 1], [0.5, 0.86, 0.82], [0.46, 0.96, 1.02], [0.2, 1, 1.06]]; loft(T.map(l => [plus(x, y, r * l[0], 0.74), z + h * l[1], l[2]]), col); }
      (o.sides || []).forEach(s => tower(x + b[0] * s, y + b[1] * s, z + g * 0.5, q * 0.74, h * 0.74 - g * 0.5, t || 'lotus', col, { cap: 1, n: 3 }));
    }
    function lib(x, y, z, l, w, h, col) { slab(x, y, z, l + 2, w + 2, h * 0.2, col); gal(x - l / 2, y, x + l / 2, y, z + h * 0.2, w, h * 0.8, col, { ends: 2, win: 3, step: 2.6 }); }
    function wall(x0, y0, x1, y1, z, h, t, col) { vault(x0, y0, x1, y1, z, [[-t / 2, 0], [-t / 2, h * 0.8], [-t * 0.72, h * 0.84], [0, h], [t * 0.72, h * 0.84], [t / 2, h * 0.8], [t / 2, 0]], col, 1); }
    /* ограда с проходами по сторонам света: g — ширина прохода */
    function fence(x, y, z, w, d, h, t, col, g) {
      const a = w / 2, b = d / 2, q = (g || 0) / 2;
      [[-1, 0], [1, 0]].forEach(s => { if (q) { wall(x + s[0] * a, y - b, x + s[0] * a, y - q, z, h, t, col); wall(x + s[0] * a, y + q, x + s[0] * a, y + b, z, h, t, col); } else wall(x + s[0] * a, y - b, x + s[0] * a, y + b, z, h, t, col); });
      [-1, 1].forEach(s => { if (q) { wall(x - a, y + s * b, x - q, y + s * b, z, h, t, col); wall(x + q, y + s * b, x + a, y + s * b, z, h, t, col); } else wall(x - a, y + s * b, x + a, y + s * b, z, h, t, col); });
    }
    /* сидящая фигура, лев, будда */
    function fig(x, y, z, s, col) { loft([[rect(x, y, s * 0.34, s * 0.34), z, 0.76], [rect(x, y, s * 0.36, s * 0.36), z + s * 0.24, 0.92], [rect(x, y, s * 0.2, s * 0.2), z + s * 0.6, 1], [rect(x, y, s * 0.17, s * 0.17), z + s * 0.68, 0.94], [rect(x, y, s * 0.19, s * 0.19), z + s * 0.9, 1.04], [rect(x, y, s * 0.06, s * 0.06), z + s, 1.08]], col); }
    function buddha(x, y, z, s, col) {
      const r = (a, b, t, q) => [oval(x, y, a * s, b * s, 10, 0.5), z + t * s, q];
      loft([r(0.34, 0.46, 0, 0.74), r(0.36, 0.48, 0.08, 0.96), r(0.28, 0.42, 0.18, 1), r(0.17, 0.2, 0.24, 0.84), r(0.17, 0.25, 0.52, 1), r(0.12, 0.24, 0.6, 1.02), r(0.07, 0.07, 0.65, 0.84), r(0.11, 0.1, 0.72, 0.98), r(0.11, 0.1, 0.84, 1.04), r(0.05, 0.05, 0.93, 1), r(0.01, 0.01, 1, 1.08)], col);
    }
    /* крона: гранёный ком */
    function blob(x, y, z, r, rz, col, f) {
      const n = 7, L = [[0.45, -0.72, 0.66], [0.92, -0.3, 0.8], [1, 0.16, 0.95], [0.72, 0.66, 1.06], [0.12, 1, 1.12]];
      loft(L.map((l, i) => [oval(x, y, r * l[0], r * l[0], n, (f || 0) + i * 0.5), z + rz * l[1], l[2]]), col);
    }
    /* большое дерево на кладке: ствол с корнями и крона */
    function tree(x, y, z, h) {
      const r = h * 0.045, a = rnd() * PI2, c = rnd() > 0.5 ? LEAF : LEAF2; for (let i = 0; i < 5; i++) { const t = a + i / 5 * PI2, q = r * 1.1, e = r * (3 + rnd() * 2); const A = [x + Math.cos(t) * e, y + Math.sin(t) * e, z], u = [-Math.sin(t) * q * 0.5, Math.cos(t) * q * 0.5];
        quad([A[0] - u[0], A[1] - u[1], z], [A[0] + u[0], A[1] + u[1], z], [x + u[0], y + u[1], z + h * 0.2], [x - u[0], y - u[1], z + h * 0.2], BARK, 0.9, 0.98); }
      loft([[oval(x, y, r * 1.6, r * 1.6, 6), z, 0.76], [oval(x, y, r, r, 6), z + h * 0.16, 0.92], [oval(x, y, r * 0.8, r * 0.8, 6), z + h * 0.66, 1]], BARK);
      blob(x, y, z + h * 0.8, h * 0.25, h * 0.2, c, rnd()); blob(x + Math.cos(a) * h * 0.18, y + Math.sin(a) * h * 0.18, z + h * 0.68, h * 0.17, h * 0.13, LEAF, rnd()); blob(x - Math.cos(a + 0.5) * h * 0.17, y - Math.sin(a + 0.5) * h * 0.17, z + h * 0.72, h * 0.16, h * 0.13, LEAF2, rnd());
    }
    function rubble(x, y, z, r, n, col) { for (let i = 0; i < n; i++) { const a = rnd() * PI2, d = Math.sqrt(rnd()) * r, s = 0.7 + rnd() * 1.1; box(x + Math.cos(a) * d, y + Math.sin(a) * d, z, s * 1.5, s, s * 0.7, col, 0.92 + rnd() * 0.12); } }
    const water = (x, y, z, w, d) => fan(rect(x, y, w / 2, d / 2), z, WATER, 1);
    /* пруд в каменной раме */
    function pond(x, y, z, w, d, t, h, col) { water(x, y, z + h * 0.3, w, d); [[0, 1], [0, -1], [1, 0], [-1, 0]].forEach(s => box(x + s[0] * (w + t) / 2, y + s[1] * (d + t) / 2, z, s[0] ? t : w + t * 2, s[0] ? d : t, h, col)); }
    /* современный дом с вальмовой крышей */
    function house(x, y, z, w, d, h, col, roof) { box(x, y, z, w, d, h * 0.55, col); const a = w / 2 + 1, b = d / 2 + 1, m = Math.min(a, b) * 0.96; loft([[rect(x, y, a, b), z + h * 0.52, 0.8], [rect(x, y, a, b), z + h * 0.56, 0.95], [rect(x, y, a - m, b - m), z + h, 1.08]], roof || TILE); }
    /* временный сдвиг и поворот */
    function at(x, y, z, deg, f) { const s = [tx, ty, tz, cs, sn], r = deg * Math.PI / 180, c = Math.cos(r), n = Math.sin(r); [tx, ty, tz] = [x * cs - y * sn + tx, x * sn + y * cs + ty, z + tz]; [cs, sn] = [cs * c - sn * n, sn * c + cs * n]; f(); [tx, ty, tz, cs, sn] = s; }
    return { box, slab, pyr, stair, stairs4, vault, mirror, gal, cloister, porch, tower, face, faces, gate, lib, wall, fence, fig, buddha, blob, tree, rubble, water, pond, house, at, loft, fan, quad, rnd, rect, oval, plus,
      data() { return { p: new Float32Array(P), n: new Int8Array(N.map(v => Math.round(v * 127))), c: new Uint8Array(K.map(v => Math.max(0, Math.min(255, Math.round(v))))), i: new Uint32Array(I) }; } };
  }

  /* ---------- общие заготовки ---------- */
  const PM = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  /* ворота с ликами: k — куда смотрят наружу; dam — длина дамбы с богами и асурами; q — во сколько раз меньше ворот Ангкор-Тома (у таких одна башня) */
  function thomGate(kit, k, dam, q, col) {
    const { faces, vault, mirror, fig, at } = kit, one = !!q; q = q || 1; col = col || GREY;
    const box = (x, y, z, w, d, h) => kit.box(x * q, y * q, z * q, w * q, d * q, h * q, col), P = a => a.map(p => [p[0] * q, p[1] * q]);
    at(0, 0, 0, k * 90, () => {                              /* в этих осях наружу — на восток */
      box(0, 0, 0, 14, 27, 1); [-1, 1].forEach(s => { box(0, s * 6.6, 1, 12, 7.4, 9.5); box(0, s * 11.4, 1, 8, 4, 6.5); [-1, 1].forEach(e => vault(e * 5.6 * q, s * 4.6 * q, e * 7.6 * q, s * 4.6 * q, q, mirror(2.6 * q, 7 * q, [[1, 0], [1, 0.8], [0.5, 0.95], [0, 1]]), col, 1)); });
      vault(-6 * q, 0, 6 * q, 0, q, P([[-3.2, 7], [-3, 9.5], [3, 9.5], [3.2, 7]]), col, 0); [-1, 1].forEach(e => kit.quad([e * 6.05 * q, -2 * e * q, q], [e * 6.05 * q, 2 * e * q, q], [e * 6.05 * q, 1.2 * e * q, 8 * q], [e * 6.05 * q, -1.2 * e * q, 8 * q], DARK, 0.7, 0.9));
      if (one) faces(0, 0, 10 * q, 11.4 * q, 15 * q, col, true); else { faces(0, 0, 10.2, 9.4, 13.4, col, true); [-1, 1].forEach(s => faces(0, s * 7.8, 9.8, 6.4, 9.6, col, true)); }
      if (dam) [-1, 1].forEach(s => {
        box(12 + dam / 2, s * 7.6, 0, dam, 1.6, 0.5); vault(12, s * 6.9, 12 + dam, s * 6.9, 0.5, mirror(0.7, 1.1, [[1, 0], [1, 0.6], [0, 1]]), GREY, 1);
        for (let i = 0; i < 27; i++) fig(13.6 + i * (dam - 3) / 26, s * 7.9, 0.5, 2.7, s < 0 ? SAND : GREY);
        kit.loft([[kit.rect(13 + dam, s * 7.2, 0.6, 0.8), 0.5, 0.8], [kit.rect(13.4 + dam, s * 7.2, 0.5, 1.9), 2.6, 1], [kit.rect(13.2 + dam, s * 7.2, 0.4, 0.5), 4, 1.05]], GREY);
      });
    });
  }
  /* русло на каменной полке: P — [x, y, высота воды, полуширина] вниз по течению; берега поднимаются на кромке и уходят в землю */
  function river(k, P, o) {
    const n = P.length, bank = (o && o.bank) || 9, dir = P.map((p, i) => { const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; });
    const row = (i, u, z) => [P[i][0] - dir[i][1] * u, P[i][1] + dir[i][0] * u, z], W = i => P[i][3];
    const S = [[i => -W(i) - bank, () => -2, 0.72], [i => -W(i) - bank * 0.55, i => P[i][2] + 0.9, 0.98], [i => -W(i) - 0.5, i => P[i][2] + 0.6, 1.05], [i => -W(i), i => P[i][2], 0.8], [i => W(i), i => P[i][2], 0.8], [i => W(i) + 0.5, i => P[i][2] + 0.6, 1.05], [i => W(i) + bank * 0.55, i => P[i][2] + 0.9, 0.98], [i => W(i) + bank, () => -2, 0.72]];
    for (let i = 0; i + 1 < n; i++) for (let j = 0; j + 1 < S.length; j++) { const w = j === 3, A = S[j], B = S[j + 1]; k.quad(row(i, A[0](i), A[1](i)), row(i + 1, A[0](i + 1), A[1](i + 1)), row(i + 1, B[0](i + 1), B[1](i + 1)), row(i, B[0](i), B[1](i)), w ? WATER : ROCK, w ? 1.04 : A[2], w ? 1.04 : B[2]); }
    if (o && o.end) [[0, 1], [n - 1, -1]].forEach(e => { const i = e[0], a = S.map(q => row(i, q[0](i), q[1](i))); for (let j = 1; j + 2 < a.length; j++) e[1] > 0 ? k.quad(a[0], a[j], a[j + 1], a[0], ROCK, 0.8) : k.quad(a[0], a[j + 1], a[j], a[0], ROCK, 0.8); });
  }
  const linga = (k, x, y, z, r) => k.loft([[k.oval(x, y, r, r, 7), z, 0.8], [k.oval(x, y, r * 0.85, r * 0.85, 7), z + r * 1.15, 1.08]], SAND);
  function prang(k) { const z = k.pyr(0, 0, 0, [[62, 62, 5.2], [54, 54, 5.1], [46.5, 46.5, 5.1], [39.5, 39.5, 5], [33, 33, 5], [27, 27, 5], [21.5, 21.5, 4.6]], SAND); k.stair(10.7, 0, 0, z, 0, 6, 25, SAND); k.slab(0, 0, z, 11, 11, 3.4, SAND); }
  /* Пном Кулен: валун, а на нём пагода с лежащим Буддой */
  function kulenRock(k, x, y) {
    k.loft([[k.oval(x, y, 15, 11, 12), -2, 0.7], [k.oval(x, y, 14, 10, 12), 9, 0.95], [k.oval(x, y, 10, 7, 12), 12, 1.05]], ROCK); k.house(x, y, 12, 17, 10, 9, WHITE);
  }
  /* водопад: в местных осях вода течёт на восток и падает у нуля; h — высота, w — ширина струи */
  function falls(k, h, w, back) {
    k.loft([[[[-back, -w * 1.5], [2.5, -w * 2.1], [3.4, 0], [2.5, w * 2.1], [-back, w * 1.5]], -1, 0.7], [[[-back * 0.4, -w * 1.2], [-1, -w * 1.7], [0, 0], [-1, w * 1.7], [-back * 0.4, w * 1.2]], h, 1.02]], ROCK);
    const q = (a, b, col, s0, s1) => k.quad([a[0], -a[1], a[2]], [b[0], -b[1], b[2]], [b[0], b[1], b[2]], [a[0], a[1], a[2]], col, s0, s1);
    q([-back + 2, w * 0.4, 0.5], [-back * 0.4, w * 0.45, h + 0.15], WATER, 1); q([-back * 0.4, w * 0.45, h + 0.15], [0.3, w * 0.5, h + 0.15], WATER, 1.05); q([0.3, w * 0.5, h + 0.15], [4.4, w * 0.62, 0.3], WHITE, 1.08);
    k.loft([[k.oval(4 + w * 1.1, 0, w * 1.35, w * 1.25, 14), -0.4, 0.8], [k.oval(4 + w * 1.1, 0, w * 1.3, w * 1.2, 14), 0.35, 0.95]], ROCK); k.fan(k.oval(4 + w * 1.1, 0, w * 1.12, w * 1.02, 14), 0.4, WATER, 1.02);
  }
  /* небольшой храм времён Сурьявармана II: башня, зал к востоку, ворота вокруг */
  function classic(k, h, gates, libs) {
    k.slab(4, 0, 0, 26, 13, 1.8, SAND); k.tower(0, 0, 1.8, 8, h, 'lotus', SAND, { fine: 1, n: 5, porch: 0.2 });
    k.gal(4, 0, 15.5, 0, 1.8, 6, 6.4, SAND, { ends: 2, win: 3, step: 2.4 }); gates.forEach(g => k.gate(g[0], g[1], 0, g[2], g[3], g[4], g[5], SAND, { t: g[6] || 0 })); (libs || []).forEach(l => k.lib(l[0], l[1], 0, 8, 4.6, 6, SAND));
  }

  /* ---------- места ---------- */
  const M = {
    'angkor-wat': { at: [857, -3179], rot: -0.5, size: 215, h: 65,
      core(k) {
        k.slab(-10.5, 1.5, 0, 222, 190, 3.4, SAND); k.cloister(-10.5, 1.5, 3.4, 210, 178, 11, 8.4, SAND, { step: 4 });
        PM.forEach(s => k.gate(-10.5 + s[0] * 99.5, 1.5 + s[1] * 83.5, 3.4, 0, 19, 19, 11.5, SAND, { t: 0 }));
        k.gate(-112, 1, 3.4, 0, 58, 24, 19, SAND, { sides: [-20, 20] }); k.gate(91, 1, 3.4, 0, 58, 26, 14, SAND, { t: 0 }); [1, 3].forEach(d => k.gate(2, d === 1 ? 88 : -85, 3.4, d, 28, 30, 14, SAND, { t: 0 }));
        [-20, 0, 20].forEach(y => k.gal(-102, y, -68, y, 3.4, 8, 8.6, SAND, { ends: 0, win: 3 })); [-98, -85, -72].forEach(x => k.gal(x, -24, x, 24, 3.4, 7, 8, SAND, { ends: 2 }));
        [-65, 68].forEach(y => k.lib(-87, y, 3.4, 27, 11, 10, SAND));
        k.pyr(-4.5, 1.5, 3.4, [[123, 107, 3.8], [119, 103, 3.8]], SAND); k.cloister(-4.5, 1.5, 11, 115, 99, 7.4, 6.8, SAND, { step: 3.6 });
        PM.forEach(s => k.tower(-4.5 + s[0] * 53, 1.5 + s[1] * 45, 11, 10.5, 20, 'lotus', SAND, { n: 4, doors: [] })); k.gate(-60, 1, 11, 0, 34, 13, 11, SAND, { t: 0 }); k.gate(52, 1, 11, 0, 18, 14, 10, SAND, { t: 0 }); [1, 3].forEach(d => k.gate(2, d === 1 ? 49 : -46, 11, d, 18, 15, 10, SAND, { t: 0 }));
        [-14.5, 14.5].forEach(y => k.lib(-46, y, 11, 12, 6, 7, SAND));
        const z = k.pyr(0, 0, 11, [[73, 73, 4.4], [69, 69, 4.2], [65, 65, 4]], SAND);
        [0, 1, 2, 3].forEach(d => [-25, 0, 25].forEach(u => k.stair(d % 2 ? u : (d ? -32 : 32), d % 2 ? (d === 1 ? 32 : -32) : u, 11, z, d, 6, 8, SAND)));
        k.cloister(0, 0, z, 60, 60, 6, 6.2, SAND, { step: 3 }); k.gal(-27, 0, 27, 0, z, 7, 7.6, SAND, { ends: 0, win: 3 }); k.gal(0, -27, 0, 27, z, 7, 7.6, SAND, { ends: 0, win: 3 });
        PM.forEach(s => k.tower(s[0] * 26, s[1] * 26, z, 11.5, 28, 'lotus', SAND, { fine: 1, n: 7, porch: 0.24 })); k.tower(0, 0, z, 16.5, 41.6, 'lotus', SAND, { fine: 1, n: 8, porch: 0.34, ph: 0.8 });
      },
      site(k) {
        k.gate(-555.5, 2, 0, 0, 86, 24, 21, SAND, { sides: [-32, 32] }); [-1, 1].forEach(s => { k.gal(-555.5, 2 + s * 42, -555.5, 4 + s * 99, 0, 9, 8, SAND, { win: 3, step: 4 }); k.gate(-555.5, 4 + s * 106.5, 0, 0, 18, 20, 12, SAND, { t: 0 }); });
        k.slab(-347, 2, 0, 392, 9.6, 1.5, SAND, 0.2); [-1, 1].forEach(s => { k.box(-347, 2 + s * 4.6, 1.5, 392, 0.7, 0.8, SAND); for (let i = 0; i < 6; i++) k.box(-520 + i * 62, 2 + s * 7, 0, 6, 5, 1.4, SAND); });
        k.lib(-367, 35, 0, 34, 15, 11, SAND); k.lib(-367, -31, 0, 34, 15, 11, SAND); k.slab(-154, 1, 0, 37, 12, 2.4, SAND); k.slab(-154, 1, 0, 12, 24, 2.4, SAND);
        k.gate(482, -7, 0, 0, 44, 20, 13, SAND, { t: 0 });
      } },

    bayon: { at: [-9, 2], rot: 0.5, size: 140, h: 43,
      core(k) {
        k.slab(-2, 1, 0, 146, 140, 1.6, GREY); k.cloister(-2, 1, 1.6, 134, 124, 8, 5, GREY, { win: 3, step: 3.6, simple: 1 }); PM.forEach(s => k.gate(-2 + s[0] * 63, 1 + s[1] * 58, 1.6, 0, 15, 15, 8, GREY, { t: 0 }));
        [0, 2].forEach(d => k.gate(-2 + (d ? -64 : 64), 1, 1.6, d, 30, 15, 9.5, GREY, { t: 0 })); [1, 3].forEach(d => k.gate(-2, 1 + (d === 1 ? 59 : -59), 1.6, d, 28, 15, 9.5, GREY, { t: 0 })); [-41, 43].forEach(y => k.lib(47, y, 1.6, 13, 7, 8, GREY));
        k.slab(0, 0, 1.6, 84, 76, 3, GREY); k.cloister(0, 0, 4.6, 80, 71, 6, 5.6, GREY, { step: 3 }); k.slab(0, 0, 4.6, 60, 44, 6.4, GREY); k.slab(0, 0, 4.6, 40, 58, 6.4, GREY);
        const F = (x, y, z, w, h) => k.faces(x, y, z, w, h, GREY);
        PM.forEach(s => { F(s[0] * 37, s[1] * 32.5, 4.6, 7.4, 16); F(s[0] * 37, s[1] * 13, 4.6, 6.4, 13.5); F(s[0] * 17, s[1] * 32.5, 4.6, 6.4, 13.5); F(s[0] * 25, s[1] * 17, 11, 6.6, 14); F(s[0] * 14, s[1] * 24, 11, 6.2, 12.5); });
        [0, 1, 2, 3].forEach(d => { F(DIR[d][0] * 38, DIR[d][1] * 33.5, 4.6, 8, 17.5); F(DIR[d][0] * 25, DIR[d][1] * 23, 11, 7, 16); });
        k.loft([[k.oval(0, 0, 15.5, 15.5, 16), 11, 0.74], [k.oval(0, 0, 15.5, 15.5, 16), 13, 0.92], [k.oval(0, 0, 13.6, 13.6, 16), 13.4, 0.78], [k.oval(0, 0, 13.4, 13.4, 16), 20, 0.98], [k.oval(0, 0, 14.4, 14.4, 16), 20.6, 1], [k.oval(0, 0, 14.4, 14.4, 16), 21.6, 1.05]], GREY);
        for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * PI2; k.faces(Math.cos(a) * 11.6, Math.sin(a) * 11.6, 18.5, 6, 12, GREY, true); }
        k.tower(0, 0, 21.6, 15, 21.4, 'lotus', GREY, { round: 1, n: 5, doors: [] }); for (let d = 0; d < 4; d++) k.face(DIR[d][0] * 7, DIR[d][1] * 7, 29.5, d, 6.6, 7.4, GREY);
        k.slab(98, 4, 0, 56, 15, 1.8, GREY); k.stair(126, 4, 0, 1.8, 0, 10, 4, GREY);
      } },

    baphuon: { at: [-301, 287], rot: 1, size: 100, h: 35,
      core(k) {
        const z = k.pyr(0, 0, 0, [[72, 69, 6], [60, 57, 5.4], [47, 45, 5], [35, 33, 4.2], [26, 24, 3.4]], GREY);
        k.cloister(0, 0, 6, 63, 60, 3.6, 4.4, GREY, { step: 3 }); k.cloister(0, 0, 16.4, 38, 36, 3, 3.8, GREY, { step: 3 }); [0, 1, 2, 3].forEach(d => { const e = DIR[d]; k.gate(e[0] * 30, e[1] * 28.5, 6, d, 12, 9, 8.5, GREY, { t: 'lotus' }); k.gate(e[0] * 18, e[1] * 17, 16.4, d, 8, 6, 6.4, GREY, { t: 0 }); });
        k.stairs4(0, 0, 0, 6, 35, 33.5, 7, 6, GREY); k.stairs4(0, 0, 11.4, 16.4, 23, 22, 5, 4.5, GREY); k.stairs4(0, 0, 16.4, z, 13, 12, 4, 6, GREY);
        k.tower(0, 0, z, 13, 11, 'stub', GREY); [[42, -23.5], [42, 17.5], [-52, -25.5], [-53, 16.5]].forEach(p => k.gate(p[0], p[1], 0, 0, 13, 13, 7, GREY, { t: 0 })); k.gate(55, -3, 0, 0, 31, 12, 11, GREY, { t: 'lotus' });
      },
      site(k) { k.slab(189, 1, 0, 226, 4.6, 2, SAND, 0.2); k.gate(138, 1, 0, 0, 24, 14, 9, GREY, { t: 0 }); k.gate(281, 1, 0, 0, 84, 13, 12, GREY, { t: 'lotus' }); } },

    phimeanakas: { at: [-304, 495], rot: 2, size: 42, h: 22,
      core(k) { const z = k.pyr(0, 0, 0, [[37, 29, 4.6], [31.5, 24, 4], [27, 20, 3.4]], LAT); [0, 2].forEach(d => k.stair(d ? -13 : 13, 0, 0, z, d, 5, 8.5, SAND)); [1, 3].forEach(d => k.stair(0, d === 1 ? 9.6 : -9.6, 0, z, d, 5, 8, SAND)); k.cloister(0, 0, z, 26, 19, 2.4, 3, SAND, { step: 2.2 }); k.slab(0, 0, z, 10, 10, 2, SAND); k.tower(0, 0, z + 2, 6, 8, 'stub', SAND); } },

    'royal-palace': { at: [-357, 508], rot: 0.3, size: 585, h: 14, flat: 1, half: [292, 132], pic: [287, 7, 17],
      core(k) { k.gate(287, 7, 0, 0, 26, 15, 15, SAND, {}); [[-44, -134], [168, -131], [-44, 124], [168, 127]].forEach((p, i) => k.gate(p[0], p[1], 0, i < 2 ? 3 : 1, 15, 9, 10, SAND, { t: 'lotus' })); } },

    elephants: { at: [-23, 507], rot: 0.5, size: 330, h: 5, flat: 1, half: [36, 164], pic: [10, 5, 42],
      core(k) {
        k.slab(-3, 0, 0, 16, 322, 3, SAND); k.slab(8, 5, 0, 52, 22, 3.6, SAND); k.slab(12, 148, 0, 26, 27, 4, SAND); k.slab(13, -152, 0, 30, 22, 3.6, SAND); [54, -40].forEach(y => k.slab(7, y, 0, 12, 14, 3, SAND));
        [[34, 5, 10], [25, 148, 8], [28, -152, 8], [13, 54, 6], [13, -40, 6]].forEach(s => k.stair(s[0], s[1], 0, 3.2, 0, s[2], 5, SAND)); for (let y = -132; y < 134; y += 7) if (Math.abs(y - 5) > 14 && Math.abs(y - 54) > 9 && Math.abs(y + 40) > 9) k.loft([[k.rect(5.2, y, 1, 1.5), 0.2, 0.8], [k.rect(5.4, y, 1, 1.6), 2.2, 1.02], [k.rect(5, y, 0.4, 0.9), 2.7, 1.08]], GREY);
      } },
    'leper-king': { at: [-11, 715], rot: -1.5, size: 78, h: 8, core(k) { k.slab(-12, 0, 0, 24, 75, 5, SAND); k.slab(9, -11, 0, 30, 33, 6.2, SAND); k.stair(-24, -10, 0, 5, 2, 8, 6, SAND); [2, 3.4].forEach(z => k.box(9, -11, z, 30.6, 33.6, 0.35, GREY, 0.8)); k.box(11, -11, 6.2, 3, 3, 0.8, SAND); k.fig(11, -11, 7, 3, GREY); [[4, -4], [4, -18], [18, -11]].forEach(p => k.fig(p[0], p[1], 6.2, 1.8, SAND)); } },
    khleangs: { at: [195, 509], size: 330, h: 13, flat: 1, half: [14, 186], pic: [1, 155, 36], core(k) { [155, -148].forEach(y => { k.slab(1, y, 0, 13, 66, 1.6, SAND); k.gal(1, y - 31, 1, y + 31, 1.6, 8.4, 9, SAND, { ends: 2, win: 3, step: 3.4 }); k.gate(1, y, 1.6, 0, 11, 20, 11, SAND, { t: 0 }); }); } },
    'prasat-suor-prat': { at: [188, 525], size: 430, h: 14, flat: 1, half: [20, 236], pic: [2, 60, 34], core(k) { [[-13, 196], [-12, 158], [-10, 125], [-8, 86], [-8, 45], [20, 35], [20, -44], [-10, -64], [-10, -103], [-10, -146], [-7, -188], [-8, -228]].forEach(p => { k.slab(p[0], p[1], 0, 11, 11, 1, LAT); k.tower(p[0], p[1], 1, 7.4, 12.6, 'brick', LAT, { n: 3, doors: [0, 1, 2, 3] }); }); } },
    'preah-palilay': { at: [-408, 862], size: 40, h: 28, core(k) { const z = k.pyr(0, 0, 0, [[24, 24, 2.2], [19.5, 19.5, 2], [15.5, 15.5, 1.9]], SAND); k.stairs4(0, 0, 0, z, 7.6, 7.6, 5, 8, SAND); k.tower(0, 0, z, 9, 21, 'flue', GREY, { porch: 0.42 }); k.tree(-12, 11, 0, 30); k.tree(-13, -9, 0, 26); },
      site(k) { k.gate(76, 1.5, 0, 0, 30, 14, 9, SAND, { t: 0 }); k.slab(112, 1.5, 0, 34, 9, 1.4, SAND); } },
    'preah-pithu': { at: [225, 825], size: 200, h: 14, flat: 1, half: [120, 62], pic: [-18, -30, 62],
      core(k) {
        [-47, -14].forEach(y => k.water(-19, y === -47 ? -63 : 9, 0.15, 150, 9)); k.water(51, -27, 0.15, 9, 80); k.water(-90, -4, 0.15, 9, 32); k.water(-90, -52, 0.15, 9, 28);
        [[-49, -32, 43], [12, -32, 42]].forEach(p => { k.slab(p[0], p[1], 0, p[2], p[2] - 1, 1.2, SAND); const z = k.pyr(p[0], p[1], 1.2, [[18, 18, 1.8], [15, 15, 1.7], [12, 12, 1.6]], SAND); k.stairs4(p[0], p[1], 1.2, z, 6, 6, 3.4, 4.6, SAND); k.tower(p[0], p[1], z, 6.6, 9, 'stub', SAND); });
        k.slab(-100, 37.6, 0, 22, 22, 2.4, SAND); k.tower(-100, 37.6, 2.4, 7.5, 11, 'stub', SAND, { porch: 0.3 }); k.gal(-95, 37.6, -80, 37.6, 2.4, 6, 5.5, SAND, { ends: 2 }); k.slab(-34, 38.6, 0, 49, 7, 1.2, SAND);
        const a = k.pyr(11, 40, 0, [[24, 24, 1.6], [20, 20, 1.5], [16, 16, 1.4]], SAND); k.tower(11, 40, a, 7, 6, 'stub', SAND); const b = k.pyr(95, 7, 0, [[42, 42, 2], [34, 34, 1.8], [26, 26, 1.6]], LAT); k.tower(95, 7, b, 7.5, 7, 'stub', SAND);
      } },
    'tep-pranam': { at: [-147, 803], size: 100, h: 8, core(k) { k.slab(40, 0.5, 0, 52, 13, 1.3, LAT); k.slab(0, 0, 0, 26, 18, 1.4, SAND); k.slab(-2, 0, 1.4, 8, 9, 1.2, SAND); k.buddha(-2, 0, 2.6, 6, SAND); [-1, 1].forEach(s => { k.fig(12, s * 5, 1.4, 1.8, SAND); k.fig(65, s * 5, 1.3, 1.8, SAND); }); } },
    'vihear-prampil-loveng': { at: [332, 468], size: 60, h: 9, core(k) { k.slab(2, 0, 0, 56, 17, 1.5, LAT); k.slab(-12, 0, 1.5, 15, 13, 1, SAND); k.buddha(-13, 0, 2.5, 4.4, GOLD); [[-18, -5], [-18, 5], [-7, -5], [-7, 5]].forEach(p => k.box(p[0], p[1], 2.5, 0.6, 0.6, 5, WOOD)); k.loft([[k.rect(-12.5, 0, 8, 7.4), 7.3, 0.8], [k.rect(-12.5, 0, 8, 7.4), 7.7, 0.95], [k.rect(-12.5, 0, 2.6, 0.4), 10.4, 1.08]], TILE); k.stair(30, 0, 0, 1.5, 0, 7, 3, SAND); } },
    mangalartha: { at: [962, 267], size: 22, h: 14, core(k) { const z = k.pyr(0, 0, 0, [[19, 18, 1.8], [14.5, 14, 1.6]], SAND); k.stairs4(0, 0, 0, z, 7, 6.8, 3.4, 4.4, SAND); k.tower(0, 0, z, 7.5, 10, 'stub', SAND, { porch: 0.24 }); } },
    'western-prasat-top': { at: [-781, -226], size: 28, h: 13, core(k) { k.pyr(0, 0, 0, [[15, 13, 1.7], [11, 10, 1.5]], LAT); k.tower(0, 0, 3.2, 6.6, 9.4, 'stub', SAND, { porch: 0.26 }); [-9.6, 9.6].forEach(y => { k.slab(0, y, 0, 7, 6.4, 1.4, SAND); k.tower(0, y, 1.4, 4.6, 7, 'stub', SAND); }); k.slab(13, 0, 0, 13, 8, 1, SAND); } },

    'south-gate': { at: [56, -1508], size: 30, h: 23, core(k) { thomGate(k, 3, 0); }, site(k) { thomGate(k, 3, 100); } , solo: 1 },
    'north-gate': { at: [3, 1525], size: 30, h: 23, core(k) { thomGate(k, 1, 0); }, site(k) { thomGate(k, 1, 88); }, solo: 1 },
    'west-gate': { at: [-1531, -22], size: 30, h: 23, core(k) { thomGate(k, 2, 0); } },
    'east-gate': { at: [1531, 26], size: 30, h: 23, core(k) { thomGate(k, 0, 0); } },
    'victory-gate': { at: [1521, 537], size: 30, h: 23, core(k) { thomGate(k, 0, 0); } },
    'prasat-chrung': { at: [1537, -1466], size: 18, h: 13, also: [[1489.5, 1528], [-1559, 1477.5], [-1472, -1521.5]], core(k) { k.slab(0, 0, 0, 16, 12, 1.4, SAND); k.tower(-2, 0, 1.4, 6.8, 11.4, 'lotus', GREY, { n: 4 }); k.gal(1, 0, 8, 0, 1.4, 4.4, 4.6, SAND, { ends: 2 }); } },

    thommanon: { at: [2010, 673.5], size: 48, h: 19, core(k) { classic(k, 17, [[29, 2, 0, 9, 7, 8], [-25, 0, 2, 12, 9, 10, 'lotus']], [[13, -11.5]]); } },
    'chau-say-tevoda': { at: [2006, 465], size: 48, h: 19, core(k) { classic(k, 17, [[28, 0, 0, 13, 9, 9], [-20, 0, 2, 11, 8, 8.5], [1, 17, 1, 10, 7, 8], [1, -17, 3, 10, 7, 8]], [[15, 10.5], [15, -10.5]]); }, site(k) { k.slab(53, 0, 0, 40, 5, 1.6, SAND, 0.2); } },
    'ta-keo': { at: [2532.5, 387.5], size: 118, h: 45,
      core(k) {
        k.slab(7.5, 0, 0, 116, 82, 3, LAT); k.fence(7.5, 0, 3, 113, 79, 2.4, 1, LAT, 8); [-22, 22].forEach(y => k.gal(60, y - 13, 60, y + 13, 3, 4, 4.6, SAND, { ends: 2 })); k.slab(3, 0, 3, 88, 62, 4.6, LAT); k.cloister(3, 0, 7.6, 85, 59, 3.4, 3.8, SAND, { step: 3 });
        [[7.5, 58, 41], [3, 44, 31]].forEach((g, i) => [0, 1, 2, 3].forEach(d => k.gate(g[0] + DIR[d][0] * g[1], DIR[d][1] * g[2], i ? 7.6 : 3, d, 15, 10, i ? 8 : 7.5, SAND, { t: 0 })));
        const z = k.pyr(0, 0, 7.6, [[58, 48, 5.4], [52, 43, 4.8], [46.5, 38.5, 4.2]], SAND); k.stairs4(0, 0, 7.6, z, 23, 19, 7, 9.5, SAND);
        PM.forEach(s => k.tower(s[0] * 15, s[1] * 11.5, z, 9, 15, 'stub', SAND, { porch: 0.24 })); k.slab(0, 0, z, 13, 13, 4, SAND); k.tower(0, 0, z + 4, 11, 19, 'stub', SAND, { porch: 0.3, ph: 0.8 });
      } },
    'ta-nei': { at: [2873, 1245], rot: 2, size: 66, h: 14, core(k) { k.slab(0, 0, 0, 58, 47, 0.8, LAT); k.cloister(0, 0, 0.8, 50, 40, 4, 4.4, MOSS, {}); PM.forEach(s => k.tower(s[0] * 23, s[1] * 18, 0.8, 5.4, 10, 'stub', MOSS, { doors: [] })); [0, 1, 2, 3].forEach(d => k.gate(DIR[d][0] * 24, DIR[d][1] * 19, 0.8, d, 10, 8, 9.6, MOSS, {})); k.tower(0, 0, 0.8, 7, 12, 'lotus', MOSS, { n: 4 }); k.gal(3, 0, 20, 0, 0.8, 4.4, 4.6, MOSS, { win: 3 }); k.tree(-14, 9, 0.8, 25); k.tree(15, -11, 0.8, 22); },
      site(k) { k.gate(71, 5, 0, 0, 13, 13, 9, MOSS, {}); k.gate(-83, -3, 0, 2, 12, 11, 9, MOSS, {}); } },

    'ta-prohm': { at: [3281, -704], rot: 2.5, size: 128, h: 24,
      core(k) {
        k.slab(6, 1, 0, 115, 106, 0.9, LAT); k.cloister(6, 1, 0.9, 111, 102, 7, 6, MOSS, {}); k.cloister(2.5, 0.5, 0.9, 62, 58, 5, 5.4, MOSS, {}); k.cloister(2.5, 0.5, 0.9, 34, 32, 4, 5, MOSS, {});
        const T = (x, y, w, h, s) => k.tower(x, y, 0.9, w, h, s || 'lotus', MOSS, { n: 4 }); PM.forEach((s, i) => { T(6 + s[0] * 52, 1 + s[1] * 47.5, 7.6, 14, i % 2 ? 'stub' : 'lotus'); T(2.5 + s[0] * 28.5, 0.5 + s[1] * 26.5, 6.8, 13.5, i % 2 ? 'lotus' : 'stub'); T(2.5 + s[0] * 15, 0.5 + s[1] * 14, 6, 13); T(2.5 + s[0] * 30.5, s[1] * 39.5, 5.6, 9.5, 'stub'); });
        [0, 2].forEach(d => k.gate(6 + DIR[d][0] * 52, 0.5, 0.9, d, 22, 15, 15, MOSS, {})); [1, 3].forEach(d => { k.gate(2.5, 1 + DIR[d][1] * 47.5, 0.9, d, 22, 15, 15, MOSS, {}); k.gate(2.5, 1 + DIR[d][1] * 60, 0, d, 12, 13, 8, MOSS, { t: 0 }); }); [0, 1, 2, 3].forEach(d => k.gate(2.5 + DIR[d][0] * 28.5, 0.5 + DIR[d][1] * 26.5, 0.9, d, 12, 10, 12.5, MOSS, {}));
        T(2.5, 0.5, 8.4, 17); k.gal(-42, 0.5, -29, 0.5, 0.9, 5, 5, MOSS, { win: 3 }); k.gal(34, 0.5, 52, 0.5, 0.9, 5, 5, MOSS, { win: 3 });
        k.slab(89.7, 0.5, 0, 37, 27, 1, MOSS); k.cloister(89.7, 0.5, 1, 34, 24, 4.4, 5.4, MOSS, { win: 3 }); k.gal(74, 0.5, 105, 0.5, 1, 4.4, 5.8, MOSS, { win: 3 }); k.gal(89.7, -10, 89.7, 11, 1, 4.4, 5.6, MOSS, { win: 3 });
        k.tree(31, -26, 5.4, 31); k.tree(-26, 22, 5, 33); k.tree(38, 14, 0.9, 30); k.tree(-30, -34, 0.9, 28); k.rubble(32, 28, 0.9, 9, 16, MOSS); k.rubble(-34, 20, 0.9, 7, 12, MOSS);
      },
      site(k) { k.fence(6, 0, 0, 238, 224, 3.6, 1.2, LAT, 30); k.gate(131, 1, 0, 0, 40, 20, 13, MOSS, { t: 0 }); k.tree(127, -8.5, 7, 27); k.gate(-114, 0, 0, 2, 40, 18, 13, MOSS, { t: 0 }); k.slab(-75, 1, 0, 50, 4, 1.2, MOSS); k.gate(115.6, 23, 0, 0, 5, 12, 7, MOSS, { t: 0 }); k.at(-411, 4.5, 0, 0, () => thomGate(k, 2, 0, 0.64, MOSS)); k.at(595, 2, 0, 0, () => thomGate(k, 0, 0, 0.64, MOSS)); } },
    'banteay-kdei': { at: [4271, -1245], rot: 4.5, size: 106, h: 17,
      core(k) {
        k.slab(0, 0, 0, 66, 51, 0.9, LAT); k.cloister(0, 0, 0.9, 62, 47, 5, 5, MOSS, {}); k.cloister(0, 0, 0.9, 34, 30, 4, 4.8, MOSS, {}); const T = (x, y, w, h, s) => k.tower(x, y, 0.9, w, h, s || 'lotus', MOSS, { n: 4 });
        PM.forEach((s, i) => { T(s[0] * 28.5, s[1] * 21, 6.6, i === 2 ? 9 : 13, i === 2 ? 'stub' : 'lotus'); T(s[0] * 15, s[1] * 13, 5.6, 12); }); [0, 1, 2, 3].forEach(d => k.gate(DIR[d][0] * 28.5, DIR[d][1] * 21, 0.9, d, 13, 10, 13, MOSS, {})); T(0, 0, 7.6, 16);
        k.slab(51, 3, 0, 28, 23, 0.9, MOSS); k.cloister(51, 3, 0.9, 25, 20, 3.6, 5, MOSS, { win: 3 }); k.gal(33, 1, 40, 2, 0.9, 4, 4.6, MOSS, {}); k.tree(-22, 8, 0.9, 25); k.tree(22, -31, 0, 27);
      },
      site(k) { [[-75, -4, 2], [120, 5, 0], [33, -78, 3], [12, 80, 1]].forEach(g => k.gate(g[0], g[1], 0, g[2], 23, 17, 12, MOSS, {})); [[368, 0, 0], [-347, 1, 2]].forEach(g => k.at(g[0], g[1], 0, 0, () => thomGate(k, g[2], 0, 0.86, MOSS))); } },
    'srah-srang': { at: [4794, -1201], rot: 3, size: 46, h: 4, core(k) { k.slab(-8, 0, 0, 24, 23, 1.8, SAND); k.slab(8, 0, 0, 13, 13, 1.8, SAND); k.stair(14, 0, -0.4, 1.8, 0, 9, 6, SAND); [[13, 5.6], [13, -5.6], [3, 10], [3, -10]].forEach(p => k.fig(p[0], p[1], 1.8, 2.4, GREY)); [-1, 1].forEach(s => k.box(5, s * 6.2, 1.8, 16, 0.6, 0.9, GREY)); } },
    'prasat-kravan': { at: [4419, -2376.5], size: 38, h: 15, core(k) { k.slab(0, 0, 0, 11, 35, 1.2, BRICK); [[0, 7, 14, 'brick'], [7.1, 5.6, 9, 'brick'], [-7.1, 5.6, 9, 'brick'], [13.6, 5, 6.4, 'stub'], [-13.6, 5, 6.4, 'stub']].forEach(t => k.tower(0, t[0], 1.2, t[1], t[2], t[3], BRICK, { doors: [0], porch: 0.12, n: 4 })); }, site(k) { k.gate(38.5, 0.5, 0, 0, 21, 20, 6, LAT, { t: 0 }); } },
    'bat-chum': { at: [5272, -1804], rot: 6, size: 32, h: 12, core(k) { k.slab(0, 0, 0, 12, 30, 1.2, LAT); [0, 10, -10].forEach(y => k.tower(0, y, 1.2, 5.8, y ? 9.4 : 10.8, 'brick', BRICK, { doors: [0, 2] })); } },

    'phnom-bakheng': { at: [-317, -1927], size: 84, h: 24, hill: 1,
      core(k) {
        const T = [[77, 73], [70.5, 66.5], [64, 60], [57.5, 53.5], [51, 47]], z = k.pyr(0, 0, 0, T.map(t => [t[0], t[1], 2.6]), SAND); k.stairs4(0, 0, 0, z, 25.5, 23.5, 7, 13.5, SAND);
        T.forEach((t, i) => { const zz = i * 2.6 + 2.6, a = t[0] / 2 - 1.9, b = t[1] / 2 - 1.9; if (i > 3) return; PM.forEach(s => { k.tower(s[0] * a, s[1] * b, zz, 2.6, 4.6, 'brick', SAND, { doors: [], n: 2 }); k.tower(s[0] * a, s[1] * 6.4, zz, 2.6, 4.6, 'brick', SAND, { doors: [], n: 2 }); k.tower(s[0] * 6.4, s[1] * b, zz, 2.6, 4.6, 'brick', SAND, { doors: [], n: 2 }); }); });
        PM.forEach(s => k.tower(s[0] * 13, s[1] * 13, z, 5.8, 6.4, 'stub', SAND)); k.slab(0, 0, z, 13, 12, 1, SAND); k.tower(0, 0, z + 1, 9, 9.6, 'stub', SAND, { porch: 0.24 });
        const B = (x, y) => k.tower(x, y, 0, 4.6, 7.4, 'brick', BRICK, { doors: [], n: 2 }); [-49, 49].forEach(x => [-40, -30, -22, 22, 30, 40].forEach(y => B(x, y))); [-46, 46].forEach(y => [-37, -28, -18, 18, 28, 37].forEach(x => B(x, y)));
      },
      site(k) { k.fence(12, 0, 0, 194, 124, 2.6, 1.2, LAT, 14); [[85, 18], [85, -24]].forEach(p => k.lib(p[0], p[1], 0, 8, 7, 7, SAND)); k.gate(-85, 0, 0, 2, 20, 12, 8, LAT, { t: 0 }); k.gate(108, 0, 0, 0, 20, 12, 8, LAT, { t: 0 }); } },
    'baksei-chamkrong': { at: [-79.5, -1765], size: 30, h: 26, core(k) { const z = k.pyr(0, 0, 0, [[27, 27, 3.2], [22.6, 22.6, 3.1], [18.6, 18.6, 3], [15, 15, 2.9]], LAT); k.stairs4(0, 0, 0, z, 7.2, 7.2, 4, 7.4, LAT); k.slab(0, 0, z, 10.5, 10.5, 1, SAND); k.tower(0, 0, z + 1, 8, 13, 'brick', BRICK, { porch: 0.16 }); } },
    'prasat-bei': { at: [-264, -1662], size: 30, h: 12, core(k) { k.slab(0, 0, 0, 12, 28, 1.6, LAT); k.tower(0, 0, 1.6, 6.6, 10.4, 'brick', BRICK, { doors: [0, 2] }); k.tower(0, 9.4, 1.6, 5.6, 5.4, 'stub', BRICK, { doors: [0] }); k.tower(0, -9.4, 1.6, 5.6, 6.6, 'stub', BRICK, { doors: [0] }); } },
    'thma-bay-kaek': { at: [6, -1659], size: 15, h: 8, core(k) { k.slab(0, 0, 0, 13, 13, 1.4, LAT); k.tower(0, 0, 1.4, 6.6, 6.4, 'stub', BRICK, { doors: [0] }); k.rubble(0, 0, 1.4, 6.4, 6, BRICK); } },
    'ta-prohm-kel': { at: [-39, -2830], size: 12, h: 12, core(k) { k.slab(0, 0, 0, 8, 8, 1, SAND); k.tower(0, 0, 1, 5.4, 11, 'lotus', GREY, { n: 4, porch: 0.2 }); } },
    'hospital-chapel': { at: [2360, 454], size: 14, h: 12, core(k) { k.slab(0.5, 0, 0, 12, 11, 1.5, SAND); k.tower(-1, 0, 1.5, 5.8, 10.6, 'lotus', GREY, { n: 4 }); k.gal(1.5, 0, 6, 0, 1.5, 3.6, 4, SAND, { ends: 2 }); } },
    kutisvara: { at: [4429, -775], size: 26, h: 8, core(k) { k.slab(0, 0, 0, 10, 24, 0.9, LAT); k.tower(0, 0, 0.9, 5.4, 7.4, 'stub', BRICK, { doors: [0] }); k.tower(0, 8.4, 0.9, 4.8, 4.8, 'stub', BRICK, { doors: [0] }); k.tower(0, -8.4, 0.9, 4.8, 5.4, 'stub', BRICK, { doors: [0] }); k.rubble(0, 0, 0, 12, 9, BRICK); } },
    'spean-thma': { at: [2230, 554], size: 46, h: 6, core(k) { for (let i = 0; i < 15; i++) k.box(-21 + i * 3, 0, 0, 1.8, 5, 3.4, SAND, 0.95); k.box(0, 0, 3.4, 45, 5.4, 1.1, SAND); [-1, 1].forEach(s => k.box(0, s * 2.4, 4.5, 45, 0.5, 0.6, SAND)); k.water(0, 0, 0.1, 44, 22); } },

    'preah-khan': { at: [1367, 2290], rot: 1.5, size: 150, h: 20,
      core(k) {
        k.slab(0, 0, 0, 90, 80, 0.9, LAT); k.cloister(0, 0, 0.9, 86, 75, 5.6, 5.8, MOSS, {}); k.cloister(0, 0, 0.9, 58, 52, 4.6, 5.4, MOSS, {}); const T = (x, y, w, h, s) => k.tower(x, y, 0.9, w, h, s || 'lotus', MOSS, { n: 4 });
        PM.forEach((s, i) => { T(s[0] * 40, s[1] * 34.5, 6.6, 12, i % 2 ? 'stub' : 'lotus'); T(s[0] * 26.5, s[1] * 23.5, 6.4, 13); T(s[0] * 13, s[1] * 12, 5, 9.5, 'stub'); }); [0, 1, 2, 3].forEach(d => { k.gate(DIR[d][0] * 40, DIR[d][1] * 34.5, 0.9, d, 16, 12, 14, MOSS, {}); k.gate(DIR[d][0] * 26.5, DIR[d][1] * 23.5, 0.9, d, 9, 8, 12, MOSS, {}); k.gal(DIR[d][0] * 5, DIR[d][1] * 5, DIR[d][0] * 23, DIR[d][1] * 21, 0.9, 4.6, 5, MOSS, { win: 3 }); }); T(0, 0, 8.4, 18);
        k.slab(73, 2, 0, 42, 33, 1, MOSS); k.cloister(73, 2, 1, 38, 29, 4.6, 5.4, MOSS, { win: 3 }); [[61, -7], [61, 11], [85, -7], [85, 11]].forEach(p => k.tower(p[0], p[1], 1, 4, 9, 'lotus', MOSS, { n: 3, doors: [] })); k.gal(46, 0, 54, 1, 0.9, 5, 5, MOSS, {});
        k.slab(49, 53, 0, 24, 21, 1, SAND); for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) k.loft([[k.oval(40 + i * 4.5, 46.5 + j * 4.4, 0.62, 0.62, 7), 1, 0.8], [k.oval(40 + i * 4.5, 46.5 + j * 4.4, 0.58, 0.58, 7), 5.4, 1]], SAND, true); k.box(49, 53, 5.4, 21, 16.5, 0.9, SAND); k.box(49, 53, 6.3, 17, 13, 3, SAND, 0.94); k.box(49, 53, 9.3, 19, 15, 0.8, SAND); k.tree(-33, 44, 0, 30); k.tree(94, -20, 0, 28);
      },
      site(k) { k.fence(0, 1, 0, 219, 168, 4.4, 1.3, LAT, 26); [[111, 1, 0], [-113, -2, 2]].forEach(g => k.gate(g[0], g[1], 0, g[2], 42, 20, 14, MOSS, { sides: [-14, 14] })); [[10, 88, 1], [10, -88, 3]].forEach(g => k.gate(g[0], g[1], 0, g[2], 26, 16, 12, MOSS, {})); k.lib(246, 14, 0, 19, 8, 9, SAND); [[506.5, -5, 0], [-337, 3, 2], [-2, 334, 1], [-2, -337, 3]].forEach(g => k.gate(g[0], g[1], 0, g[2], 34, 14, 14, MOSS, { sides: [-11, 11] })); } },
    'neak-pean': { at: [3880.5, 2431.5], rot: 1.5, size: 116, h: 13,
      core(k) {
        k.pond(0, 0, 0, 66, 64, 3.4, 1.2, SAND); [[0, 1, 50], [0, -1, 50], [1, 0, 51], [-1, 0, 51]].forEach((s, i) => { k.pond(s[0] * s[2], s[1] * s[2], 0, 23, 23, 2.2, 1.2, SAND); k.at(s[0] * 36, s[1] * 35.5, 0, i > 1 ? 0 : 90, () => k.gal(0, -3.6, 0, 3.6, 1, 4, 4.2, SAND, { ends: 1, simple: 1 })); });
        for (let i = 0; i < 6; i++) { const r = 11.4 - i * 1.15, z = 0.2 + i * 0.62; k.loft([[k.oval(0, 0, r, r, 20), z, 0.78], [k.oval(0, 0, r, r, 20), z + 0.62, 1.02]], SAND); } k.tower(0, 0, 3.9, 5.8, 9.6, 'lotus', SAND, { n: 4, porch: 0.12, fine: 1 });
        k.loft([[k.rect(17.5, 0, 3.4, 1.4), 0.4, 0.8], [k.rect(17.5, 0, 3, 1.3), 2.6, 1]], GREY); k.loft([[k.rect(15, 0, 0.7, 0.7), 2.4, 0.9], [k.rect(14, 0, 0.9, 0.6), 4.6, 1.04]], GREY);
      } },
    'ta-som': { at: [5847, 2585], rot: 3, size: 62, h: 16, core(k) { k.slab(0, 0, 0, 40, 32, 0.8, LAT); k.cloister(0, 0, 0.8, 36, 28, 3.6, 4.2, MOSS, {}); [0, 1, 2, 3].forEach(d => k.gate(DIR[d][0] * 16.4, DIR[d][1] * 12.4, 0.8, d, 9, 8, 10, MOSS, {})); PM.forEach((s, i) => k.tower(s[0] * 16.4, s[1] * 12.4, 0.8, 4.6, 7, i % 2 ? 'stub' : 'lotus', MOSS, { n: 3, doors: [] })); k.faces(0, 0, 0.8, 7.4, 14, MOSS); k.tree(-13, 21, 0, 23); },
      site(k) { k.gate(76, -1, 0, 0, 12, 9, 11, MOSS, {}); k.gate(-37, 0, 0, 2, 12, 9, 11, MOSS, {}); [[142, 0, 0], [-97, 0, 2]].forEach(g => k.at(g[0], g[1], 0, 0, () => thomGate(k, g[2], 0, 0.62, MOSS))); k.tree(142, 1.5, 11, 18); } },
    'east-mebon': { at: [6621, 599], rot: 2, size: 126, h: 25,
      core(k) {
        k.slab(0, 0, 0, 124, 122, 3, LAT); k.fence(0, 0, 3, 108, 104, 2.4, 1.3, LAT, 7); k.slab(0, 0, 3, 74, 72, 2.6, LAT); k.fence(0, 0, 5.6, 70, 68, 2, 1, LAT, 5); k.slab(0, 0, 5.6, 34, 33, 3.2, SAND);
        [0, 1, 2, 3].forEach(d => { const e = DIR[d]; k.gate(e[0] * 54, e[1] * 52, 3, d, 16, 10, 8, LAT, { t: 0 }); k.gate(e[0] * 35, e[1] * 34, 5.6, d, 11, 7, 6.4, LAT, { t: 0 }); }); k.stairs4(0, 0, 0, 3, 62, 61, 8, 5, LAT); k.stairs4(0, 0, 5.6, 8.8, 17, 16.5, 5, 4, SAND);
        [[25, 9], [25, -9], [-25, 9], [-25, -9], [10, 24], [-10, 24], [10, -24], [-10, -24]].forEach(p => k.tower(p[0], p[1], 5.6, 4.6, 8, 'brick', BRICK, { doors: [], n: 3 })); PM.forEach(s => { k.tower(s[0] * 10.6, s[1] * 10.4, 8.8, 7.4, 12.4, 'brick', BRICK, { doors: [0] }); [[58, 57, 3], [35, 34, 5.6]].forEach(e => { const x = s[0] * e[0], y = s[1] * e[1]; k.loft([[k.rect(x, y, 1.6, 1.3), e[2], 0.78], [k.rect(x, y, 1.7, 1.4), e[2] + 1.8, 1], [k.rect(x + s[0] * 0.4, y + s[1] * 0.4, 0.9, 0.8), e[2] + 2.7, 1.06]], GREY); }); }); k.slab(0, 0, 8.8, 11, 11, 1, SAND); k.tower(0, 0, 9.8, 8.8, 15.2, 'brick', BRICK, { doors: [0] });
      } },
    'pre-rup': { at: [6666.5, -687.5], rot: 2, size: 124, h: 29,
      core(k) {
        k.fence(5, 0, 0, 122, 114, 3, 1.4, LAT, 10); k.fence(5.5, -1, 0, 90, 76, 2.2, 1.2, LAT, 8); const z = k.pyr(0, 0, 0, [[50, 46, 4], [42, 39, 4], [35, 33, 4]], LAT); k.stairs4(0, 0, 0, z, 17.5, 16.5, 7, 15, SAND);
        PM.forEach(s => { [[22.8, 20.8], [22.8, 9], [9, 20.8]].forEach(p => k.tower(s[0] * p[0], s[1] * p[1], 4, 2.9, 4.8, 'brick', BRICK, { doors: [], n: 2 })); k.tower(s[0] * 11.5, s[1] * 11.3, z, 7, 12.6, 'brick', BRICK, { doors: [0] }); }); k.slab(0, 0, z, 13, 13, 1.6, SAND); k.tower(0, 0, z + 1.6, 9.8, 15.4, 'brick', BRICK, { doors: [0, 1, 2, 3], porch: 0.12 });
        [-42, -29.5, -17.4, 28, 41].forEach(y => k.tower(57.5, y, 0, 8, 14, 'brick', BRICK, { doors: [0] })); k.slab(57.5, 15, 0, 8.4, 8.4, 1, BRICK); [0, 2].forEach(d => k.gate(5 + DIR[d][0] * 61, 0, 0, d, 18, 9, 7.6, LAT, { t: 0 })); [1, 3].forEach(d => k.gate(2, DIR[d][1] * 57, 0, d, 18, 9, 7.6, LAT, { t: 0 })); [[50.5, 0, 0], [-39.5, 0, 2], [2, 37, 1], [2, -39, 3]].forEach(g => k.gate(g[0], g[1], 0, g[2], 10, 7, 6.4, LAT, { t: 0 }));
        [[-33.5, 32.2, -7.3, 32.2], [5.6, 32.1, 25.5, 32.1], [-33.7, -32.3, -6.7, -32.3], [6.3, -32.2, 45.5, -32.2], [-31, 8, -31, 28], [-31, -29, -31, -9], [44, 12, 44, 29], [44, -29, 44, -12]].forEach(g => k.gal(g[0], g[1], g[2], g[3], 0, 4.4, 4.4, LAT, { simple: 1 }));
        [10.8, -11.3].forEach(y => k.tower(35.5, y, 0, 7, 9.5, 'stub', BRICK, { doors: [0] })); k.slab(40, 0, 0, 5, 3.4, 1, SAND); k.box(44, 32.4, 0, 2.8, 2.8, 3.4, LAT);
      } },
    'banteay-prei': { at: [1915, 3117], rot: 3, size: 42, h: 12, core(k) { k.slab(0, 0, 0, 38, 27, 0.8, LAT); k.cloister(0, 0, 0.8, 35, 24, 3.2, 3.8, MOSS, {}); PM.forEach(s => k.tower(s[0] * 15.6, s[1] * 10.2, 0.8, 4, 6.4, 'lotus', MOSS, { n: 3, doors: [] })); [0, 2].forEach(d => k.gate(d ? -16 : 16, 0, 0.8, d, 9, 7, 8.6, MOSS, {})); k.tower(0, 0, 0.8, 5.8, 10.6, 'lotus', MOSS, { n: 4 }); } },
    'banteay-thom': { at: [-1557, 3576], rot: 5, size: 56, h: 13, core(k) { k.slab(0, 0, 0, 48, 40, 0.8, LAT); k.cloister(0, 0, 0.8, 44, 36, 3.6, 4, MOSS, {}); [0, 9.6, -9.6].forEach(y => k.tower(-4, y, 0.8, y ? 5.2 : 6.4, y ? 9.6 : 12, 'lotus', MOSS, { n: 4 })); [0, 2].forEach(d => k.gate(d ? -20 : 20, 0, 0.8, d, 11, 8, 9, MOSS, {})); k.lib(9, -8, 0.8, 8, 4.6, 5.4, MOSS); k.tree(16, 14, 0, 21); } },
    'krol-ko': { at: [3949, 2988], rot: 2.5, size: 32, h: 14, core(k) { k.slab(0, 0, 0, 15, 14, 1.2, SAND); k.tower(0, 0, 1.2, 7.2, 12.4, 'lotus', GREY, { n: 4, porch: 0.24 }); k.lib(6, -11.5, 0, 7, 4, 5, LAT); k.gate(17, 0, 0, 0, 9, 7, 7, MOSS, { t: 0 }); k.gal(4, 0, 9, 0, 1.2, 4, 4.4, SAND, { ends: 2 }); } },
    'leak-neang': { at: [6856, -586], size: 12, h: 11, core(k) { k.slab(0, 0, 0, 8.4, 8.4, 1, LAT); k.tower(0, 0, 1, 5.6, 10, 'brick', BRICK, { doors: [0] }); } },
    'prasat-prei': { at: [1962, 2953], size: 24, h: 13, core(k) { k.slab(0, 0, 0, 21, 14, 1.5, LAT); k.tower(-3.4, 0, 1.5, 6.4, 11, 'lotus', GREY, { n: 4 }); k.gal(0, 0, 8, 0, 1.5, 4.4, 4.8, SAND, { ends: 2 }); k.gate(20, 0, 0, 0, 9, 7, 6.6, MOSS, { t: 0 }); } },
    'tonle-snguot': { at: [-17, 2037], size: 22, h: 7, core(k) { k.slab(0, 0, 0, 12, 11, 1.2, LAT); k.tower(0, 0, 1.2, 5.6, 5.4, 'stub', LAT, { doors: [0] }); k.gate(15, 0, 0, 0, 8, 6, 4, LAT, { t: 0 }); k.rubble(4, 0, 0, 13, 12, LAT); } },

    bakong: { at: [12462, -11641], size: 126, h: 31,
      core(k) {
        const T = [[66, 66, 3], [58, 58, 2.9], [50, 50, 2.8], [42, 42, 2.7], [22, 21, 2.6]], z = k.pyr(0, 0, 0, T, SAND); k.stairs4(0, 0, 0, 11.4, 21, 21, 7, 13.5, SAND); k.stairs4(0, 0, 11.4, z, 11, 10.5, 4.6, 4, SAND);
        for (let i = 0; i < 12; i++) { const a = i / 12 * 4, q = Math.floor(a), f = (a - q) * 2 - 1 + 0.33, e = DIR[q], x = e[0] * 19 - e[1] * f * 17, y = e[1] * 19 + e[0] * f * 17; k.tower(x, y, 11.4, 2.4, 3.8, 'lotus', SAND, { n: 2, doors: [] }); }
        k.tower(0, 0, z, 9.6, 17, 'lotus', SAND, { fine: 1, n: 6, porch: 0.2 }); [[-16.5, 45.5, 8], [18, 47, 9.4], [49, 28, 9.4], [49.5, -27.5, 9.4], [20.5, -47.5, 9], [-16.5, -46.5, 8.4], [-50, 17, 8.4], [-49.5, -18.5, 8.4]].forEach((p, i) => { k.slab(p[0], p[1], 0, 15, 15, 1.4, SAND); k.tower(p[0], p[1], 1.4, p[2], i === 6 ? 7 : 14, i === 6 ? 'stub' : 'brick', BRICK, { doors: [0], porch: 0.2 }); });
      },
      site(k) { k.fence(6, 0, 0, 160, 122, 2.4, 1.2, LAT, 18); [[81, 24, 0], [-75, 0, 2]].forEach(g => k.gate(g[0], 0, 0, g[2], 26, 10, 7, LAT, { t: 0 })); [[62, 79, 42, 13], [104, 33, 28, 16], [112, 54, 17, 14]].forEach(h => k.house(h[0], h[1], 0, h[2], h[3], 12, WHITE)); } },
    'preah-ko': { at: [12327, -10759.5], size: 34, h: 15, core(k) { k.slab(0, 0, 0, 25, 32, 1.4, SAND); [[6, 9.6, 6.8, 12.4], [6, 0, 7, 13.6], [6, -9.6, 6.8, 12.4], [-6.4, 7, 5.6, 9.8], [-6.4, -0.6, 5.6, 10.4], [-6.4, -9.8, 5.6, 9.8]].forEach(t => k.tower(t[0], t[1], 1.4, t[2], t[3], 'brick', BRICK, { doors: [0], porch: 0.14 })); [9.6, 0, -9.6].forEach(y => { k.stair(12.5, y, 0, 1.4, 0, 4, 2.4, SAND); k.loft([[k.rect(18, y, 1.5, 0.8), 0, 0.8], [k.rect(18, y, 1.4, 0.7), 1.3, 1], [k.rect(17.4, y, 0.5, 0.4), 2, 1.06]], SAND); }); } },
    lolei: { at: [12455, -9789], size: 46, h: 16, core(k) { k.slab(0, 0, 0, 42, 38, 1.5, LAT); [[9, 8.4, 14, 'brick'], [9, -8.4, 13, 'brick'], [-9, 8.4, 6, 'stub'], [-9, -8.4, 9.4, 'stub']].forEach(t => k.tower(t[0], t[1], 1.5, 7.2, t[2], t[3], BRICK, { doors: [0], porch: 0.14 })); [0, 2].forEach(d => k.stair(d ? -21 : 21, 0, 0, 1.5, d, 6, 3, LAT)); }, site(k) { k.house(-39, 24, 0, 17, 22, 12, WHITE); k.house(-1, 35, 0, 20, 10, 9, WHITE); k.house(14, -26, 0, 27, 12, 9, WHITE); } },
    'prei-monti': { at: [12183, -12503], size: 32, h: 11, core(k) { k.slab(0, 0, 0, 13, 29, 1.4, LAT); [0, 9.4, -9.4].forEach(y => k.tower(0, y, 1.4, y ? 5.6 : 6.8, y ? 7 : 9, 'stub', BRICK, { doors: [0] })); } },
    'west-mebon': { at: [-6364, -775], size: 106, h: 9,
      core(k) { k.fence(0, 0, 0.6, 98, 98, 3.2, 1.4, SAND, 0); [0, 2].forEach(d => [-32, 0, 32].forEach(y => k.gate(d ? -49 : 49, y, 0.6, d, 9, 7, 8, SAND, {}))); [1, 3].forEach(d => [-32, 0, 32].forEach(x => k.gate(x, d === 1 ? 49 : -49, 0.6, d, 9, 7, 8, SAND, {}))); k.water(0, 0, 0.7, 86, 86); k.slab(28, 0, 0.5, 42, 7, 1.4, SAND, 0.2); k.slab(2, 0, 0.5, 14, 14, 1.8, SAND); k.box(1, 0, 2.3, 4, 4, 1, SAND); },
      site(k) { const I = [[-86, -88], [88, -90], [88, -65], [119, -34], [132, 6], [117, 43], [91, 61], [90, 92], [-85, 94]]; k.loft([[I.map(p => [p[0] * 1.02, p[1] * 1.02]), 0, 0.8], [I, 0.55, 1]], GRASS); } },
    'ak-yum': { at: [-8900, -1828], size: 20, h: 8, core(k) { const z = k.pyr(0, 0, 0, [[17, 17, 1.6], [12.5, 12.5, 1.4]], BRICK); k.tower(0, 0, z, 6.4, 4.4, 'stub', BRICK, { doors: [0] }); k.rubble(0, 0, 0, 11, 10, BRICK); } },

    'banteay-srei': { at: [11261.5, 17431.5], size: 42, h: 11,
      core(k) {
        k.fence(0, 0, 0, 37, 33, 2.4, 1, LAT, 0); [[18.5, 0], [-18.5, 0]].forEach((g, i) => k.gate(g[0], 0, 0, i ? 2 : 0, 10, 7.4, 7.6, PINK, { t: 0 })); k.fence(0, 0, 0, 27, 25, 1.3, 0.9, BRICK, 5); k.gate(13.5, 0, 0, 0, 5.4, 4.6, 5.6, PINK, { t: 0 }); k.slab(-2, 0, 0, 13, 20, 1, PINK); k.slab(6, 0, 0, 10, 8, 1, PINK);
        [[0, 4.8, 10], [6.6, 4, 8.4], [-6.6, 4, 8.4]].forEach(t => k.tower(-3, t[0], 1, t[1], t[2], 'lotus', PINK, { fine: 1, n: 4, porch: 0.2 })); k.gal(-0.5, 0, 8.5, 0, 1, 4.4, 4.6, PINK, { ends: 2, win: 3, step: 1.8 }); [9.2, -9.2].forEach(y => k.lib(10.5, y, 0, 6.4, 4.4, 5.8, PINK));
      },
      site(k) { k.fence(3, 0, 0, 108, 92, 2.2, 1, LAT, 9); k.gate(57, 0, 0, 0, 13, 9, 6.6, PINK, { t: 0 }); k.gate(-51, 0, 0, 2, 11, 8, 6.4, PINK, { t: 0 }); k.slab(96, 0, 0, 64, 5, 0.8, LAT, 0.1); k.gate(131, 0, 0, 0, 13, 10, 7, PINK, { t: 0 }); } },
    'banteay-samre': { at: [10841.5, 107], rot: 6, size: 86, h: 21,
      core(k) { k.slab(0, 0, 0, 84, 80, 1.2, LAT); k.cloister(0, 0, 1.2, 81, 77, 5, 5.6, SAND, { step: 3 }); [0, 1, 2, 3].forEach(d => { k.gate(DIR[d][0] * 38, DIR[d][1] * 36, 1.2, d, 18, 13, 11, SAND, { t: 0 }); k.gate(DIR[d][0] * 20, DIR[d][1] * 17, 1.2, d, 10, 8, 10, SAND, { t: 'lotus' }); }); k.cloister(0, 0, 1.2, 43, 37, 3.4, 4, SAND, {}); k.slab(2, 0, 1.2, 24, 11, 1.4, SAND); k.tower(-2, 0, 2.6, 8.8, 18.4, 'lotus', SAND, { fine: 1, n: 6, porch: 0.24 }); k.gal(3, 0, 15, 0, 2.6, 5.4, 6, SAND, { ends: 2, win: 3 }); [10.4, -10.4].forEach(y => k.lib(9, y, 1.2, 8, 4.4, 5.6, SAND)); } },

    /* Кбал Спеан: линия реки снята с OpenStreetMap, камни и рельефы условные */
    'kbal-spean': { at: [16992, 27070], size: 150, h: 18, hill: 1,
      core(k) {
        river(k, [[-41, 66, 6.4, 2.4], [-43.8, 40, 6.1, 2.4], [-43.6, 30, 6, 2.5], [-41, 12, 5.8, 3.4], [-39.6, 3, 5.6, 4.6], [-39.5, 2.4, 5, 4.6], [-37, -8, 4.8, 4.8], [-23, -18, 4.6, 5], [-9, -26, 4.4, 4.2], [-8, -26.6, 3.8, 4.2], [6, -37, 3.6, 3.6], [25, -52, 3.3, 3.8], [37.6, -63, 3.1, 4.2]], { bank: 11 });
        k.at(38.4, -63.7, 0, -41, () => { k.quad([-1, -4.2, 3.1], [2.4, -4.8, 0.3], [2.4, 4.8, 0.3], [-1, 4.2, 3.1], WHITE, 1.08); k.loft([[k.oval(9, 0, 10, 8.6, 12), -0.4, 0.8], [k.oval(9, 0, 9.6, 8.2, 12), 0.3, 0.95]], ROCK); k.fan(k.oval(9, 0, 8, 6.8, 12), 0.36, WATER, 1.02); });
        /* природный мост: плита поперёк русла */
        k.loft([[k.oval(-43.6, 32.4, 8.4, 3.6, 10, 0.2), 6.9, 0.72], [k.oval(-43.6, 32.4, 8.8, 4, 10, 0.2), 7.6, 0.95], [k.oval(-43.6, 32.4, 7.8, 3.3, 10, 0.2), 8.2, 1.08]], ROCK);
        /* поля лингамов и лингамы в раме с носиком */
        for (let i = 0; i < 7; i++) for (let j = 0; j < 4; j++) linga(k, -42.4 + j * 2.1 + i * 0.35, 1 - i * 1.9, 4.8, 0.62);
        k.at(-21, -19.4, 4.4, -30, () => { k.box(0, 0, 0, 5.6, 5.6, 0.6, SAND); k.box(3.6, 0, 0, 2, 1.1, 0.6, SAND); [[0, 0], [1.6, 1.6], [-1.6, 1.6], [-1.6, -1.6], [1.6, -1.6]].forEach(p => linga(k, p[0], p[1], 0.6, 0.55)); });
        /* скалы с рельефами: Вишну у моста, Шива и Ума ниже */
        [[-47.6, 21, 78, 6.4], [1.4, -40.4, 143, 4.2]].forEach(r => k.at(r[0], r[1], r[3], r[2], () => { k.loft([[k.rect(0, 0, 3.4, 1.4), -0.6, 0.74], [k.rect(0, 0.1, 3.1, 1.1), 1.9, 1.04]], ROCK); k.quad([-2.6, -1.42, 0.1], [2.6, -1.42, 0.1], [2.5, -1.2, 1.5], [-2.5, -1.2, 1.5], SAND, 0.98, 1.08); }));
        [[-58, 50, 17], [-28, 40, 19], [-56, 4, 18], [-22, 4, 16], [-34, -34, 18], [8, -14, 19], [-8, -46, 16], [34, -34, 18], [16, -70, 17], [58, -52, 16]].forEach((t, i) => k.tree(t[0], t[1], -0.5, t[2]));
      } },
    'angkor-museum': { at: [73, -8270], rot: -6, size: 125, h: 26, core(k) { k.box(0, 0, 0, 104, 66, 9, WHITE); for (let i = 0; i < 9; i++) k.box(-46 + i * 11.5, -33.6, 1.5, 6, 1, 6, GLASS); k.house(-30, 0, 9, 34, 50, 9, WHITE); k.house(32, 0, 9, 34, 50, 9, WHITE); k.loft([[k.oval(0, 0, 13, 13, 16), 9, 0.85], [k.oval(0, 0, 12, 12, 16), 13, 1], [k.oval(0, 0, 9, 9, 16), 17, 1.02], [k.oval(0, 0, 4.6, 4.6, 16), 22, 1.05], [k.oval(0, 0, 0.3, 0.3, 16), 28, 1.1]], TILE); k.house(12, 76, 0, 60, 48, 13, WHITE); } },
    'phnom-bok': { at: [13459, 2761], rot: 2.5, size: 50, h: 14, hill: 1, core(k) { k.box(0, 0, -12, 51, 44, 12, LAT, 0.85); k.slab(0, 0, 0, 52, 45, 1, LAT); k.cloister(0, 0, 1, 47, 40, 3, 3, LAT, { simple: 1, win: 0 }); k.slab(-5, 0, 1, 11, 31, 1.4, SAND); [0, 10, -10].forEach(y => k.tower(-5, y, 2.4, 7, y ? 9 : 10.4, 'stub', SAND, {})); [-13, -5, 5, 13].forEach(y => k.lib(11, y, 1, 5, 4, 5, SAND)); } },
    'phnom-krom': { at: [-5061, -17219], rot: 1, size: 54, h: 14, hill: 1, core(k) { k.box(0, 0, -12, 55, 51, 12, LAT, 0.85); k.slab(0, 0, 0, 56, 52, 1, LAT); k.fence(0, 0, 1, 50, 46, 2.6, 1.2, LAT, 9); k.slab(-3, 0, 1, 10, 31, 1.4, SAND); [0, 10.5, -10.5].forEach(y => k.tower(-3, y, 2.4, 6.8, y ? 9 : 10.4, 'stub', SAND, {})); [13, 6, -6, -12.4].forEach(y => k.lib(18, y, 1, 5, 4, 5, BRICK)); } },
    'wat-athvea': { at: [-1947, -13011], size: 62, h: 16, core(k) { k.slab(0, 0, 0, 62, 45, 0.8, LAT); k.fence(0, 0, 0.8, 58, 41, 2.8, 1.1, LAT, 9); k.slab(2, 0, 0.8, 30, 14, 2, SAND); k.tower(8, 0, 2.8, 9, 12, 'stub', SAND, { porch: 0.24 }); k.gal(4, 0, -12, 0, 2.8, 6.4, 6.6, SAND, { ends: 2, win: 3 }); [[-16, 12], [-16, -12], [18, 12], [18, -12]].forEach(p => k.lib(p[0], p[1], 0.8, 8, 4.6, 6, SAND)); k.gate(-29, 0, 0.8, 2, 15, 9, 9, SAND, { t: 0 }); }, site(k) { k.house(52, 54, 0, 32, 17, 16, WHITE); } },
    'chau-srei-vibol': { at: [17657, -2547], size: 60, h: 13, core(k) { k.slab(0, 0, 0, 23, 13, 1.6, LAT); k.tower(-3, 0, 1.6, 6.6, 8.4, 'stub', SAND, { porch: 0.3 }); k.gal(1, 0, 9, 0, 1.6, 4.6, 4.8, SAND, { ends: 2 }); k.slab(48, -18.5, 0, 40, 38, 1.4, LAT); k.cloister(48, -18.5, 1.4, 34, 32, 4, 4.4, SAND, {}); k.tower(48, -18.5, 1.4, 7, 9, 'stub', SAND, {}); k.rubble(20, 4, 0, 14, 12, SAND); }, site(k) { k.house(13, -104, 0, 25, 17, 14, WHITE); } },
    'ticket-office': { at: [2351, -7041], size: 100, h: 24, core(k) { k.box(0, 0, 0, 90, 56, 1.2, WHITE); for (let i = 0; i < 10; i++) [-27, 27].forEach(y => k.box(-40 + i * 8.9, y, 1.2, 1.4, 1.4, 8, WHITE)); k.box(0, 0, 1.2, 74, 42, 8, GLASS); k.loft([[k.rect(0, 0, 48, 31), 9, 0.8], [k.rect(0, 0, 48, 31), 10, 1], [k.rect(0, 0, 30, 14), 16, 1.05], [k.rect(0, 0, 30, 14), 17.5, 0.95], [k.rect(0, 0, 20, 1), 25, 1.1]], TILE); } },

    /* Бенг Меалеа: середина и размеры — по дороге, настилу и рву на OpenStreetMap, контуров здания там нет */
    'beng-mealea': { at: [40093.5, 3809], size: 200, h: 20,
      core(k) {
        k.slab(0, 0, 0, 188, 158, 1.6, LAT); k.cloister(0, 0, 1.6, 181, 152, 7, 6.6, MOSS, { step: 4 }); k.cloister(-14, 0, 1.6, 100, 86, 6, 6.2, MOSS, { step: 4 }); k.cloister(-20, 0, 1.6, 48, 44, 5, 6, MOSS, {}); k.gal(36, 0, 86, 0, 1.6, 5.4, 6, MOSS, { win: 3 }); k.gal(62, -20, 62, 20, 1.6, 5.4, 6, MOSS, { win: 3 }); k.cloister(62, 0, 1.6, 46, 44, 4.6, 5.4, MOSS, {});
        PM.forEach((s, i) => { k.tower(s[0] * 86, s[1] * 72, 1.6, 9, i % 2 ? 9 : 13, i % 2 ? 'stub' : 'lotus', MOSS, { n: 4 }); k.tower(-14 + s[0] * 46, s[1] * 39, 1.6, 8, 11, 'stub', MOSS, {}); }); [0, 1, 2].forEach(d => k.gate(d === 1 ? -20 : DIR[d][0] * 87, DIR[d][1] * 72, 1.6, d, 30, 17, 13, MOSS, { t: d ? 0 : 'lotus' }));
        k.gate(-38, -72, 1.6, 3, 14, 12, 8, MOSS, { t: 0 }); k.rubble(-20, -72, 1.6, 13, 40, MOSS); k.rubble(-20, -84, 0, 9, 16, MOSS); [39, -39].forEach(y => k.lib(54, y, 1.6, 13, 7, 7.4, MOSS)); [-58, 6].forEach(x => k.cloister(x, -57.5, 1.6, 30, 18, 4, 4.8, MOSS, { simple: 1 }));
        k.rubble(-20, 0, 1.6, 15, 34, MOSS); k.tower(-20, 0, 1.6, 12, 9, 'stub', MOSS, {}); [[-50, 24, 27], [22, -30, 29], [36, 33, 25], [-66, -34, 26], [80, 26, 24], [-8, 58, 26]].forEach(t => k.tree(t[0], t[1], 1.6, t[2])); k.slab(124, 0, 0, 58, 9, 1.6, SAND, 0.2);
      },
      site(k) {   /* южная дорога до рва и наги у входа */
        k.slab(-21, -215, 0, 7, 220, 1.1, SAND, 0.15); [-24.6, -17.4].forEach(x => { k.wall(x, -324, x, -106, 1.1, 0.8, 0.5, SAND); [[-105, 1], [-325, -1]].forEach(e => k.loft([[k.rect(x, e[0], 0.5, 0.7), 1, 0.8], [k.rect(x, e[0] + e[1] * 0.4, 1.7, 0.5), 2.8, 1], [k.rect(x, e[0] + e[1] * 0.2, 0.5, 0.35), 4.3, 1.06]], SAND)); });
        [-20.5, -13.5].forEach(x => k.loft([[k.rect(x, -86, 0.6, 0.9), 0, 0.8], [k.rect(x, -86.6, 1.9, 0.6), 2.1, 1], [k.rect(x, -86.4, 0.6, 0.4), 3.9, 1.06]], SAND));
      }, reach: 420 },
    /* Кох Кер: издали — сжатый вид с пирамидой в нуле, вблизи — всё на своих местах по OpenStreetMap; храмы кольца в тех же осях */
    'koh-ker': { at: [73443.4, 37811.2], rot: 14.4, size: 120, h: 40, solo: 1, reach: 4400,
      core(k) { prang(k); k.fence(4, 0, 0, 88, 84, 2.6, 1.2, LAT, 10); [[62, 0, 8, 13], [62, 11, 6.6, 10], [62, -11, 6.6, 10], [74, 6, 6.4, 9.6], [74, -6, 6.4, 9.6]].forEach(t => k.tower(t[0], t[1], 0, t[2], t[3], 'brick', BRICK, { doors: [0] })); k.gate(90, 0, 0, 0, 18, 13, 13, BRICK, { t: 'brick' }); },
      site(k) {
        prang(k); k.stair(10.7, 6, 0, 35, 0, 2.6, 26, WOOD);   /* рядом с древней лестницей — новая деревянная */
        const F = (x0, y0, x1, y1, h, t) => k.wall(x0, y0, x1, y1, 0, h || 3.2, t || 1.2, LAT);   /* ограды: общая, поперечная и вокруг острова */
        F(-51, -73, 339, -73); F(339, 73, -51, 73); F(-51, 73, -51, 4); F(-51, -4, -51, -73); F(339, -73, 339, -8); F(339, 8, 339, 73); F(118, -73, 118, -8); F(118, 8, 118, 73);
        [[202.5, 49.2, 145.5, 34.6], [202.5, -50.8, 145.5, 34], [146.8, 18.4, 34, 27.2], [146.8, -23, 34, 22], [257.8, 19.2, 34.4, 25.6], [257.8, -22.5, 34.4, 23]].forEach(w => k.water(w[0], w[1], 0.25, w[2], w[3])); k.slab(202, -1, 0, 78, 67, 1.4, LAT); k.slab(146.8, -3.6, 0, 35, 9, 1.3, SAND, 0.1); k.slab(257.8, -2.4, 0, 35, 9, 1.3, SAND, 0.1);
        k.fence(202, -1, 1.4, 72, 61, 2.4, 1, LAT, 8); k.slab(191, -1, 1.4, 24, 46, 1.2, SAND); [-19, -10, -1, 8, 17].forEach((y, i) => k.tower(196.5, y, 2.6, i === 2 ? 7.4 : 5.8, i === 2 ? 11.4 : 8.6, i % 2 ? 'stub' : 'brick', BRICK, { doors: [0] })); [-14, -5, 4, 13].forEach((y, i) => k.tower(185.5, y, 2.6, 5.4, 7.6, i % 3 ? 'brick' : 'stub', BRICK, { doors: [0] }));
        [16, -18].forEach(y => k.lib(218, y, 1.4, 8, 5, 6, BRICK)); [[172, 22], [172, 10], [172, -12], [172, -24], [184, 27], [184, -29]].forEach(p => k.tower(p[0], p[1], 1.4, 3.6, 4.6, 'stub', BRICK, { doors: [0] }));
        k.tower(284, 2, 0, 12, 15, 'brick', BRICK, { doors: [0, 2], porch: 0.3 }); k.gate(318, 2, 0, 0, 40, 20, 9, SAND, { t: 0 }); [23, -19].forEach(y => k.gal(312, y, 330, y, 0, 6, 5.6, SAND, { ends: 2, win: 3 }));
        [1, -1].forEach(s => { [[371.5, 21.5], [399, 22.5]].forEach(c => k.cloister(c[0], 1.5 + s * (c[1] - 1.5), 0.4, 25, 13, 4.4, 5, SAND, { simple: 1, step: 2.4 })); }); k.slab(385, 2, 0, 80, 6, 0.5, LAT, 0.1);
        k.loft([[k.oval(-84, 56, 25, 24, 16), -0.5, 0.75], [k.oval(-84, 56, 21, 20, 16), 7, 0.9], [k.oval(-84, 56, 12, 11, 16), 13, 1], [k.oval(-84, 56, 4, 4, 16), 15, 1.05]], GRASS); [[-92, 60, 15], [-80, 48, 14], [-86, 66, 14], [-76, 58, 13]].forEach(t => k.tree(t[0], t[1], 8, t[2])); k.house(-64.5, 57.5, 0, 5, 5, 4, SAND);
        /* храмы кольцевой дороги */
        k.at(-113, -3764, 0, 0, () => { k.fence(0, 0, 0, 78, 66, 2.2, 1, LAT, 7); k.slab(-13.5, 0, 0, 12, 44, 1, LAT); [16, -0.6, -15.5].forEach((y, i) => { k.tower(-13.5, y, 1, 7, i === 1 ? 12 : 10.4, 'brick', BRICK, { doors: [0] }); }); [16, -16.2].forEach(y => { k.tower(11.5, y, 0, 7.4, 8.6, 'brick', BRICK, { doors: [2] }); k.tree(12.5, y - 1, 6.4, 11); }); });
        k.at(380, -3332, 0, 0, () => { k.fence(0, 0, 0, 42, 38, 1.8, 1, LAT, 6); k.slab(0, 0, 0, 13, 12, 1.2, LAT); k.tower(0, 0, 1.2, 8, 13, 'brick', rgb('6E6258'), { doors: [2] }); });
        k.at(944, -1875, 0, 0, () => { k.fence(0, 0, 0, 60, 46, 2.2, 1, LAT, 7); const z = k.pyr(0, 0, 0, [[17, 17, 1.6], [14.6, 14.6, 1.6]], SAND); k.stairs4(0, 0, 0, z, 7.3, 7.3, 3, 3.4, SAND); PM.forEach(s => k.fig(s[0] * 7.4, s[1] * 7.4, 1.6, 2.4, GREY)); k.tower(0, 0, z, 8.6, 12, 'brick', BRICK, { doors: [0] }); });
        k.at(44.6, -1674, 0, 0, () => { k.fence(0, 0, 0, 106, 102, 2.2, 1, LAT, 8); k.fence(0, 0, 0, 55, 46.7, 2.2, 1, LAT, 6); k.slab(-8, 0, 0, 13, 32, 1.2, LAT); [0, 10.5, -10.5].forEach(y => k.tower(-8, y, 1.2, 7, 9.4, 'brick', LAT, { doors: [0] })); [13, -13].forEach(y => k.lib(12, y, 0, 7, 4.6, 5.4, LAT)); k.gate(27.5, 0, 0, 0, 12, 9, 6.6, LAT, { t: 0 }); });
        [[1043, 195, 14.6], [1039, -3, 11]].forEach(c => k.at(c[0], c[1], 0, 0, () => { k.fence(0, 0, 0, c[2] * 2, c[2] * 2, 1.8, 0.9, LAT, 5); k.slab(0, 0, 0, c[2] * 0.95, c[2] * 0.95, 1.2, LAT); k.tower(0, 0, 1.2, c[2] * 0.62, 8.4, 'stub', LAT, { doors: [0] }); linga(k, 0, 0, 7.6, c[2] * 0.12); }));
      } },
    /* Пном Кулен: в нуле валун с лежащим Буддой; издали водопад придвинут к нему, вблизи всё стоит на местах по OpenStreetMap */
    'phnom-kulen': { at: [27317, 13564], size: 80, h: 26, hill: 1, solo: 1, reach: 1250,
      core(k) { kulenRock(k, 0, 0); k.at(30, -8, 0, -62, () => falls(k, 15, 6, 22)); [[-18, -14, 19], [44, 12, 20], [16, 17, 22], [4, -20, 17]].forEach(t => k.tree(t[0], t[1], 0, t[2])); },
      site(k) {
        kulenRock(k, 0, 0); k.house(-17, 13, 0, 8, 8, 7, WHITE); [[-65, 58, 14, 10, 8], [-54, 34, 10, 8, 7], [-100, 28, 16, 11, 9]].forEach(b => k.house(b[0], b[1], 0, b[2], b[3], b[4], WHITE));
        k.at(-24, -2, 0, 0, () => { k.slab(5, 0, 0, 10, 8, 4, SAND); k.stair(0, 0, 0, 4, 2, 6, 12, SAND); [-3.6, 3.6].forEach(y => { k.wall(0, y, -13, y, 1.4, 1.1, 0.7, GOLD); k.loft([[k.rect(-13, y, 0.6, 0.6), 0, 0.8], [k.rect(-13.6, y, 0.5, 1.6), 2.6, 1], [k.rect(-13.4, y, 0.4, 0.4), 4.4, 1.06]], GOLD); }); });
        [[14, 18, 20], [22, -10, 21], [-14, -22, 19], [-40, 12, 18]].forEach(t => k.tree(t[0], t[1], 0, t[2]));
        /* русло с лингамами у стоянки и источник */
        river(k, [[-1047, 72, 1.5, 4], [-1040, 86, 1.4, 5], [-1030, 98, 1.3, 6.5], [-1026, 112, 1.2, 7], [-1027.5, 140, 1.1, 7], [-1030, 172, 1, 6], [-1031, 205, 0.6, 4.5]], { bank: 7 });
        for (let i = 0; i < 9; i++) for (let j = 0; j < 5; j++) linga(k, -1031.4 + j * 2.6 + (i % 2) * 0.6, 103 + i * 2.5, 0.75, 0.8); k.at(-1027.6, 132, 0.85, 0, () => { k.box(0, 0, 0, 7, 6, 0.7, SAND); k.box(4.4, 0, 0, 2, 1.4, 0.7, SAND); linga(k, 0, 0, 0.7, 1); });
        k.pond(-1072, -18, 0, 13, 10, 1.4, 1.2, SAND); k.house(-1088, -10, 0, 7, 6, 6, WHITE);
        /* водопады: малый — низкий уступ, большой — стена с купелью */
        k.at(-607, 392, 0, -4, () => falls(k, 3.4, 9, 26)); k.at(-323, 580, 0, 68.5, () => falls(k, 17, 9, 58));
        k.at(-368, 437, 0, 0, () => { k.slab(0, 0, 0, 13, 13, 1, LAT); k.tower(0, 0, 1, 7, 8, 'stub', BRICK, { doors: [0] }); k.rubble(5, 5, 0, 8, 10, BRICK); });
        [[-352, 566, 22], [-300, 566, 21], [-346, 596, 20], [-624, 414, 19], [-626, 370, 20], [-588, 416, 18], [-1056, 118, 18], [-1006, 132, 19], [-1052, -30, 18]].forEach(t => k.tree(t[0], t[1], 0, t[2]));
      } },

    /* эти трое на карте показаны стенами и водой, а модель нужна только для карточки */
    'angkor-thom': { card: 1, size: 300, h: 40, core(k) { k.slab(0, 0, 0, 300, 300, 3, WATER, 0); k.box(0, 0, 0, 262, 262, 4, GRASS); [0, 1, 2, 3].forEach(d => { k.box(DIR[d][0] * 141, DIR[d][1] * 141, 0, 22, 22, 4, GRASS); }); k.box(141, 46, 0, 22, 14, 4, GRASS); k.fence(0, 0, 4, 252, 252, 11, 7, LAT, 0); [[126, 0], [0, 126], [-126, 0], [0, -126], [126, 46]].forEach(p => k.faces(p[0], p[1], 4, 20, 38, GREY)); k.at(0, 0, 4, 0, () => { k.slab(0, 0, 0, 62, 58, 6, GREY); PM.forEach(s => k.faces(s[0] * 22, s[1] * 20, 6, 13, 24, GREY)); k.tower(0, 0, 6, 24, 46, 'lotus', GREY, { round: 1, n: 5, doors: [] }); k.pyr(-52, 50, 0, [[36, 34, 7], [27, 25, 6], [18, 17, 6]], SAND); }); for (let i = 0; i < 46; i++) { const x = (k.rnd() - 0.5) * 220, y = (k.rnd() - 0.5) * 220; if (Math.abs(x) > 16 && Math.abs(y) > 16 && Math.hypot(x, y) > 52 && Math.hypot(x + 52, y - 50) > 30) k.blob(x, y, 9, 9, 7, i % 2 ? LEAF : LEAF2, k.rnd()); } } },
    'west-baray': { card: 1, size: 300, h: 12, core(k) { k.slab(0, 0, 0, 310, 96, 6, GRASS, -4); k.box(0, 0, 4, 296, 82, 2.4, WATER); k.box(0, 0, 6, 26, 24, 1.4, GRASS); k.fence(0, 0, 7, 18, 16, 5, 1.6, SAND, 0); k.tower(0, 0, 7, 6, 12, 'lotus', SAND, { n: 3, doors: [] }); } },
    'east-baray': { card: 1, size: 300, h: 26, core(k) { k.slab(0, 0, 0, 310, 92, 7, GRASS, -4); k.box(0, 0, 7, 300, 82, 0.3, rgb('DDE0B8')); [[0, 43], [0, -43]].forEach(p => k.box(p[0], p[1], 7, 304, 5, 4, GRASS)); [[150, 0], [-150, 0]].forEach(p => k.box(p[0], p[1], 7, 5, 82, 4, GRASS)); k.pyr(0, 0, 7, [[30, 30, 3], [20, 20, 3]], LAT); PM.forEach(s => k.tower(s[0] * 6, s[1] * 6, 13, 5, 10, 'brick', BRICK, { doors: [] })); k.tower(0, 0, 13, 6.4, 15, 'brick', BRICK, { doors: [] }); for (let i = 0; i < 16; i++) { const x = (k.rnd() - 0.5) * 270; if (Math.abs(x) > 26) k.blob(x, (k.rnd() - 0.5) * 60, 10, 5, 4, LEAF, k.rnd()); } } }
  };

  /* Холмы: середина, полуоси, высота над равниной, доля плоской вершины. Высоты округлены. */
  const HILLS = [
    { id: 'phnom-bakheng', c: [-318, -1927], r: [350, 250], h: 60, top: 0.42 },
    { id: 'phnom-bok', c: [13400, 2750], r: [860, 820], h: 205, top: 0.05 },
    { id: 'phnom-krom', c: [-5000, -17205], r: [560, 430], h: 125, top: 0.07 },
    { id: 'kbal-spean', c: [16400, 27500], r: [2300, 1900], h: 230, top: 0.45 },
    { id: 'phnom-kulen', c: [27600, 15400], r: [5600, 8800], h: 380, top: 0.55 }
  ];

  /* у нового места модели может ещё не быть: ставим простую башню, чтобы оно не пропало с 3D-карты */
  const O = AG.MAPD.origin || [103.859, 13.4412], K = AG.MAPD.k || [108271, 110574];
  AG.T.forEach(t => { if (!M[t.id]) M[t.id] = { plain: 1, at: [(t.lon - O[0]) * K[0], (t.lat - O[1]) * K[1]], size: 14, h: 12, card: t.geo ? 1 : 0, core: M['ta-prohm-kel'].core }; });

  AG.models = { M, HILLS, Kit, build(id, part) { const m = M[id]; if (!m || !m[part]) return null; const k = Kit(); m[part](k); return k.data(); } };
})();
