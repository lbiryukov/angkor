/* Камера: видоискатель, компас и кнопка «Снять», после которой показывается всё, что известно о месте.
   На сайте кадр распознаётся прямо в телефоне (ONNX Runtime, без сети). Внутри Claude кадр смотрит Claude. */
(function () {
  'use strict';
  const AG = window.AG, { T, byId, h, $, label } = AG;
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
  const WIND = ['север', 'северо-восток', 'восток', 'юго-восток', 'юг', 'юго-запад', 'запад', 'северо-запад'];
  const windName = d => WIND[Math.round(d / 45) % 8];

  /* ---------- распознавание в телефоне ---------- */
  const Recog = { state: 'idle', session: null, head: null, err: null };
  function loadScript(src) { return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('нет файла ' + src)); document.head.append(s); }); }
  function recogReady() {
    if (AG.IN_CLAUDE) return Promise.reject(new Error('в Claude кадр смотрит Claude'));
    if (Recog.promise && Recog.state !== 'none') return Recog.promise;
    Recog.state = 'loading';
    Recog.promise = (async () => {
      const head = await fetch('model/head.json').then(r => { if (!r.ok) throw new Error('модель ещё не выложена'); return r.json(); });
      await loadScript('ort/ort.wasm.min.js');
      const ort = window.ort; ort.env.wasm.wasmPaths = new URL('ort/', document.baseURI).href; ort.env.wasm.numThreads = 1;
      Recog.session = await ort.InferenceSession.create('model/' + head.model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
      const bin = atob(head.W), buf = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      head.Wf = new Float32Array(buf.buffer); Recog.head = head; Recog.state = 'ready';
    })().catch(e => { Recog.state = 'none'; Recog.err = e; throw e; });
    return Recog.promise;
  }
  /* Кладёт файлы модели в постоянный кэш, чтобы распознавание работало без сети. Ничего не запускает. */
  const MODEL_CACHE = 'angkor-model-v1';
  async function prefetch() {
    if (AG.IN_CLAUDE || !window.caches) return false;
    const head = await fetch('model/head.json').then(r => r.ok ? r.json() : null).catch(() => null); if (!head) return false;
    const c = await caches.open(MODEL_CACHE);
    for (const u of ['ort/ort.wasm.min.js', 'ort/ort-wasm-simd-threaded.mjs', 'ort/ort-wasm-simd-threaded.wasm', 'model/' + head.model]) {
      const url = new URL(u, document.baseURI).href;
      if (!(await c.match(url))) { const r = await fetch(url); if (!r.ok) return false; await c.put(url, r); }
    }
    (await c.keys()).forEach(k => { if (/\/model\//.test(k.url) && !k.url.endsWith('/' + head.model)) c.delete(k); });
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
  /* Возвращает вероятности по классам модели: среднее по центральному квадрату и двум боковым (или верхнему и нижнему). */
  async function classify(canvas) {
    await recogReady();
    const hd = Recog.head, D = hd.dim, C = hd.classes.length, w = canvas.width, hg = canvas.height, s = Math.min(w, hg), sq = s * 0.875;
    const boxes = [[(w - sq) / 2, (hg - sq) / 2, sq, sq]];
    if (w > hg * 1.15) boxes.push([0, 0, s, s], [w - s, 0, s, s]); else if (hg > w * 1.15) boxes.push([0, 0, s, s], [0, hg - s, s, s]);
    const acc = new Float32Array(C);
    for (const b of boxes) {
      const out = await Recog.session.run({ input: new window.ort.Tensor('float32', tensorFrom(canvas, b), [1, 3, 224, 224]) });
      const e = out[Object.keys(out)[0]].data; let n = 1; if (hd.norm !== false) { n = 0; for (let i = 0; i < D; i++) n += e[i] * e[i]; n = Math.sqrt(n) || 1; }
      const lg = new Float32Array(C); let mx = -1e9;
      for (let c = 0; c < C; c++) { let v = hd.b[c]; const o = c * D; for (let i = 0; i < D; i++) v += hd.Wf[o + i] * e[i] / n; lg[c] = v; if (v > mx) mx = v; }
      let z = 0; for (let c = 0; c < C; c++) { lg[c] = Math.exp(lg[c] - mx); z += lg[c]; }
      for (let c = 0; c < C; c++) acc[c] += lg[c] / z / boxes.length;
    }
    return hd.classes.map((id, i) => ({ id, p: acc[i] })).sort((a, b) => b.p - a.p);
  }
  /* К какому классу модели относится место: само, его комплекс или ближайший эталонный храм в 250 м. */
  function classOf(t) {
    const cls = Recog.head ? Recog.head.classes : null; if (!t || !cls) return null;
    if (cls.includes(t.id)) return t.id;
    if (t.parent && cls.includes(t.parent)) return t.parent;
    let best = null, bd = 250;
    cls.forEach(id => { const o = byId[id]; if (o) { const d = AG.dist(t, o); if (d < bd) { bd = d; best = id; } } });
    return best;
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
  function onShot(canvas, fromGallery) {
    const p = AG.pos();
    /* место на момент кадра; для снимка из галереи оно неизвестно */
    const here = fromGallery ? null : (AG.currentTemple() || (presetId && byId[presetId]) || null);
    const nearest = !fromGallery && p && p.src === 'gps' && !AG.farFromPark() ? AG.nearest()[0] : null;
    shot = { canvas, fromGallery, here, nearest, gps: !fromGallery && p && p.src === 'gps', ahead: fromGallery ? [] : lookingAt(), hd: fromGallery ? null : heading };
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
        'Местоположение: ' + loc + '\nЕсли по одному снимку место определить нельзя (мелкая деталь, барельеф, джунгли), опирайся на местоположение и прямо скажи об этом. Если на снимке вообще не Ангкор, скажи это.\n' +
        '\nОтветь только JSON, без пояснений и без markdown, по-русски, обращаясь на «ты»:\n' +
        '{"temple_id": "id из списка или null", "confidence": число от 0 до 1 — уверенность по самому снимку, "spot": "где в храме сделан кадр, если понятно, иначе пустая строка", "what": "что в кадре, 2–4 предложения: сюжет, детали, на что обратить внимание"}';
      const raw = await AG.ask(prompt, blob);
      let r = null; try { const m = raw.match(/\{[\s\S]*\}/); r = m ? JSON.parse(m[0]) : null; } catch (e) { r = null; }
      if (!r) return { by: 'claude', top: [], what: raw.trim() };
      const conf = typeof r.confidence === 'number' && r.confidence >= 0 && r.confidence <= 1 ? r.confidence : 0.5;
      return { by: 'claude', top: r.temple_id && byId[r.temple_id] ? [{ id: r.temple_id, p: conf }] : [], what: typeof r.what === 'string' ? r.what.trim() : '', spot: typeof r.spot === 'string' ? r.spot.trim() : '' };
    }
    if (AG.IN_CLAUDE) throw (AG.AI.ready ? { code: 'no_ai' } : new Error('Claude ещё подключается'));
    const raw = await classify(canvas);
    return { by: 'phone', top: raw.slice(0, 3), all: raw };
  }

  /* ---------- результат ---------- */
  function render(rec, phase, err) {
    res.textContent = ''; res.hidden = false; res.scrollTop = 0;
    const s = shot, top1 = rec && rec.top[0], recT = top1 ? byId[top1.id] : null;
    const hereCls = rec && rec.by === 'phone' ? classOf(s.here || (s.nearest && s.nearest.d < 400 ? s.nearest.t : null)) : (s.here ? s.here.id : null);
    let cls = '', head, sub = '', subject = s.here || null;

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

    const box = h('div', { class: 'pad' });
    box.append(h('div', { class: 'verdict ' + cls }, h('div', null, h('b', { text: head }), h('span', { class: 'small muted', text: sub }))));
    if (rec && rec.top.length && rec.by === 'phone') box.append(h('div', { class: 'guess' }, rec.top.map(x => [h('span', { text: byId[x.id] ? byId[x.id].name : x.id }), h('span', { class: 'muted', text: Math.round(x.p * 100) + '%' }), h('i', null, h('u', { style: 'width:' + Math.round(x.p * 100) + '%' }))])));
    if (rec && rec.spot) box.append(h('p', { class: 'small muted', text: 'Где это: ' + rec.spot }));
    if (rec && rec.what) box.append(h('p', { class: 'answer', text: rec.what }));

    if (subject) {
      const t = subject;
      box.append(h('div', { class: 'hero', style: 'padding-bottom:10px' },
        h('div', { class: 'eyebrow', text: [AG.GROUPS[t.group], t.style ? 'стиль ' + t.style : null].filter(Boolean).join(' · ') }),
        h('h2', { class: 'title', style: 'font-size:28px', text: t.name }),
        h('div', { class: 'latin', text: [t.built, t.kingName].filter(Boolean).join(' · ') })),
        h('div', { class: 'txt' }, h('p', { text: t.s }), h('p', { text: t.m })),
        h('div', { class: 'row-btns' },
          h('button', { class: 'btn primary', type: 'button', onclick: () => AG.openTemple(t.id) }, 'Открыть карточку'),
          h('button', { class: 'btn quiet', 'data-listen': '1', type: 'button', hidden: true, onclick: () => AG.speak([t.name + '.', t.s, t.m]) }, 'Слушать'),
          !s.gps && !(AG.pos() && AG.pos().id === t.id) ? h('button', { class: 'btn', type: 'button', onclick: e => { AG.markHere(t.id); e.target.textContent = '● Отмечено'; e.target.classList.add('on'); } }, 'Я здесь') : null));
      if (t.pts && t.pts.length) box.append(h('h2', { class: 'sec-h', text: 'Что смотреть' }),
        h('div', { class: 'pts' }, t.pts.slice(0, 6).map(p => h('div', { class: 'pt' }, h('h4', { text: p.t }), h('div', { class: 'w', text: p.w }), h('p', { text: p.d })))),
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
    res.append(h('div', { class: 'grab' }), box);
    AG.refreshVoice();
  }

  /* ---------- жизненный цикл ---------- */
  function init() { paintBar(); paintTop(); }
  function enter() {
    startCompass();
    if (!shot) { paintBar(); paintTop(); startStream(); if (!AG.IN_CLAUDE) recogReady().catch(() => {}); }
    clearInterval(tick); tick = setInterval(() => { if (!shot) paintTop(); }, 700);
  }
  function leave() { clearInterval(tick); stopStream(); stopCompass(); AG.stopVoice(); }
  Object.assign(AG.cam, {
    init, enter, leave, onPos: () => { if (AG.state.tab === 'camera' && !shot) paintTop(); }, onAI: () => {},
    preset: id => { presetId = id; if (shot) again(); }, heading: () => heading, classify, recogReady, prefetch
  });
})();
