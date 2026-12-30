// Характерные точки снимков для базы образцов, тем же кодом, что в телефоне (relief.js). Запускает reliefs.py.
// node points.js <кадры.raw> <точки.bin> <сколько точек>
// Вход: u32 n, затем n × (u16 ширина, u16 высота, яркость по байту). Выход: на каждый кадр u32 k, k × 3 f32 (x, y, масштаб), k × 128 f32.
const fs = require('fs'), path = require('path'), R = require(path.join(__dirname, '../../relief.js')), [, , inp, out, max] = process.argv, b = fs.readFileSync(inp), O = [];
for (let i = 0, o = 4, n = b.readUInt32LE(0); i < n; i++) {
  const w = b.readUInt16LE(o), h = b.readUInt16LE(o + 2), g = new Float32Array(w * h); o += 4;
  for (let j = 0; j < w * h; j++) g[j] = b[o + j] / 255; o += w * h;
  const p = R.points(g, w, h, +max), k = Buffer.alloc(4); k.writeUInt32LE(p.n); O.push(k, Buffer.from(p.xy.buffer), Buffer.from(p.d.buffer));
}
fs.writeFileSync(out, Buffer.concat(O));
