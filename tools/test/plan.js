// План места сверху с метрической сеткой: модель, контуры OpenStreetMap (красным) и метки «Что смотреть» из tools/content/spots.json.
// node plan.js <id> <имя.png> [x y полуразмер] [--px 1400] [--bare]
// Номер на метке — номер пункта в карточке. Зелёная стоит точно, бордовая примерно, мелкая — ещё одно место того же пункта.
// Оранжевая чёрточка: куда обращён предмет (там и стоять), синяя: куда смотреть. Квадрат — начало линии.
// Оси местные: x на восток, y на север от середины модели, повёрнуты вместе с храмом. По ним и ставятся метки.
const fs = require('fs'), path = require('path');
const { BASE, shot, open, sleep } = require('./common');
(async () => {
  const a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf(k); return i >= 0 ? +a[i + 1] : d; };
  const id = a[0], num = a.slice(2, 5).map(Number), box = num.length === 3 && num.every(v => !isNaN(v)) ? num : null;
  const file = path.join(__dirname, '../content/spots.json');
  const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}, S = a.includes('--bare') ? null : all[id];
  const { b, p } = await open();
  await p.goto(BASE + '/index.html', { waitUntil: 'load', timeout: 60000 }); await sleep(500);
  const url = await p.evaluate((id, box, S, W) => {
    const AG = window.AG, m = AG.models.M[id], t = AG.T.find(t => t.id === id); if (!m) throw new Error('нет модели ' + id);
    const at = (S && S.at) || m.at || [0, 0], rot = ((S && S.rot != null ? S.rot : m.rot) || 0) * Math.PI / 180, cs = Math.cos(rot), sn = Math.sin(rot);
    const loc = (X, Y) => { const dx = X - at[0], dy = Y - at[1]; return [dx * cs + dy * sn, -dx * sn + dy * cs]; };
    const [cx, cy, R] = box || [0, 0, (m.size || 60) * 0.62], k = W / 2 / R, px = (x, y) => [W / 2 + (x - cx) * k, W / 2 - (y - cy) * k];
    const c = document.createElement('canvas'); c.width = c.height = W; const g = c.getContext('2d'); g.fillStyle = '#eef1e6'; g.fillRect(0, 0, W, W);
    const line = (a, close) => { g.beginPath(); let x = 0, y = 0; for (let i = 0; i < a.length; i += 2) { x += a[i]; y += a[i + 1]; const q = px(...loc(x, y)); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); } if (close) g.closePath(); };
    const L = AG.MAPD.layers; g.fillStyle = '#bfe0ea'; L.water.forEach(w => { g.beginPath(); w.forEach(r => { let x = 0, y = 0; for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; const q = px(...loc(x, y)); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); } g.closePath(); }); g.fill('evenodd'); });
    const T = []; ['site', 'core'].forEach(part => { if (part === 'core' && m.solo && m.site) return; const d = m[part] && AG.models.build(id, part); if (!d) return;
      for (let i = 0; i < d.i.length; i += 3) { const v = [0, 1, 2].map(j => d.i[i + j]), z = Math.max(...v.map(j => d.p[j * 3 + 2])); if (d.n[v[0] * 3 + 2] < -20) continue;
        T.push([z, v.map(j => px(d.p[j * 3], d.p[j * 3 + 1])), [0, 1, 2].map(q => d.c[v[0] * 3 + q]), d.n[v[0] * 3] / 127, d.n[v[0] * 3 + 1] / 127, d.n[v[0] * 3 + 2] / 127]); } });
    T.sort((a, b) => a[0] - b[0]);
    T.forEach(q => { const l = 0.62 + 0.38 * Math.max(0, q[3] * -0.45 + q[4] * 0.5 + q[5] * 0.75), f = 'rgb(' + q[2].map(v => Math.round(v * l)).join() + ')'; g.fillStyle = g.strokeStyle = f; g.lineWidth = 0.6; g.beginPath(); q[1].forEach((s, i) => i ? g.lineTo(s[0], s[1]) : g.moveTo(s[0], s[1])); g.closePath(); g.fill(); g.stroke(); });
    [['ra', '#8a6a3a', 5], ['rb', '#8a6a3a', 4], ['rc', '#9a7a4a', 3], ['rd', '#7a5a2a', 1.6]].forEach(s => { g.strokeStyle = s[1]; g.lineWidth = s[2]; g.setLineDash(s[0] === 'rd' ? [7, 5] : []); L[s[0]].forEach(w => { line(w); g.stroke(); }); }); g.setLineDash([]);
    g.lineWidth = 1.6; g.strokeStyle = 'rgba(200,30,30,.85)'; L.bld.forEach(w => { line(w, 1); g.stroke(); }); g.strokeStyle = 'rgba(120,0,120,.8)'; L.wall.forEach(w => { line(w); g.stroke(); });
    const st = [1, 2, 5, 10, 20, 50, 100, 200].find(s => s * k > 46) || 500; g.font = '600 15px sans-serif'; g.textBaseline = 'top';
    for (let x = Math.ceil((cx - R) / st) * st; x <= cx + R; x += st) { const q = px(x, 0)[0]; g.strokeStyle = x ? 'rgba(0,0,0,.16)' : 'rgba(0,0,200,.6)'; g.lineWidth = 1; g.beginPath(); g.moveTo(q, 0); g.lineTo(q, W); g.stroke(); g.fillStyle = '#003'; g.fillText(x, q + 3, 2); }
    for (let y = Math.ceil((cy - R) / st) * st; y <= cy + R; y += st) { const q = px(0, y)[1]; g.strokeStyle = y ? 'rgba(0,0,0,.16)' : 'rgba(0,0,200,.6)'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, q); g.lineTo(W, q); g.stroke(); g.fillStyle = '#003'; g.fillText(y, 3, q + 2); }
    if (S) {
      const seen = {}; g.textAlign = 'center'; g.textBaseline = 'middle';
      t.pts.forEach((pt, i) => { (S.p[pt.t] || []).forEach((s, j) => {
        const o = typeof s[s.length - 1] === 'object' ? s[s.length - 1] : {}, n = s.filter(q => typeof q === 'number'), P = []; for (let q = 0; q < n.length; q += 2) P.push(px(n[q], n[q + 1]));
        const col = o.a ? '#a35' : '#0a5a3a', seg = P.slice(1).map((q, m) => Math.hypot(q[0] - P[m][0], q[1] - P[m][1])); let q = P[0];
        if (seg.length) {
          let half = seg.reduce((x, y) => x + y, 0) / 2, m = 0; while (half > seg[m]) half -= seg[m++]; const e = half / (seg[m] || 1); q = [0, 1].map(c => P[m][c] + (P[m + 1][c] - P[m][c]) * e);
          g.strokeStyle = col; g.lineWidth = 5; g.beginPath(); P.forEach((c, m) => m ? g.lineTo(...c) : g.moveTo(...c)); g.stroke(); g.fillStyle = col; g.fillRect(P[0][0] - 6, P[0][1] - 6, 12, 12);
        }
        [['f', '#e80'], ['v', '#06c']].forEach(w => { if (o[w[0]] == null) return; const r = o[w[0]] * Math.PI / 180; g.strokeStyle = w[1]; g.lineWidth = 4; g.beginPath(); g.moveTo(...q); g.lineTo(q[0] + Math.sin(r) * 30, q[1] - Math.cos(r) * 30); g.stroke(); });
        const key = Math.round(q[0] / 14) + ',' + Math.round(q[1] / 14), up = (seen[key] = (seen[key] || 0) + 1) - 1, R = j ? 8 : 12;
        g.fillStyle = col; g.beginPath(); g.arc(q[0] + up * 20, q[1], R, 0, 7); g.fill(); g.fillStyle = '#fff'; g.font = `700 ${j ? 10 : 14}px sans-serif`; g.fillText(i + 1, q[0] + up * 20, q[1] + 0.5);
      }); });
      const miss = t.pts.map((pt, i) => S.p[pt.t] ? 0 : i + 1).filter(Boolean); if (miss.length) { g.textAlign = 'left'; g.fillStyle = '#c00'; g.font = '700 16px sans-serif'; g.fillText('без места: ' + miss.join(', '), 40, W - 16); }
    }
    return c.toDataURL('image/png');
  }, id, box, S, opt('--px', 1400));
  fs.writeFileSync(shot(a[1] || id + '-plan.png'), Buffer.from(url.split(',')[1], 'base64')); await b.close();
})();
