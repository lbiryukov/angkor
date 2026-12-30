// Скачут ли подписи 3D-карты при движении: node labels.js [обзор|маршрут|рядом|детали|деталь] [имя.png]; без слова — всё подряд.
// Ведём карту пальцем и записываем каждую нарисованную надпись. Сверяем соседние кадры:
//   скачок  — надпись осталась, но сместилась относительно своего храма больше чем на 6 px;
//   хлопок  — надпись на экране возникла или пропала сразу, без проявления;
//   смена   — надпись появилась или исчезла, в том числе плавно (это нормально, но не должно быть часто).
const { BASE, shot, open, sleep } = require('./common');
const CASES = {
  'обзор': { route: '', view: { cx: 1500, cy: 1200, z: .026, rot: -18, tilt: 52 } },
  'маршрут': { route: 'day1', view: null },
  'рядом': { route: '', view: { cx: 1500, cy: 1200, z: .07, rot: -18, tilt: 52 } },
  'детали': { route: '', at: 'bayon', view: { z: 2.4, rot: 0, tilt: 50 } },           /* метки «Что смотреть» и их названия */
  'деталь': { route: '', at: 'bayon', pt: 10, view: null }                               /* одна деталь выбрана */
};
(async () => {
  const only = CASES[process.argv[2]] ? process.argv[2] : null, name = process.argv[only ? 3 : 2]; let bad = 0;
  const { b, p } = await open(); const cdp = await p.createCDPSession(); await p.setViewport({ width: 390, height: 780, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await p.evaluateOnNewDocument(() => {
    const P = CanvasRenderingContext2D.prototype, clear = P.clearRect, fill = P.fillText; window.FR = [];
    P.clearRect = function (...a) { if (this.canvas.id === 'map') { if (FR.length) FR[FR.length - 1].view = Object.assign({}, FR.v); FR.push({ t: [] }); } return clear.apply(this, a); };
    P.fillText = function (s, x, y) { if (this.canvas.id === 'map' && FR.length) { const w = this.measureText(s).width, c = this.textAlign === 'center'; FR[FR.length - 1].t.push({ s, x: c ? x : x + w / 2, y, w, a: this.globalAlpha }); const v = AG.map.debug().view; FR.v = { cx: v.cx, cy: v.cy, z: v.z, rot: v.rot, tilt: v.tilt }; } return fill.apply(this, arguments); };
  });
  await p.goto(BASE + '/index.html#map', { waitUntil: 'load' });
  const calm = () => p.waitForFunction(() => { const d = AG.map.debug(); return !d.busy && (!d.stats || d.stats.ready); }, { timeout: 90000, polling: 100 });
  const top = await p.evaluate(() => document.querySelector('#map').getBoundingClientRect().top);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((q, i) => ({ x: q[0], y: q[1] + top, id: i })) });
  const frame = () => p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await calm();
  for (const k of only ? [only] : Object.keys(CASES)) {
    const c = CASES[k]; await p.evaluate(c => { AG.map.setRoute(c.route, !!c.route); if (c.pt != null) AG.map.showPt(c.at, c.pt); else AG.map.select(null); }, c); if (c.pt != null) { await sleep(300); await calm(); }
    await p.evaluate(c => { if (c.view) { const m = c.at && AG.models.M[c.at].at; Object.assign(AG.map.debug().view, m ? { cx: m[0], cy: m[1] } : {}, c.view); AG.map.redraw(); } }, c); await sleep(900); await calm(); await sleep(900);
    if (name) await p.screenshot({ path: shot(k + '-' + name) });
    await p.evaluate(() => { FR.length = 0; AG.map.redraw(); }); await sleep(400);
    /* восьмёрка по экрану маленькими шагами, как медленный палец */
    let q = [200, 380]; await touch('touchStart', [q]); const N = 110;
    for (let i = 1; i <= N; i++) { const a = i / N * Math.PI * 2; q = [200 + 120 * Math.sin(a), 380 + 150 * Math.sin(2 * a)]; await touch('touchMove', [q]); await frame(); }
    const n = await p.evaluate(() => FR.length); if (name) await p.screenshot({ path: shot(k + '-в-движении-' + name) });
    await touch('touchEnd', []); await sleep(1500); await calm();
    const count = n => p.evaluate(n => {
      const d = AG.map.debug(), S = AG.scene, W = d.W, H = d.H, at = {}, up = s => s.toUpperCase();
      AG.T.forEach(t => { const m = AG.models.M[t.id], q = m && m.at || null; if (q) at[up(AG.label(t))] = q; });
      /* детали: к каким точкам земли относится надпись — строка названия (их бывает две) или номер, у слипшихся «8–11» середина */
      const pts = (AG.byId[d.live && d.live.id] || {}).pts || [], half = g => { const l = []; for (let i = 2; i < g.length; i += 2) l.push(Math.hypot(g[i] - g[i - 2], g[i + 1] - g[i - 1])); let t = l.reduce((a, b) => a + b, 0) / 2; for (let i = 0; i < l.length; i++) { if (t <= l[i]) { const k = t / (l[i] || 1); return [g[2 * i] + (g[2 * i + 2] - g[2 * i]) * k, g[2 * i + 1] + (g[2 * i + 3] - g[2 * i + 1]) * k]; } t -= l[i]; } return g; };
      const spots = s => {
        if (!/^\d/.test(s)) { const q = pts.find(q => q.s && (q.t.startsWith(s) || q.t.endsWith(s) || s.endsWith('…') && q.t.includes(s.slice(0, -1)))); return q ? [half(q.s[0].g)] : []; }
        const n = s.split(/[·–]/).map(Number), ns = s.includes('–') ? pts.map((_, i) => i + 1).slice(n[0] - 1, n[1]) : n, own = ns.map(i => pts[i - 1] && pts[i - 1].s); if (!own.every(Boolean)) return [];
        if (own.length === 1) return own[0].map(q => half(q.g)); const m = own.map(q => half(q[0].g)); return [[0, 1].map(k => m.reduce((a, q) => a + q[k], 0) / m.length)];
      };
      const frames = FR.slice(0, n).filter(f => f.view).map(f => { const c = S.camera(f.view, W, H), o = {}; f.t.forEach(t => { let num = /^\d/.test(t.s); const g = at[up(t.s)] ? [at[up(t.s)]] : spots(t.s); if (!g.length && !num) return; if (g.length) num = false;
        const off = g.map(q => { const s = S.project(c, q[0], q[1], 0) || [0, 0]; return [t.x - s[0], t.y - s[1]]; }); const e = { x: t.x, y: t.y, a: t.a, off, num, seen: t.x > 0 && t.x < W && t.y > 50 && t.y < H }; const l = o[t.s] = o[t.s] || []; l.push(e); }); return o; });
      let jump = 0, pop = 0, swap = 0; const who = {}, note = (s, w) => { (who[s] = who[s] || []).push(w); };
      /* у каждой яркой надписи должна быть пара рядом в соседнем кадре; название сверяем по месту у храма, номер — по месту на экране. У пункта из нескольких частей номер стоит у каждой: подходит та часть, у которой он остался на месте */
      const pair = (e, l) => (l || []).find(q => (e.num ? Math.hypot(e.x - q.x, e.y - q.y) <= 22 : e.off.some((d, k) => q.off[k] && Math.hypot(d[0] - q.off[k][0], d[1] - q.off[k][1]) <= 6))), lost = (l, m, s, w) => (l || []).forEach(e => { if (!e.seen || pair(e, m)) return; swap++; if (e.a > .5) { if (m) { jump++; note(s, 'скачок'); } else { pop++; note(s, w); } } });
      for (let i = 1; i < frames.length; i++) { const A = frames[i - 1], B = frames[i]; new Set(Object.keys(A).concat(Object.keys(B))).forEach(s => { lost(A[s], B[s], s, 'пропал'); lost(B[s], A[s], s, 'возник'); }); }
      return { frames: frames.length, jump, pop, swap, who };
    }, n);
    const r = await count(n);
    /* короткие рывки туда и обратно с остановками: подпись не должна мигать на каждой остановке. Поправку места в покое скачком не считаем */
    await p.evaluate(() => { FR.length = 0; AG.map.redraw(); }); await sleep(300);
    for (let k = 0; k < 6; k++) { const s = k % 2 ? -1 : 1; await touch('touchStart', [[200, 380]]); for (let i = 1; i <= 6; i++) { await touch('touchMove', [[200 + s * i * 9, 380 + s * i * 5]]); await frame(); } await sleep(330); await touch('touchEnd', []); await sleep(330); }
    const f = await count(1e9);
    /* масштаб и поворот */
    await p.evaluate(() => { FR.length = 0; AG.map.redraw(); }); await sleep(300);
    await p.evaluate(() => new Promise(done => { let i = 0; const step = () => { if (++i > 60) return done(); const v = AG.map.debug().view; v.z *= Math.exp(Math.sin(i / 60 * Math.PI * 2) * .02); v.rot += 1; AG.map.redraw(); requestAnimationFrame(step); }; step(); }));
    const m = await count(1e9);
    const ok = r.jump + r.pop + f.pop + m.jump + m.pop === 0; if (!ok) bad++;
    console.log((ok ? '✓ ' : '✗ ') + k + ' — кадров ' + r.frames + ', скачков ' + r.jump + ', хлопков ' + r.pop + ', смен ' + r.swap + '; рывки: хлопков ' + f.pop + ', смен ' + f.swap + '; масштаб с поворотом: скачков ' + m.jump + ', хлопков ' + m.pop + ', смен ' + m.swap + (ok ? '' : '\n    ' + [r, f, m].flatMap(x => Object.entries(x.who)).map(e => e[0] + ': ' + e[1].join(', ')).join('\n    ')));
  }
  console.log(bad ? 'Не прошло: ' + bad : 'Всё прошло'); await b.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('СБОЙ', e.message); process.exit(1); });
