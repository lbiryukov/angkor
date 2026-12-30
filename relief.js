/* Узнавание рельефов по особым точкам. Снимок не покидает телефон: точки находятся здесь же, а в базе лежат только их описания, без фотографий.
   Как это устроено: AG.relief.points — углы и пятна резьбы на нескольких масштабах (SIFT без поворота: телефон держат ровно), описание точки — 128 чисел;
   AG.relief.find — ближайшие точки базы и проверка, что совпавшие лежат на снимке в том же взаимном порядке. Случайно так совпасть почти не может, поэтому
   счёт совпавших точек и есть уверенность. Этот же файл запускает node при сборке базы (tools/train/reliefs.py и points.js), поэтому window здесь не обязателен. */
(function (root) {
  'use strict';
  const LV = 3, S0 = 1.6, K = Math.pow(2, 1 / LV);

  function blur(src, w, h, s, tmp, out) {
    const r = Math.max(1, Math.ceil(s * 3)), k = new Float32Array(r + 1); let z = 0;
    for (let i = 0; i <= r; i++) { k[i] = Math.exp(-i * i / (2 * s * s)); z += i ? 2 * k[i] : k[i]; } for (let i = 0; i <= r; i++) k[i] /= z;
    for (let y = 0; y < h; y++) {
      const o = y * w, e = o + w - 1;
      for (let x = 0; x < w; x++) {
        const p = o + x; let v = src[p] * k[0];
        if (x >= r && x < w - r) for (let i = 1; i <= r; i++) v += (src[p - i] + src[p + i]) * k[i];
        else for (let i = 1; i <= r; i++) v += (src[p - i < o ? o : p - i] + src[p + i > e ? e : p + i]) * k[i];
        tmp[p] = v;
      }
    }
    for (let y = 0; y < h; y++) {   /* по строкам, чтобы читать память подряд */
      const o = y * w; for (let x = 0; x < w; x++) out[o + x] = tmp[o + x] * k[0];
      for (let i = 1; i <= r; i++) { const a = Math.max(0, y - i) * w, b = Math.min(h - 1, y + i) * w, q = k[i]; for (let x = 0; x < w; x++) out[o + x] += (tmp[a + x] + tmp[b + x]) * q; }
    }
    return out;
  }

  /* Описание точки: 4×4 клетки по 8 направлений перепада яркости. L — размытый слой, x, y, s — место и масштаб в его пикселях. */
  const bins = new Float32Array(6 * 6 * 8);
  function describe(L, W, H, x, y, s, out, o) {
    const hw = 3 * s, r = Math.ceil(hw * 2.5), st = hw > 7 ? 2 : 1, xi = Math.round(x), yi = Math.round(y); bins.fill(0);
    for (let dy = -r; dy <= r; dy += st) {
      const yy = yi + dy; if (yy < 1 || yy > H - 2) continue; const v = (yy - y) / hw + 2; if (v <= -0.5 || v >= 4.5) continue;
      for (let dx = -r; dx <= r; dx += st) {
        const xx = xi + dx; if (xx < 1 || xx > W - 2) continue; const u = (xx - x) / hw + 2; if (u <= -0.5 || u >= 4.5) continue;
        const p = yy * W + xx, gx = L[p + 1] - L[p - 1], gy = L[p + W] - L[p - W], m = Math.sqrt(gx * gx + gy * gy) * Math.exp(-((u - 2) * (u - 2) + (v - 2) * (v - 2)) / 8);
        let a = Math.atan2(gy, gx) * 1.2732395447351628; if (a < 0) a += 8; if (a >= 8) a -= 8;
        const bu = u + 0.5, bv = v + 0.5, iu = bu | 0, iv = bv | 0, ia = a | 0, fu = bu - iu, fv = bv - iv, fa = a - ia, ib = (ia + 1) & 7, q = (iv * 6 + iu) * 8;
        const m1 = m * fv, m0 = m - m1, m01 = m0 * fu, m00 = m0 - m01, m11 = m1 * fu, m10 = m1 - m11;
        bins[q + ia] += m00 * (1 - fa); bins[q + ib] += m00 * fa; bins[q + 8 + ia] += m01 * (1 - fa); bins[q + 8 + ib] += m01 * fa;
        bins[q + 48 + ia] += m10 * (1 - fa); bins[q + 48 + ib] += m10 * fa; bins[q + 56 + ia] += m11 * (1 - fa); bins[q + 56 + ib] += m11 * fa;
      }
    }
    let n = 1e-12; for (let v = 0; v < 4; v++) for (let u = 0; u < 4; u++) for (let a = 0; a < 8; a++) { const q = bins[((v + 1) * 6 + u + 1) * 8 + a]; out[o + (v * 4 + u) * 8 + a] = q; n += q * q; }
    n = 0.2 * Math.sqrt(n); let z = 1e-12; for (let i = 0; i < 128; i++) { const q = Math.min(out[o + i], n); out[o + i] = q; z += q; }
    for (let i = 0; i < 128; i++) out[o + i] = Math.sqrt(out[o + i] / z);   /* корень из долей: сравнение устойчивее к контрасту */
  }

  /* gray — яркость 0…1, w×h. Возвращает { n, xy: [x, y, масштаб]×n, d: 128×n }, сильные точки первыми, но не гуще, чем позволяет клетка кадра. */
  function points(gray, w, h, max) {
    const C = [], keep = []; let W = w, H = h, sc = 1, tmp = new Float32Array(w * h), base = blur(gray, w, h, Math.sqrt(S0 * S0 - 0.25), tmp, new Float32Array(w * h));
    while (Math.min(W, H) >= 20) {
      const L = [base], D = [], N = W * H; for (let i = 1; i < LV + 3; i++) L.push(blur(L[i - 1], W, H, S0 * Math.pow(K, i - 1) * Math.sqrt(K * K - 1), tmp, new Float32Array(N)));
      for (let i = 0; i < LV + 2; i++) { const d = new Float32Array(N), a = L[i], b = L[i + 1]; for (let p = 0; p < N; p++) d[p] = b[p] - a[p]; D.push(d); }
      const o = keep.push({ L, W, H }) - 1;
      for (let l = 1; l <= LV; l++) {
        const a = D[l - 1], d = D[l], b = D[l + 1];
        for (let y = 4; y < H - 4; y++) for (let x = 4, p = y * W + 4; x < W - 4; x++, p++) {
          const v = d[p]; if (v < 0.0045 && v > -0.0045) continue; let ok = true;
          if (v > 0) { if (v <= d[p - 1] || v < d[p + 1] || v <= a[p] || v < b[p]) continue; for (let q = -1; ok && q <= 1; q++) for (let e = p + q * W - 1, i = 0; i < 3; i++, e++) if (a[e] > v || b[e] > v || d[e] > v) { ok = false; break; } }
          else { if (v >= d[p - 1] || v > d[p + 1] || v >= a[p] || v > b[p]) continue; for (let q = -1; ok && q <= 1; q++) for (let e = p + q * W - 1, i = 0; i < 3; i++, e++) if (a[e] < v || b[e] < v || d[e] < v) { ok = false; break; } }
          if (!ok) continue;
          const xx = d[p + 1] + d[p - 1] - 2 * v, yy = d[p + W] + d[p - W] - 2 * v, xy = (d[p + W + 1] - d[p + W - 1] - d[p - W + 1] + d[p - W - 1]) / 4, det = xx * yy - xy * xy;
          if (det <= 0 || (xx + yy) * (xx + yy) > 12.1 * det) continue;   /* точка на ровном крае скользит вдоль него — такие не нужны */
          const ss = a[p] + b[p] - 2 * v, gx = (d[p + 1] - d[p - 1]) / 2, gy = (d[p + W] - d[p - W]) / 2, gs = (b[p] - a[p]) / 2, f = (g, e) => Math.max(-0.5, Math.min(0.5, e ? -g / e : 0)), fx = f(gx, xx), fy = f(gy, yy), fs = f(gs, ss);
          const r = Math.abs(v + (gx * fx + gy * fy + gs * fs) / 2); if (r < 0.006) continue;
          C.push({ x: (x + fx) * sc, y: (y + fy) * sc, s: S0 * Math.pow(K, l + fs) * sc, r, o, l, px: x + fx, py: y + fy, ps: S0 * Math.pow(K, l + fs) });
        }
      }
      const half = L[LV], w2 = W >> 1, h2 = H >> 1; base = new Float32Array(w2 * h2); for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) base[y * w2 + x] = half[y * 2 * W + x * 2]; W = w2; H = h2; sc *= 2;
    }
    /* поровну по клеткам кадра: иначе всё заберут листва и небо */
    C.sort((a, b) => b.r - a.r); const g = 6, cap = Math.ceil(max / (g * g) * 2.2), cell = new Int32Array(g * g), P = [];
    for (const c of C) { const i = Math.min(g - 1, c.y / h * g | 0) * g + Math.min(g - 1, c.x / w * g | 0); if (cell[i] >= cap) continue; cell[i]++; P.push(c); if (P.length >= max) break; }
    const xy = new Float32Array(P.length * 3), d = new Float32Array(P.length * 128);
    P.forEach((c, i) => { xy[i * 3] = c.x; xy[i * 3 + 1] = c.y; xy[i * 3 + 2] = c.s; const k = keep[c.o]; describe(k.L[c.l], k.W, k.H, c.px, c.py, c.ps, d, i * 128); });
    return { n: P.length, w, h, xy, d };
  }

  /* ---------- база образцов ----------
     Файл model/reliefs-vN.bin: заголовок JSON и массивы подряд. У точки 32 числа по 4 бита (главные компоненты описания, у каждой свой шаг), место, масштаб, номер образца. Точки
     разложены по «словам» — ближайшему из K типичных описаний: с точкой снимка сравниваются только точки базы из самых похожих на неё слов. */
  const D = 32;
  /* dots(q, d, n, o): произведения 32 чисел по адресу q с n строками по адресу d, ответы Int32 по адресу o. Исходник — tools/train/dots.wat, без SIMD считает JS. */
  const WASM = 'AGFzbQEAAAABCAFgBH9/f38AAwIBAAUDAQABBwwCAW0CAARkb3RzAAAKrwEBrAECBHsBfyAA/QAEACEEIAD9AAQQIQUgAyACQQJ0aiEIAkAgAkUNAANAIAH9AAQAIQYgAf0ABBAhByAEIAb9nAH9fiAEIAb9nQH9fv2uASAFIAf9nAH9fiAFIAf9nQH9fv2uAf2uASEGIAYgBiAG/Q0ICQoLDA0ODwABAgMEBQYH/a4BIQYgAyAG/RsAIAb9GwFqNgIAIAFBIGohASADQQRqIQMgAyAISQ0ACwsL';
  function kernel(bytes) {
    try {
      const raw = typeof atob === 'function' ? Uint8Array.from(atob(WASM), c => c.charCodeAt(0)) : Buffer.from(WASM, 'base64'), x = new WebAssembly.Instance(new WebAssembly.Module(raw)).exports;
      x.m.grow(Math.ceil(bytes / 65536)); return { heap: x.m.buffer, dots: x.dots };
    } catch (e) {
      const heap = new ArrayBuffer(bytes), h = new Int8Array(heap), w = new Int32Array(heap);
      return { heap, dots(q, d, n, o) { for (o >>= 2; n--; d += D) { let v = 0; for (let k = 0; k < D; k += 4) v = (v + h[q + k] * h[d + k] + h[q + k + 1] * h[d + k + 1] + h[q + k + 2] * h[d + k + 2] + h[q + k + 3] * h[d + k + 3]) | 0; w[o++] = v; } } };
    }
  }

  function open(buf) {
    const dv = new DataView(buf); if (dv.getUint32(0, true) !== 0x33464c52) throw new Error('не база рельефов');
    const hl = dv.getUint32(4, true), hd = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl))); let o = 8 + hl;
    const take = (T, n) => { const a = new T(buf, o, n); o += a.byteLength; return a; }, N = hd.N, K = hd.K, db = { K, N, keys: hd.keys, side: hd.side };
    db.mu = take(Float32Array, 128); db.P = take(Float32Array, 128 * D); db.C = take(Float32Array, K * D); const step = take(Float32Array, D), cnt = take(Uint32Array, K);
    db.of = take(Uint16Array, N); if (N % 2) o += 2; db.x = take(Uint8Array, N); db.y = take(Uint8Array, N); db.s = take(Uint8Array, N); const d = take(Uint8Array, N * D / 2);
    db.at = new Uint32Array(K + 1); let big = 0; for (let i = 0; i < K; i++) { db.at[i + 1] = db.at[i] + cnt[i]; big = Math.max(big, cnt[i]); }
    db.view = hd.view.map(([k, w, h, n]) => ({ k, w, h, p: new Uint32Array(n), n: 0 })); for (let i = 0; i < N; i++) { const v = db.view[db.of[i]]; v.p[v.n++] = i; big = Math.max(big, v.n); }
    /* память: точки базы, одна точка снимка, точки одного образца, ответы */
    db.q = N * D; db.t = db.q + D; db.o = db.t + big * D; const x = kernel(db.o + big * 4); db.dots = x.dots; const h = db.h = new Int8Array(x.heap); db.r = new Int32Array(x.heap, db.o, big);
    const val = new Int8Array(D * 16); for (let k = 0; k < D; k++) for (let c = 0; c < 16; c++) val[k * 16 + c] = Math.max(-127, Math.min(127, Math.round((c - 8) * step[k] * 200)));
    db.inv = new Float32Array(N); for (let i = 0, j = 0, p = 0; i < N; i++) { let z = 0; for (let k = 0; k < D; k += 2) { const b = d[j++], u = val[k * 16 + (b & 15)], v = val[k * 16 + 16 + (b >> 4)]; h[p++] = u; h[p++] = v; z += u * u + v * v; } db.inv[i] = 1 / Math.sqrt(z || 1); }
    return db;
  }

  /* описания точек снимка в тех же 32 числах */
  function project(db, f) {
    const q = new Float32Array(D), out = new Int8Array(f.n * D), len = new Float32Array(f.n);
    for (let i = 0; i < f.n; i++) {
      let z = 0, e = 0; for (let k = 0; k < D; k++) { let v = 0; for (let j = 0, o = i * 128, p = k * 128; j < 128; j++) v += (f.d[o + j] - db.mu[j]) * db.P[p + j]; q[k] = v; z += v * v; }
      z = 200 / Math.sqrt(z || 1); for (let k = 0; k < D; k++) { const v = Math.max(-127, Math.min(127, Math.round(q[k] * z))); out[i * D + k] = v; e += v * v; } len[i] = 1 / Math.sqrt(e || 1);
    }
    return { q: out, len };
  }

  /* Сколько пар точек снимка (X, Y, S) и образца (x, y, s) стоят в одном порядке. Сначала каждая пара предлагает сдвиг и масштаб, лучшее предложение уточняем
     до аффинного преобразования и отбрасываем всё, что в него не легло. */
  function verify(m, side, fine) {
    const n = m.length; if (n < 4) return { n: 0 };
    let best = 0, bi = -1; const T1 = (0.09 * side) ** 2, k = m.map(c => c.S / c.s);
    for (let i = 0; i < n; i++) {
      if (k[i] < 0.12 || k[i] > 8) continue; const tx = m[i].X - k[i] * m[i].x, ty = m[i].Y - k[i] * m[i].y; let c = 0;
      for (let j = 0; j < n; j++) { const a = k[i] * m[j].x + tx - m[j].X, b = k[i] * m[j].y + ty - m[j].Y, r = k[j] / k[i]; if (a * a + b * b < T1 && r < 1.74 && r > 0.574) c++; }
      if (c > best) { best = c; bi = i; }
    }
    if (best < 4 || !fine) return { n: best };
    let g = [], A = null; { const i = bi, tx = m[i].X - k[i] * m[i].x, ty = m[i].Y - k[i] * m[i].y; for (let j = 0; j < n; j++) { const a = k[i] * m[j].x + tx - m[j].X, b = k[i] * m[j].y + ty - m[j].Y, r = k[j] / k[i]; if (a * a + b * b < T1 && r < 1.74 && r > 0.574) g.push(j); } }
    for (const t of [0.06, 0.04, 0.03, 0.025, 0.025]) {
      A = affine(m, g); if (!A) return { n: 0 }; const ks = g.map(j => k[j]).sort((a, b) => a - b), km = ks[ks.length >> 1], T = (t * side) ** 2, h = [];
      for (let j = 0; j < n; j++) { const a = A[0] * m[j].x + A[1] * m[j].y + A[2] - m[j].X, b = A[3] * m[j].x + A[4] * m[j].y + A[5] - m[j].Y, r = k[j] / km; if (a * a + b * b < T && r < 2 && r > 0.5) h.push(j); }
      g = h; if (g.length < 4) return { n: 0 };
    }
    const det = A[0] * A[4] - A[1] * A[3], e = (A[0] * A[0] + A[1] * A[1] + A[3] * A[3] + A[4] * A[4]) / 2, r = Math.sqrt(Math.max(0, e * e - det * det)), rot = Math.abs(Math.atan2(A[3] - A[1], A[0] + A[4])) * 57.3;
    if (det <= 0 || (e + r) / Math.max(1e-6, e - r) > 10 || rot > 40) return { n: 0 };   /* зеркально, слишком сплющено или повёрнуто — не тот рельеф */
    return { n: new Set(g.map(j => Math.round(m[j].x / 3) * 4096 + Math.round(m[j].y / 3))).size, A };
  }
  function affine(m, g) {
    let xx = 0, xy = 0, yy = 0, x = 0, y = 0, X = 0, Y = 0, xX = 0, yX = 0, xY = 0, yY = 0; const n = g.length; if (n < 4) return null;
    for (const j of g) { const c = m[j]; x += c.x; y += c.y; X += c.X; Y += c.Y; } x /= n; y /= n; X /= n; Y /= n;
    for (const j of g) { const c = m[j], a = c.x - x, b = c.y - y, U = c.X - X, V = c.Y - Y; xx += a * a; xy += a * b; yy += b * b; xX += a * U; yX += b * U; xY += a * V; yY += b * V; }
    const d = xx * yy - xy * xy; if (d < 1e-3) return null; const a = (xX * yy - yX * xy) / d, b = (yX * xx - xX * xy) / d, c = (xY * yy - yY * xy) / d, e = (yY * xx - xY * xy) / d; return [a, b, X - a * x - b * y, c, e, Y - c * x - e * y];
  }

  /* f — точки снимка (points), use(образец, номер) — если задано, какие образцы брать. Ответ: [{ key, n, box }] по убыванию n; box — углы образца на снимке, в долях кадра. */
  function find(db, f, use) {
    const side = Math.max(f.w, f.h), { q, len } = project(db, f), votes = new Map(), W = 8, TOP = 10, ok = use ? db.view.map(use) : null, U = 255 / db.side, { K, C, at, of, inv, h, r: R } = db;
    const ws = new Float32Array(W), wi = new Int32Array(W), bs = new Float32Array(TOP), bi = new Int32Array(TOP);
    const pair = (i, r) => ({ X: f.xy[i * 3], Y: f.xy[i * 3 + 1], S: f.xy[i * 3 + 2], x: db.x[r] / U, y: db.y[r] / U, s: Math.pow(2, db.s[r] / 40) });
    for (let i = 0; i < f.n; i++) {
      const o = i * D; ws.fill(-1e9); bs.fill(0.62); bi.fill(-1); h.set(q.subarray(o, o + D), db.q);
      for (let c = 0; c < K; c++) { let v = 0; for (let k = 0, p = c * D; k < D; k++) v += q[o + k] * C[p + k]; if (v > ws[W - 1]) { let j = W - 1; while (j && ws[j - 1] < v) { ws[j] = ws[j - 1]; wi[j] = wi[j - 1]; j--; } ws[j] = v; wi[j] = c; } }
      for (let c = 0; c < W; c++) {
        const a = at[wi[c]], n = at[wi[c] + 1] - a; db.dots(db.q, a * D, n, db.o);
        for (let l = 0; l < n; l++) { const v = R[l] * inv[a + l] * len[i]; if (v <= bs[TOP - 1] || (ok && !ok[of[a + l]])) continue; let j = TOP - 1; while (j && bs[j - 1] < v) { bs[j] = bs[j - 1]; bi[j] = bi[j - 1]; j--; } bs[j] = v; bi[j] = a + l; }
      }
      for (let j = 0; j < TOP && bi[j] >= 0; j++) { const v = of[bi[j]]; let a = votes.get(v); if (!a) votes.set(v, a = []); a.push(pair(i, bi[j])); }
    }
    const cand = [], best = new Map(); votes.forEach((m, v) => { if (m.length > 3) { const r = verify(m, side, false); if (r.n > 3) cand.push([v, r.n]); } });
    for (const [v] of cand.sort((a, b) => b[1] - a[1]).slice(0, 12)) {   /* лучшие образцы сверяем полностью: ближайшая точка образца должна быть заметно ближе второй */
      const V = db.view[v], m = [], n = V.n, il = new Float32Array(n); for (let j = 0; j < n; j++) { const p = V.p[j] * D; h.copyWithin(db.t + j * D, p, p + D); il[j] = inv[V.p[j]]; }
      for (let i = 0; i < f.n; i++) {
        h.set(q.subarray(i * D, i * D + D), db.q); db.dots(db.q, db.t, n, db.o); let a = -1, b = -1, r = -1; const z = len[i];
        for (let j = 0; j < n; j++) { const s = R[j] * il[j] * z; if (s > a) { b = a; a = s; r = j; } else if (s > b) b = s; } if (1 - a < 0.757 * (1 - b)) m.push(pair(i, V.p[r]));
      }
      const r = verify(m, side, true), k = db.keys[V.k]; if (r.n < 5 || (best.has(k) && best.get(k).n >= r.n)) continue;
      const A = r.A, to = (x, y) => [(A[0] * x + A[1] * y + A[2]) / f.w, (A[3] * x + A[4] * y + A[5]) / f.h]; best.set(k, { key: k, n: r.n, view: v, box: [to(0, 0), to(V.w, 0), to(V.w, V.h), to(0, V.h)] });
    }
    return [...best.values()].sort((a, b) => b.n - a.n);
  }

  const api = { points, open, find };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else (root.AG = root.AG || {}).relief = api;
})(typeof window !== 'undefined' ? window : globalThis);
