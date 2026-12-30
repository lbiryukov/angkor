// Стрелки маршрута: node route.js [имя.png]. Сверяем каждую с перегонами из mapdata.js — отдельно от кода карты:
//   куда смотрит — туда по этому месту и правда едут; дорога туда и обратно (встречный проход ближе 8 м) — стрелка из пары; встречного прохода нет и в 16 м — стрелка одна;
//   при приближении прежние стрелки остаются на местах; на каждом перегоне длиннее 600 м вблизи есть хотя бы одна.
const { BASE, shot, open, sleep } = require('./common');
(async () => {
  const name = process.argv[2]; let bad = 0; const say = (what, ok, info) => { if (!ok) bad++; console.log((ok ? '✓ ' : '✗ ') + what + ' — ' + info); };
  const { b, p: first } = await open(); await first.goto(BASE + '/index.html#map', { waitUntil: 'load' }); const days = await first.evaluate(() => Object.keys(AG.MAPD.routes)); await first.close();
  await Promise.all(days.map(async day => {
    const c = await b.createBrowserContext(), p = await c.newPage(); await p.setViewport({ width: 390, height: 780, deviceScaleFactor: name ? 2 : 1, isMobile: true, hasTouch: true }); p.on('pageerror', e => { bad++; console.log('PAGEERROR', String(e).slice(0, 300)); });
    await p.goto(BASE + '/index.html#map', { waitUntil: 'load' }); await sleep(800);
    const calm = () => p.waitForFunction(() => { const d = AG.map.debug(); return !d.busy && (!d.stats || d.stats.ready); }, { timeout: 90000, polling: 100 });
    await p.evaluate(d => AG.map.setRoute(d, true), day); await sleep(300); await calm(); if (name) { await sleep(500); await p.screenshot({ path: shot(day + '-' + name) }); }
    const r = await p.evaluate(day => {
      /* проходы: отрезки дороги в том порядке, в каком по ним едут */
      const legs = AG.MAPD.routes[day].filter(l => l.p).map(l => { const q = []; let x = 0, y = 0; for (let i = 0; i < l.p.length; i += 2) q.push([x += l.p[i], y += l.p[i + 1]]); return q; }), E = [];
      legs.forEach((q, n) => { for (let i = 1; i < q.length; i++) { const l = Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]); if (l) E.push({ n, a: q[i - 1], u: (q[i][0] - q[i - 1][0]) / l, v: (q[i][1] - q[i - 1][1]) / l, l }); } });
      const len = legs.map((_, n) => E.filter(e => e.n === n).reduce((s, e) => s + e.l, 0)), away = (e, h) => { const x = h[0] - e.a[0], y = h[1] - e.a[1], t = Math.max(0, Math.min(e.l, x * e.u + y * e.v)); return Math.hypot(x - e.u * t, y - e.v * t); };
      const V = AG.map.debug().view, z0 = V.z, out = { n: [], off: [], wrong: [], alone: [], extra: [], gone: [], empty: [] }; let prev = null;
      for (const z of [z0, z0 * 1.7, z0 * 3, .3, .8]) {
        V.z = z; const H = AG.map.debug().heads(), seen = new Set(); out.n.push(H.length);
        H.forEach((h, i) => {
          const near = E.filter(e => away(e, h) < 16), c = near.map(e => [e, e.u * h[2] + e.v * h[3], away(e, h)]), at = [h[0], h[1], z].map(v => +v.toFixed(2)).join();
          if (!near.some(e => away(e, h) < 0.5)) out.off.push(at); if (!c.some(q => q[1] > 0.8)) out.wrong.push(at); c.forEach(q => { if (q[1] > 0.8 || q[1] < -0.8) seen.add(q[0].n); });
          const back = c.some(q => q[1] < -0.8), sure = c.some(q => q[1] < -0.8 && q[2] < 8), o = H[i - H.slice(0, i).filter(v => v[5]).length % 2 * 2 + 1];
          if (sure && !(h[5] && o && o[5] && o[2] * h[2] + o[3] * h[3] < -0.5 && Math.hypot(o[0] - h[0], o[1] - h[1]) * z < 19)) out.alone.push(at); if (h[5] && !back) out.extra.push(at);
        });
        if (prev) { const Z = prev.z; prev.H.filter(h => h[4] > .99).forEach(h => { const d = h[5] ? 9 / Z + 9 / z : 1; if (!H.some(o => Math.hypot(o[0] - h[0], o[1] - h[1]) < d + 1)) out.gone.push([h[0], h[1], z].map(v => v.toFixed(2)).join()); }); }
        prev = { z, H }; if (z === .8) len.forEach((l, n) => { if (l > 600 && !seen.has(n)) out.empty.push(n); });
      }
      const t = performance.now(); for (let i = 0; i < 50; i++) AG.map.debug().heads(3400 / V.z); out.ms = (performance.now() - t) / 50; V.z = z0; return out;
    }, day);
    const bits = l => (l.length ? l.length + ': ' + l.slice(0, 4).join(' | ') : 'нет');
    say(day + ': стрелки есть', r.n.every(n => n > 1), 'по масштабам ' + r.n.join(', ') + '; расчёт ' + r.ms.toFixed(2) + ' мс'); say(day + ': стоят на линии', !r.off.length, 'мимо ' + bits(r.off)); say(day + ': смотрят по ходу', !r.wrong.length, 'не туда ' + bits(r.wrong));
    say(day + ': туда и обратно — пара', !r.alone.length, 'без пары ' + bits(r.alone)); say(day + ': в одну сторону — одна', !r.extra.length, 'лишняя пара ' + bits(r.extra)); say(day + ': при приближении остаются', !r.gone.length, 'пропали ' + bits(r.gone)); say(day + ': есть на каждом перегоне', !r.empty.length, 'пустые ' + bits(r.empty));
    const none = await p.evaluate(() => { AG.map.setRoute(''); return AG.map.debug().heads().length; }); say(day + ': без маршрута стрелок нет', none === 0, String(none)); await c.close();
  }));
  await b.close(); console.log(bad ? 'Ошибок: ' + bad : 'Всё в порядке'); process.exit(bad ? 1 : 0);
})();
