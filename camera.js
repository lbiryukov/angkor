/* Камера: видоискатель, компас и кнопка «Снять», после которой показывается всё, что известно о месте.
   На сайте кадр распознаётся прямо в телефоне (ONNX Runtime, без сети). Внутри Claude кадр смотрит Claude. */
(function () {
  'use strict';
  const AG = window.AG, { T, byId, h, $, label, windName } = AG;
  const video = $('#cam-video'), still = $('#cam-still'), top = $('#cam-top'), msg = $('#cam-msg'), bar = $('#cam-bar'), res = $('#cam-result');
  const LIVE = !AG.IN_CLAUDE && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  let stream = null, starting = false, presetId = null, heading = null, compass = false, shot = null, tick = 0, liveFailed = false;

  /* ---------- компас: куда смотрит задняя камера ---------- */
  function onOri(e) {
    let hd = null;
    if (typeof e.webkitCompassHeading === 'number' && !isNaN(e.webkitCompassHeading)) hd = e.webkitCompassHeading;
    else if (e.absolute && e.alpha != null && e.beta != null && e.gamma != null) {
      const r = Math.PI / 180, a = e.alpha * r, b = e.beta * r, g = e.gamma * r;
      /* вектор «из задней стенки телефона» в осях восток–север (формула из спецификации DeviceOrientation) */
      const vx = -Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g);
      const vy = -Math.sin(a) * Math.sin(g) + Math.cos(a) * Math.sin(b) * Math.cos(g);
      if (Math.abs(vx) + Math.abs(vy) > 0.15) hd = (Math.atan2(vx, vy) / r + 360) % 360;   /* телефон лежит плашмя — направления нет */
    }
    if (hd != null) heading = hd;
  }
  function startCompass() {
    if (compass || AG.IN_CLAUDE || !window.DeviceOrientationEvent) return;
    const add = () => { compass = true; window.addEventListener('deviceorientationabsolute', onOri); window.addEventListener('deviceorientation', onOri); };
    if (typeof DeviceOrientationEvent.requestPermission === 'function') DeviceOrientationEvent.requestPermission().then(s => { if (s === 'granted') add(); }).catch(() => {});
    else add();
  }
  function stopCompass() { if (!compass) return; compass = false; window.removeEventListener('deviceorientationabsolute', onOri); window.removeEventListener('deviceorientation', onOri); }

  /* ---------- распознавание в телефоне ---------- */
  const Recog = { state: 'idle', session: null, head: null, err: null };
  let headFile = null;
  const headJson = () => headFile || (headFile = fetch('model/head.json').then(r => { if (!r.ok) throw new Error('модель ещё не выложена'); return r.json(); }).catch(e => { headFile = null; throw e; }));
  function loadScript(src) { return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('нет файла ' + src)); document.head.append(s); }); }
  function recogReady() {
    if (AG.IN_CLAUDE) return Promise.reject(new Error('в Claude кадр смотрит Claude'));
    if (Recog.promise && Recog.state !== 'none') return Recog.promise;
    Recog.state = 'loading';
    Recog.promise = (async () => {
      const head = await headJson();
      await loadScript('ort/ort.wasm.min.js');
      const ort = window.ort; ort.env.wasm.wasmPaths = new URL('ort/', document.baseURI).href; ort.env.wasm.numThreads = 1;
      Recog.session = await ort.InferenceSession.create('model/' + head.model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
      head.Wf = new Float32Array(bytes(head.W).buffer);
      if (head.det) { const q = new Int8Array(bytes(head.det.W).buffer); head.det.Wf = Float32Array.from(q, (v, i) => v * head.det.s[Math.floor(i / head.dim)]); }   /* веса деталей сжаты до байта, s — шаг каждого класса */
      Recog.head = head; Recog.state = 'ready';
    })().catch(e => { Recog.state = 'none'; Recog.err = e; throw e; });
    return Recog.promise;
  }
  /* Барельефы и другая резьба: снимок сверяется с образцами по характерным точкам (relief.js). Сеть для этого не нужна, поэтому без неё сверка тоже работает. */
  let reliefFile = null;
  function reliefReady() {
    if (AG.IN_CLAUDE) return Promise.reject(new Error('в Claude кадр смотрит Claude'));
    return reliefFile || (reliefFile = headJson().then(async hd => {
      if (!hd.relief) return null; const r = await fetch('model/' + hd.relief); if (!r.ok) throw new Error('нет образцов рельефов'); return AG.relief.open(await r.arrayBuffer());
    }).catch(e => { reliefFile = null; throw e; }));
  }
  /* Сколько точек образца должно совпасть, чтобы сказать «это он» и «похоже». Среди того, что рядом с тобой, спутать почти нечего. А похожие деваты и башни есть
     во многих храмах, поэтому далёкому образцу верим только при очень полном совпадении. */
  const NEED = { near: [9, 7], any: [12, 9], far: [25, 25] };
  /* образцы деталей, которые рядом: по геопозиции или по отмеченному храму; ничего не известно — null */
  function around(s) {
    const gps = s && s.gps && s.pos && !AG.farFromPark() ? s.pos : null, here = s && s.here; if (!gps && !here) return null;
    const keys = new Set(), add = (id, pt) => { keys.add('@' + id); (pt.k || []).forEach(k => keys.add(k)); };
    if (gps) AG.nearPts(gps, 300 + Math.min(300, gps.acc || 0)).forEach(o => add(o.id, o.pt));
    if (here) T.forEach(t => { if (t === here || t.parent === here.id || here.parent === t.id || AG.dist(t, here) < 250) (t.pts || []).forEach(pt => add(t.id, pt)); });
    return keys;
  }
  /* s — что известно о кадре (место, геопозиция). Ответ: [{ key, n, box, lvl }], lvl 2 — узнан, 1 — похоже. Ключ «@id места» — вид, который доказывает только сам храм. */
  async function reliefs(canvas, s) {
    const db = await reliefReady(); if (!db) return [];
    const k = 640 / Math.max(canvas.width, canvas.height), c = document.createElement('canvas'), w = c.width = Math.round(canvas.width * k), hg = c.height = Math.round(canvas.height * k);
    const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(canvas, 0, 0, w, hg);
    const d = g.getImageData(0, 0, w, hg).data, gray = new Float32Array(w * hg); for (let i = 0, p = 0; p < gray.length; i += 4, p++) gray[p] = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
    const f = AG.relief.points(gray, w, hg, 900), near = around(s), mark = (use, need) => AG.relief.find(db, f, use).map(q => ({ ...q, lvl: q.n >= need[0] ? 2 : q.n >= need[1] ? 1 : 0 })).filter(q => q.lvl);
    let L = mark(near && (v => near.has(db.keys[v.k])), near ? NEED.near : NEED.any);
    if (near && !(L.length && L[0].lvl === 2)) L = [...mark(v => !near.has(db.keys[v.k]), NEED.far), ...L].sort((a, b) => b.n - a.n);
    return L.filter(q => q.n >= L[0].n * (L[0].key[0] === '@' ? 0.5 : 0.25));   /* рядом с сильным совпадением слабое — чаще повтор узора, чем вторая находка */
  }
  const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  /* Кладёт файлы модели в постоянный кэш, чтобы распознавание работало без сети. Ничего не запускает. */
  const MODEL_CACHE = 'angkor-model-v1';
  async function prefetch() {
    if (AG.IN_CLAUDE || !window.caches) return false;
    const head = await headJson().catch(() => null); if (!head) return false;
    const c = await caches.open(MODEL_CACHE), mine = [head.model, head.relief].filter(Boolean).map(f => 'model/' + f);
    for (const u of [...mine, 'ort/ort.wasm.min.js', 'ort/ort-wasm-simd-threaded.mjs', 'ort/ort-wasm-simd-threaded.wasm']) {
      const url = new URL(u, document.baseURI).href;
      if (!(await c.match(url))) { const r = await fetch(url); if (!r.ok) return false; await c.put(url, r); }
    }
    (await c.keys()).forEach(k => { if (/\/model\//.test(k.url) && !mine.some(f => k.url.endsWith('/' + f))) c.delete(k); });
    return true;
  }
  function tensorFrom(src, box) {
    const c = document.createElement('canvas'); c.width = c.height = 224;
    const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high';
    g.drawImage(src, box[0], box[1], box[2], box[3], 0, 0, 224, 224);
    const d = g.getImageData(0, 0, 224, 224).data, out = new Float32Array(3 * 224 * 224), M = [0.485, 0.456, 0.406], S = [0.229, 0.224, 0.225];
    for (let i = 0, p = 0; i < d.length; i += 4, p++) for (let ch = 0; ch < 3; ch++) out[ch * 50176 + p] = (d[i + ch] / 255 - M[ch]) / S[ch];
    return out;
  }
  /* линейный слой поверх признаков e длины n → вероятности */
  function softmax(hd, D, e, n) {
    const C = hd.classes.length, lg = new Float32Array(C); let mx = -1e9, z = 0;
    for (let c = 0; c < C; c++) { let v = hd.b[c]; const o = c * D; for (let i = 0; i < D; i++) v += hd.Wf[o + i] * e[i] / n; lg[c] = v; if (v > mx) mx = v; }
    for (let c = 0; c < C; c++) { lg[c] = Math.exp(lg[c] - mx); z += lg[c]; }
    return lg.map(v => v / z);
  }
  /* Прогон сети по кадру: вероятности храмов (all) и сюжетов (det, если модель их знает). Среднее по центральному квадрату и двум боковым (или верхнему и нижнему). */
  async function net(canvas) {
    await recogReady();
    const hd = Recog.head, D = hd.dim, w = canvas.width, hg = canvas.height, s = Math.min(w, hg), sq = s * 0.875;
    const boxes = [[(w - sq) / 2, (hg - sq) / 2, sq, sq]];
    if (w > hg * 1.15) boxes.push([0, 0, s, s], [w - s, 0, s, s]); else if (hg > w * 1.15) boxes.push([0, 0, s, s], [0, hg - s, s, s]);
    const acc = new Float32Array(hd.classes.length), dt = hd.det ? new Float32Array(hd.det.classes.length) : null;
    for (const b of boxes) {
      const out = await Recog.session.run({ input: new window.ort.Tensor('float32', tensorFrom(canvas, b), [1, 3, 224, 224]) });
      const e = out[Object.keys(out)[0]].data; let n = 1; if (hd.norm !== false) { n = 0; for (let i = 0; i < D; i++) n += e[i] * e[i]; n = Math.sqrt(n) || 1; }
      softmax(hd, D, e, n).forEach((v, c) => { acc[c] += v / boxes.length; }); if (dt) softmax(hd.det, D, e, n).forEach((v, c) => { dt[c] += v / boxes.length; });
    }
    return { all: hd.classes.map((id, i) => ({ id, p: acc[i] })).sort((a, b) => b.p - a.p), det: dt && new Map(hd.det.classes.map((k, i) => [k, { p: dt[i], q: hd.det.q[i] }])) };
  }
  /* Всё, что говорит сам снимок: узнанные рельефы (hits: ключ образца и сколько точек совпало), храмы и сюжеты. Не загрузилось что-то одно — отвечает другое. */
  async function look(canvas, s) {
    await new Promise(ok => setTimeout(ok, 30));   /* сначала показать снимок: счёт занимает телефон на полсекунды */
    const hits = await reliefs(canvas, s).catch(() => []), r = await net(canvas).catch(e => { if (!hits.length || hits[0].lvl < 2) throw e; return { all: [], det: null }; });
    r.hits = hits; return r;
  }
  const classify = canvas => net(canvas).then(r => r.all);
  /* К какому классу модели относится место: само, его комплекс или ближайший эталонный храм в 250 м. */
  function classOf(t) {
    const cls = Recog.head ? Recog.head.classes : null; if (!t || !cls) return null;
    if (cls.includes(t.id)) return t.id;
    if (t.parent && cls.includes(t.parent)) return t.parent;
    let best = null, bd = 250;
    cls.forEach(id => { const o = byId[id]; if (o) { const d = AG.dist(t, o); if (d < bd) { bd = d; best = id; } } });
    return best;
  }

  /* ---------- какая деталь в кадре ----------
     Складываются четыре подсказки: узнан ли рельеф по точкам (почти доказательство), какой сюжет увидела сеть, далеко ли деталь по геопозиции и туда ли смотрит камера.
     Без геопозиции остаются снимок и храм, без снимка — геопозиция и компас. Ответ: детали от самой вероятной; p — доля среди всех, v — во сколько раз сам снимок
     поднял её шансы, hit — узнанный рельеф. */
  const turn = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  function guess(s, rec) {
    const det = rec && rec.det, gps = s.gps && !AG.farFromPark() ? s.pos : null, near = gps ? AG.nearPts(gps, 140) : [], pick = rec && rec.pt; let list = [];
    const hits = new Map((rec && rec.hits || []).map(q => [q.key, q])), hit = pt => (pt.k || []).map(k => hits.get(k)).filter(Boolean).sort((a, b) => b.n - a.n)[0] || null;
    if (near.length) {
      const sg = Math.max(14, Math.min(40, gps.acc || 0));
      list = near.map(o => { const to = AG.lookAt(o.q), a = s.hd == null ? null : to != null ? turn(s.hd, to) : o.d > 12 ? turn(s.hd, o.brg) : null; return { id: o.id, n: o.n, pt: o.pt, d: o.d, w: (a == null ? 1 : a < 50 ? 1.4 : a < 95 ? 0.8 : 0.25) / (1 + (o.d / sg) * (o.d / sg)) }; });
    } else if (s.here) list = (s.here.pts || []).map((pt, n) => ({ id: s.here.id, n, pt, w: 1 }));
    else if (det) T.forEach(t => { const c = classOf(t), x = c && rec.all.find(q => q.id === c), w = 0.02 + (x ? x.p * (c === t.id ? 1 : 0.4) : 0); (t.pts || []).forEach((pt, n) => { if (pt.k) list.push({ id: t.id, n, pt, w }); }); });
    const add = (id, n, w) => { if (!list.some(o => o.id === id && o.n === n)) list.push({ id, n, pt: byId[id].pts[n], w }); };
    if (hits.size) T.forEach(t => (t.pts || []).forEach((pt, n) => { if (hit(pt)) add(t.id, n, 0.05); }));   /* узнанный рельеф берём, даже если по геопозиции он не рядом */
    if (pick) add(pick.id, pick.n, 1);
    list = list.filter(o => !o.pt.o);
    const up = k => { const r = det.get(k); return r ? r.p / r.q : 0; }, rest = det ? Math.max(0.3, Math.min(1, up('none'))) : 1; let sum = 0;
    list.forEach(o => {
      o.hit = hit(o.pt); const sure = o.hit && o.hit.lvl === 2, at = hits.get('@' + o.id); if (at) o.w *= at.lvl === 2 ? 30 : 3;   /* узнан сам храм */
      o.v = pick ? (o.id === pick.id && o.n === pick.n ? 1e3 : 1) : sure ? 100 * o.hit.n : (o.hit ? 30 : 1) * (!det ? 1 : o.pt.k ? Math.max(...o.pt.k.map(up)) : rest); o.s = o.w * o.v; sum += o.s;
    });
    list.forEach(o => { o.p = sum ? o.s / sum : 0; }); return list.sort((a, b) => b.s - a.s);
  }
  /* насколько верим первой: 3 — узнали по образцу, 2 — подходит сюжет, и другой такой детали рядом нет, 1 — похоже, 0 — снимок не помог, это просто ближайшая */
  const sure = o => (!o ? 0 : o.hit && o.hit.lvl === 2 ? 3 : o.v >= 5 && o.p >= 0.65 ? 2 : o.v >= 2 && o.p >= 0.2 ? 1 : 0);
  /* снимок с обведёнными находками: видно, что именно узнано */
  function outlined(canvas, list, cur) {
    const c = document.createElement('canvas'), k = 720 / Math.max(canvas.width, canvas.height), w = c.width = Math.round(canvas.width * k), hg = c.height = Math.round(canvas.height * k), g = c.getContext('2d');
    g.drawImage(canvas, 0, 0, w, hg); g.lineJoin = 'round';
    [...list.filter(o => o !== cur), cur].forEach(o => {
      if (!o.hit) return; g.beginPath(); o.hit.box.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x * w, y * hg)); g.closePath();
      g.lineWidth = 9; g.strokeStyle = 'rgba(0,0,0,.5)'; g.stroke(); g.lineWidth = 5; g.strokeStyle = o === cur ? '#ffcf6b' : 'rgba(255,255,255,.8)'; g.stroke();
    });
    return c;
  }
  const inFrame = o => o.hit.box.filter(([x, y]) => x > 0.02 && x < 0.98 && y > 0.02 && y < 0.98).length > 1;
  function seenBox(G, lvl, base, canvas) {
    const box = h('div', { class: 'seen' }), name = o => o.pt.t + (base && o.id === base.id ? '' : ' · ' + label(byId[o.id])), known = lvl === 3 ? G.filter(o => o.hit && o.hit.lvl === 2) : [];
    const paint = i => {
      const o = G[i], chip = q => h('button', { class: 'chip', type: 'button', onclick: () => paint(G.indexOf(q)) }, name(q)), row = (cap, l) => (l.length ? h('div', { class: 'chips' }, h('span', { class: 'small muted', text: cap }), l.map(chip)) : '');
      const more = known.length ? [] : G.filter((q, j) => j !== i && (lvl ? q.p > 0.04 : q.d < 45)).slice(0, 4), found = known.includes(o); box.textContent = '';
      box.append(h('div', { class: 'cap', text: (i && !found ? 'Другой вариант' : ['Ближе всего к тебе', 'Похоже на деталь', 'Скорее всего', 'В кадре'][lvl]) + (base && o.id === base.id ? '' : ' · ' + byId[o.id].name) }),
        found && canvas && (known.length > 1 || inFrame(o)) ? outlined(canvas, known, o) : '', AG.pointEl(o.id, o.n),
        row('Ещё в кадре:', known.filter(q => q !== o)), row(lvl ? 'Или это:' : 'Ещё рядом:', more));
      AG.paintDst(box);
    };
    paint(0); return box;
  }

  /* ---------- поток камеры ---------- */
  function startStream() {
    if (!LIVE || stream || starting) return;
    starting = true;
    /* если камера не ответила за 6 секунд (нет разрешения, нет устройства), даём снять обычной камерой телефона */
    setTimeout(() => { if (!stream && AG.state.tab === 'camera' && !shot) { liveFailed = true; showMsg('Камера не включилась. Если браузер спросил разрешение, ответь на него. Или нажми круглую кнопку: откроется обычная камера телефона.'); paintBar(); } }, 6000);
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then(s => {
        if (AG.state.tab !== 'camera' || shot) { s.getTracks().forEach(t => t.stop()); return; }
        stream = s; liveFailed = false; video.srcObject = s; video.hidden = false; msg.hidden = true; paintBar();
        return video.play().catch(() => {});
      })
      .catch(e => {
        liveFailed = true;
        showMsg(e && e.name === 'NotAllowedError' ? 'Браузер не дал доступ к камере. Разреши его в настройках сайта или нажми «Снять»: откроется обычная камера телефона.' : 'Не получилось включить камеру прямо здесь. Нажми «Снять»: откроется обычная камера телефона.');
        paintBar();
      })
      .then(() => { starting = false; });
  }
  function stopStream() { if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null; } }
  function showMsg(text) { msg.textContent = ''; msg.hidden = false; msg.append(h('p', { text })); }

  /* ---------- панель кнопок и подписи в видоискателе ---------- */
  function fileInput(capture, onFile) {
    const inp = h('input', { type: 'file', accept: 'image/*', 'aria-label': capture ? 'Снять' : 'Выбрать снимок из галереи' });
    if (capture) inp.setAttribute('capture', 'environment');
    inp.addEventListener('change', () => { if (inp.files && inp.files[0]) onFile(inp.files[0]); inp.value = ''; });
    return inp;
  }
  function paintBar() {
    bar.textContent = '';
    const useLive = LIVE && !liveFailed;
    const gallery = h('label', { class: 'cam-side' }, 'Из галереи', fileInput(false, f => fromFile(f, true)));
    const shutter = useLive ? h('button', { class: 'shutter', type: 'button', 'aria-label': 'Снять', onclick: snapLive })
      : h('label', { class: 'shutter', 'aria-label': 'Снять' }, fileInput(true, f => fromFile(f, false)));
    bar.append(gallery, shutter, h('span'));
    if (!useLive && msg.hidden) showMsg('Нажми круглую кнопку: откроется камера телефона. После кадра здесь появится всё, что известно об этом месте.');
  }
  function paintTop() {
    top.textContent = '';
    const p = AG.pos(), cur = AG.currentTemple();
    if (p && cur) top.append(h('span', { class: 'cam-chip' }, p.src === 'gps' ? 'Ты здесь: ' : 'Отмечено: ', h('b', { text: label(cur) })));
    else if (p && p.src === 'gps' && !AG.farFromPark()) { const n = AG.nearest()[0]; top.append(h('span', { class: 'cam-chip' }, 'Ближайшее: ', h('b', { text: label(n.t) }), ' · ' + AG.fmtDist(n.d))); }
    else if (presetId && byId[presetId]) top.append(h('span', { class: 'cam-chip' }, 'Сверяю с: ', h('b', { text: label(byId[presetId]) })));
    else top.append(h('span', { class: 'cam-chip', text: AG.CAN_GPS ? 'Геопозиция выключена' : 'Место не отмечено' }));
    if (!AG.IN_CLAUDE && Recog.state === 'loading') top.append(h('span', { class: 'cam-chip', text: 'Загружаю модель распознавания…' }));
    else if (!AG.IN_CLAUDE && Recog.state === 'none') top.append(h('span', { class: 'cam-chip', text: 'Модель не загружена: один раз нужна сеть' }));
    const by = p && p.src === 'gps' && !AG.farFromPark() ? AG.nearPts(p, 30)[0] : null; const far = by && AG.fmtNear(by.d, p.acc); if (by) top.append(h('span', { class: 'cam-chip' }, 'Рядом: ', h('b', { text: by.pt.t }), far === 'рядом' ? '' : ' · ' + far));
    if (heading != null) top.append(h('span', { class: 'cam-chip', text: 'Смотришь на ' + windName(heading) }));
    const ahead = lookingAt()[0];
    if (ahead) top.append(h('span', { class: 'cam-chip' }, 'Впереди: ', h('b', { text: label(ahead.t) }), ' · ' + AG.fmtDist(ahead.d)));
  }
  /* Что лежит в направлении камеры: в секторе ±25° и ближе 3 км, кроме места, внутри которого стоишь. */
  function lookingAt() {
    const p = AG.pos(); if (!p || p.src !== 'gps' || heading == null) return [];
    return T.map(t => ({ t, d: AG.dist(p, t), a: Math.abs(((AG.bearing(p, t) - heading + 540) % 360) - 180) }))
      .filter(o => o.d < 3000 && o.d > Math.min(o.t.r, 150) * 0.6 && o.a <= 25).sort((x, y) => x.d - y.d).slice(0, 4);
  }

  /* ---------- съёмка ---------- */
  function snapLive() {
    if (!stream || !video.videoWidth) return;
    const k = Math.min(1, 1400 / Math.max(video.videoWidth, video.videoHeight));
    const c = document.createElement('canvas'); c.width = Math.round(video.videoWidth * k); c.height = Math.round(video.videoHeight * k);
    c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
    onShot(c, false);
  }
  function fromFile(file, fromGallery) {
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      const k = Math.min(1, 1400 / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      onShot(c, fromGallery);
    };
    im.onerror = () => { URL.revokeObjectURL(url); showMsg('Этот файл не открывается как изображение. Попробуй JPEG или PNG.'); };
    im.src = url;
  }
  /* Рассказ о месте: название, короткий и средний тексты. После снимка он начинается сам, если место определено
     уверенно и о нём ещё не рассказывали; выключатель «Читать сразу» стоит рядом с кнопкой «Слушать». */
  const heard = {}, autoOn = () => AG.store.get('autoVoice', true) !== false;
  const story = t => AG.speak([t.name + '.', t.s, t.m], t.id, ['n', 's', 'm']);
  function onShot(canvas, fromGallery) {
    if (autoOn()) AG.primeVoice();
    const p = AG.pos();
    /* место на момент кадра; для снимка из галереи оно неизвестно */
    const here = fromGallery ? null : (AG.currentTemple() || (presetId && byId[presetId]) || null);
    const nearest = !fromGallery && p && p.src === 'gps' && !AG.farFromPark() ? AG.nearest()[0] : null;
    shot = { canvas, fromGallery, here, nearest, pos: p, gps: !fromGallery && p && p.src === 'gps', ahead: fromGallery ? [] : lookingAt(), hd: fromGallery ? null : heading };
    still.src = canvas.toDataURL('image/jpeg', 0.8); still.hidden = false; video.hidden = true; msg.hidden = true;
    stopStream(); bar.hidden = true; top.hidden = true;
    render(null, 'wait');
    recognize(canvas).then(rec => { if (shot && shot.canvas === canvas) render(rec, 'done'); }, e => { if (shot && shot.canvas === canvas) render(null, 'none', e); });
  }
  function again() {
    AG.stopVoice(); shot = null; res.hidden = true; res.textContent = ''; still.hidden = true; still.removeAttribute('src');
    bar.hidden = false; top.hidden = false; video.hidden = false; paintBar(); paintTop(); startStream();
  }

  /* ---------- распознавание: телефон или Claude ---------- */
  async function recognize(canvas) {
    if (AG.AI.kind === 'claude' && AG.AI.images) {
      const blob = await new Promise((ok, no) => canvas.toBlob(b => (b ? ok(b) : no(new Error('кадр не сохранился'))), 'image/jpeg', 0.85));
      const loc = shot.here ? 'Посетитель находится здесь: ' + shot.here.name + ' (id ' + shot.here.id + ').' : 'Данных о местоположении нет.';
      const prompt = 'Ты гид-эксперт по храмам Ангкора в Камбодже. На снимке кадр, который сделал посетитель. Определи, какое это место и что именно в кадре.\n\n' +
        'Места путеводителя (id — название):\n' + T.map(t => t.id + ' — ' + t.name + ' (' + t.latin + ')').join('\n') + '\n\n' +
        'Детали мест (id: номер название; …):\n' + (shot.here ? [shot.here] : T.filter(t => (t.tier || 3) < 3)).map(t => t.id + ': ' + (t.pts || []).map((q, i) => (i + 1) + ' ' + q.t + (shot.here ? ' — ' + q.w : '')).join('; ')).join('\n') + '\n\n' +
        'Местоположение: ' + loc + '\nЕсли по одному снимку место определить нельзя (мелкая деталь, барельеф, джунгли), опирайся на местоположение и прямо скажи об этом. Если на снимке вообще не Ангкор, скажи это.\n' +
        '\nОтветь только JSON, без пояснений и без markdown, по-русски, обращаясь на «ты»:\n' +
        '{"temple_id": "id из списка или null", "confidence": число от 0 до 1 — уверенность по самому снимку, "point": номер детали этого места из списка, если в кадре именно она, иначе null, "spot": "где в храме сделан кадр, если понятно, иначе пустая строка", "what": "что в кадре, 2–4 предложения: сюжет, детали, на что обратить внимание"}';
      const raw = await AG.ask(prompt, blob);
      let r = null; try { const m = raw.match(/\{[\s\S]*\}/); r = m ? JSON.parse(m[0]) : null; } catch (e) { r = null; }
      if (!r) return { by: 'claude', top: [], what: raw.trim() };
      const conf = typeof r.confidence === 'number' && r.confidence >= 0 && r.confidence <= 1 ? r.confidence : 0.5;
      const at = r.temple_id && byId[r.temple_id] || shot.here, n = Number(r.point) - 1;
      return { by: 'claude', pt: r.point != null && at && at.pts && at.pts[n] && !at.pts[n].o ? { id: at.id, n } : null, top: r.temple_id && byId[r.temple_id] ? [{ id: r.temple_id, p: conf }] : [], what: typeof r.what === 'string' ? r.what.trim() : '', spot: typeof r.spot === 'string' ? r.spot.trim() : '' };
    }
    if (AG.IN_CLAUDE) throw (AG.AI.ready ? { code: 'no_ai' } : new Error('Claude ещё подключается'));
    const r = await AG.cam.look(canvas, shot);
    return { by: 'phone', top: r.all.slice(0, 3), all: r.all, det: r.det, hits: r.hits };
  }

  /* ---------- результат ---------- */
  function render(rec, phase, err) {
    res.textContent = ''; res.hidden = false; res.scrollTop = 0;
    const s = shot, top1 = rec && rec.top[0], recT = top1 ? byId[top1.id] : null;
    const hereCls = rec && rec.by === 'phone' ? classOf(s.here || (s.nearest && s.nearest.d < 400 ? s.nearest.t : null)) : (s.here ? s.here.id : null);
    let cls = '', head, sub = '', subject = s.here || null; const G = guess(s, rec), lvl = sure(G[0]);

    if (phase === 'wait') { head = s.here ? 'Ты здесь: ' + s.here.name : s.nearest ? 'Ближайшее место: ' + s.nearest.t.name + ', ' + AG.fmtDist(s.nearest.d) : 'Смотрю на кадр…'; sub = 'Сверяю снимок…'; if (!subject && s.nearest && s.nearest.d < 600) subject = s.nearest.t; }
    else if (!rec) {
      head = s.here ? 'Ты здесь: ' + s.here.name : s.nearest ? 'Ближайшее место: ' + s.nearest.t.name + ', ' + AG.fmtDist(s.nearest.d) : 'Место не определено';
      sub = err && err.code ? AG.aiError(err) : 'Сверка по снимку недоступна' + (err && err.message ? ': ' + err.message : '') + '. Показываю то, что известно по месту.';
      if (!subject && s.nearest && s.nearest.d < 600) subject = s.nearest.t;
    } else if (!recT) {
      head = s.here ? 'Ты здесь: ' + s.here.name : 'По снимку место не определить'; sub = s.here ? 'Сам кадр ничего не добавил: снят фрагмент, который встречается во многих храмах.' : 'Сними общий план: башню, ворота или фасад.';
    } else if (s.here && hereCls) {
      const pHere = rec.all ? (rec.all.find(x => x.id === hereCls) || { p: 0 }).p : (top1.id === hereCls ? top1.p : 0);
      const rank = rec.all ? rec.all.findIndex(x => x.id === hereCls) : (top1.id === hereCls ? 0 : 9);
      if (rank === 0 || (rank <= 2 && pHere >= 0.15)) { cls = 'ok'; head = 'Совпадает: ' + s.here.name; sub = (s.gps ? 'Геопозиция и снимок говорят об одном месте.' : 'Снимок подтверждает отмеченное место.'); }
      else if (top1.p >= 0.6) { cls = 'bad'; head = 'Не совпадает'; sub = 'По месту ты здесь: «' + s.here.name + '», а кадр больше похож на «' + recT.name + '». Чаще ошибается снимок, чем GPS; проверь по карте.'; }
      else { head = 'Ты здесь: ' + s.here.name; sub = 'По снимку уверенности нет: кадр подходит нескольким храмам.'; }
    } else if (s.here) { head = 'Ты здесь: ' + s.here.name; sub = 'Для этого места нет эталонных снимков, поэтому сверяю только по геопозиции.'; }
    else if (top1.p >= 0.45) { head = 'Похоже на: ' + recT.name; sub = s.fromGallery ? 'Снимок из галереи: место съёмки неизвестно, сужу только по изображению.' : 'Место не отмечено, сужу только по изображению.'; subject = recT; }
    else { head = 'По снимку уверенности нет'; sub = 'Ближе всего: ' + rec.top.map(x => byId[x.id] ? label(byId[x.id]) : x.id).join(', ') + '.'; }

    /* Узнанная деталь надёжнее общего вида: снимок барельефа крупным планом храм почти не показывает. view — узнан вид, у которого нет своего пункта: он доказывает только храм. */
    const proof = lvl === 3, hit0 = rec && rec.hits && rec.hits[0], view = !proof && hit0 && hit0.lvl === 2 && hit0.key[0] === '@' ? byId[hit0.key.slice(1)] : null, seen = view || (lvl > 1 ? byId[G[0].id] : null);
    if (seen) {
      const what = '«' + G[0].pt.t + '»', near = s.here && (seen === s.here || seen.parent === s.here.id || s.here.parent === seen.id);
      const say = lvl > 1 && (!view || G[0].id === view.id) ? (proof ? 'В кадре ' : 'Скорее всего, в кадре ') + what + '.' : 'Такой вид есть среди образцов, но отдельного пункта к нему нет.';
      if (near) { cls = 'ok'; subject = view ? s.here : seen; head = 'Ты здесь: ' + subject.name; sub = say; }
      else if (!s.here) { subject = seen; head = (proof || view ? 'Это ' : 'Похоже на: ') + seen.name; sub = say + (s.fromGallery ? ' Место съёмки неизвестно, сужу только по снимку.' : s.gps ? '' : ' Место не отмечено, сужу только по снимку.'); }
      else if (proof || view) { cls = 'bad'; subject = seen; head = 'Не совпадает'; sub = 'По месту ты здесь: «' + s.here.name + '», а ' + (proof ? 'в кадре ' + what + ', это ' + seen.name : 'такой вид есть в другом месте: ' + seen.name) + '.'; }
    }
    const box = h('div', { class: 'pad' });
    /* кнопка рассказа стоит и здесь, наверху: когда он начинается сам, остановить его можно, не листая вниз */
    box.append(h('div', { class: 'verdict ' + cls }, h('div', null, h('b', { text: head }), h('span', { class: 'small muted', text: sub })),
      subject ? h('button', { class: 'btn play', 'data-listen': 'icon', type: 'button', hidden: true, onclick: () => story(subject) }, '▶') : null));
    if (lvl || (G[0] && G[0].d < 45)) box.append(seenBox(G, lvl, subject, s.canvas));
    if (rec && rec.top.length && rec.by === 'phone' && !proof && !view && !(lvl > 1 && s.here)) box.append(h('div', { class: 'guess' }, rec.top.map(x => [h('span', { text: byId[x.id] ? byId[x.id].name : x.id }), h('span', { class: 'muted', text: Math.round(x.p * 100) + '%' }), h('i', null, h('u', { style: 'width:' + Math.round(x.p * 100) + '%' }))])));
    if (rec && rec.spot) box.append(h('p', { class: 'small muted', text: 'Где это: ' + rec.spot }));
    if (rec && rec.what) box.append(h('p', { class: 'answer', text: rec.what }));

    let top = null;
    if (subject) {
      const t = subject;
      top = AG.heading(t, 'h2', s.turned === t.id); s.turned = t.id;
      box.append(top.el,
        h('div', { class: 'txt' }, h('p', { text: t.s }), h('p', { text: t.m })),
        h('div', { class: 'row-btns' },
          h('button', { class: 'btn primary', type: 'button', onclick: () => AG.openTemple(t.id) }, 'Открыть карточку'),
          h('button', { class: 'btn quiet', 'data-listen': '1', type: 'button', hidden: true, onclick: () => story(t) }, 'Слушать'),
          h('button', { class: 'btn quiet' + (autoOn() ? ' on' : ''), 'data-voice': '1', type: 'button', hidden: true, 'aria-pressed': String(autoOn()), 'aria-label': 'Начинать рассказ сразу после снимка',
            onclick: e => { const on = !autoOn(); AG.store.set('autoVoice', on); e.currentTarget.classList.toggle('on', on); e.currentTarget.setAttribute('aria-pressed', String(on)); e.currentTarget.textContent = (on ? '✓ ' : '') + 'Читать сразу'; } }, (autoOn() ? '✓ ' : '') + 'Читать сразу'),
          !s.gps && !(AG.pos() && AG.pos().id === t.id) ? h('button', { class: 'btn', type: 'button', onclick: e => { AG.markHere(t.id); e.target.textContent = '● Отмечено'; e.target.classList.add('on'); } }, 'Я здесь') : null));
      /* по геопозиции — ближайшие пункты, без неё — самые важные, по ходу осмотра */
      const by = s.gps && !AG.farFromPark() ? AG.nearPts(s.pos, 400, t.id).map(o => o.n) : [], P = t.pts || [], six = by.length > 2 ? by.slice(0, 6) : P.map((p, i) => i).sort((a, b) => AG.lv(P[a]) - AG.lv(P[b]) || a - b).slice(0, 6).sort((a, b) => a - b);
      if (t.pts && t.pts.length) box.append(h('h2', { class: 'sec-h', text: by.length > 2 ? 'Что смотреть рядом' : 'Что смотреть' }),
        h('div', { class: 'pts' }, six.map(i => AG.pointEl(t.id, i, AG.lv(P[i]) === 3))),
        t.pts.length > 6 ? h('div', { class: 'row-btns' }, h('button', { class: 'btn quiet', type: 'button', onclick: () => AG.openTemple(t.id) }, 'Ещё ' + (t.pts.length - 6) + ' в карточке →')) : null);
    }
    if (recT && recT !== subject && phase === 'done') box.append(h('div', { class: 'row-btns' }, h('button', { class: 'btn', type: 'button', onclick: () => AG.openTemple(recT.id) }, 'Открыть: ' + label(recT))));
    if (s.ahead.length) box.append(h('h2', { class: 'sec-h', text: 'В той стороне, куда смотрит камера' }),
      h('div', { class: 'chips' }, s.ahead.map(o => h('button', { class: 'chip', type: 'button', onclick: () => AG.openTemple(o.t.id) }, label(o.t) + ' · ' + AG.fmtDist(o.d)))),
      h('p', { class: 'small muted', text: 'По компасу телефона, примерно: ' + windName(s.hd) + '.' }));
    const base = subject || (s.nearest && s.nearest.t);
    if (base) {
      const near = T.filter(o => o !== base).map(o => ({ t: o, d: AG.dist(base, o) })).sort((a, b) => a.d - b.d).slice(0, 5);
      box.append(h('h2', { class: 'sec-h', text: 'Рядом' }), h('div', { class: 'chips' }, near.map(n => h('button', { class: 'chip', type: 'button', onclick: () => AG.openTemple(n.t.id) }, label(n.t) + ' · ' + AG.fmtDist(n.d)))));
    }
    box.append(h('div', { class: 'row-btns' }, h('button', { class: 'btn primary', type: 'button', onclick: again }, 'Снять ещё')));
    res.append(h('div', { class: 'grab' }), box); AG.paintDst(box);
    if (top) top.start();
    AG.refreshVoice();
    /* сам рассказ начинаем, только когда место не вызывает сомнений: оно известно по геопозиции или отметке и кадр с ним не спорит, либо узнана деталь, либо снимок уверенно похож на храм */
    const firm = cls !== 'bad' && (s.here ? true : !!seen || !!(top1 && top1.p >= 0.6 && subject === recT));
    if (phase !== 'wait' && subject && firm && autoOn() && !heard[subject.id] && !AG.Voice.on) { heard[subject.id] = 1; story(subject); }
  }

  /* ---------- жизненный цикл ---------- */
  function init() { paintBar(); paintTop(); }
  function enter() {
    startCompass();
    if (!shot) { paintBar(); paintTop(); startStream(); if (!AG.IN_CLAUDE) { recogReady().catch(() => {}); reliefReady().catch(() => {}); } }
    clearInterval(tick); tick = setInterval(() => { if (!shot) paintTop(); }, 700);
  }
  function leave() { clearInterval(tick); stopStream(); stopCompass(); AG.stopVoice(); }
  Object.assign(AG.cam, {
    init, enter, leave, onPos: () => { if (AG.state.tab === 'camera' && !shot) paintTop(); }, onAI: () => {},
    preset: id => { presetId = id; if (shot) again(); }, heading: () => heading, classify, look, reliefs, guess, sure, recogReady, reliefReady, prefetch
  });
})();
