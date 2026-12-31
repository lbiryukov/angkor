/* Фотографии мест и пунктов «Что смотреть»: ряды в карточках, просмотр на весь экран, запас для работы без сети.
   Что где показать, кто снял и по какой лицензии — в photos.js (собирает tools/photos/build.py), сами снимки — в папке photos/.
   Внутри Claude файлов снимков нет, поэтому там всё это молчит. */
(function () {
  'use strict';
  const AG = window.AG, { $, h, byId } = AG, D = AG.IN_CLAUDE ? null : window.ANGKOR_PHOTOS || null, CACHE = 'angkor-photos-v1';
  const url = k => D.dir + k + '.avif';
  /* снимки места (title пуст) или его пункта: { k, w, h, by, lic, year, file, cap } */
  function list(id, title) {
    const t = D && D.t[id];
    return ((t && t[title || '']) || []).map(k => { const p = D.p[k]; return { k, w: p[0], h: p[1], by: D.by[p[2]], lic: D.lic[p[3]], year: p[4], file: p[5], cap: p[6] || '' }; });
  }

  /* ---------- ряды в карточках ---------- */
  /* Все снимки ряда одной высоты и вместе занимают его ширину: доля каждого равна его пропорции.
     kind: '' — под пунктом, 'big' — лента места, листается вбок, 'mini' — карточка детали на карте */
  function row(id, title, kind) {
    const L = list(id, title); if (!L.length) return null;
    const what = title || byId[id].name, sum = L.reduce((s, p) => s + p.w / p.h, 0), e = h('div', { class: 'ph' + (kind ? ' ' + kind : ''), role: 'group', 'aria-label': 'Фотографии: ' + what, style: '--sum:' + sum.toFixed(3) });
    L.forEach((p, i) => {
      const im = h('img', { src: url(p.k), width: p.w, height: p.h, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' });
      const b = h('button', { type: 'button', 'aria-label': 'Фото ' + (i + 1) + ' из ' + L.length + ': ' + (p.cap || what), style: '--r:' + (p.w / p.h).toFixed(3), onclick: ev => { ev.stopPropagation(); show(id, title, i); } }, im);
      im.addEventListener('error', () => b.classList.add('no'));   /* без сети и не в запасе: остаётся серая плашка */
      e.append(b);
    });
    return e;
  }

  /* ---------- просмотр ---------- */
  /* <dialog> сам закрывается по Esc и по кнопке «Назад» на Android и не пускает фокус на страницу под собой */
  const box = $('#viewer'); let cur = null;
  function show(id, title, at) {
    const L = list(id, title), place = AG.label(byId[id]), track = h('div', { class: 'track' }), num = h('span', { class: 'num' }), cap = h('div', { class: 'cap' });
    if (!L.length) return;
    const step = d => { const n = Math.max(0, Math.min(L.length - 1, cur.at + d)); if (n !== cur.at) track.scrollTo({ left: n * track.clientWidth, behavior: 'smooth' }); };
    const arrow = d => h('button', { class: 'ar', type: 'button', 'aria-label': d < 0 ? 'Предыдущее фото' : 'Следующее фото', onclick: () => step(d) }, d < 0 ? '‹' : '›');
    const back = arrow(-1), next = arrow(1);
    L.forEach((p, i) => {
      const im = h('img', { src: url(p.k), width: p.w, height: p.h, alt: p.cap || title || byId[id].name, loading: Math.abs(i - at) > 1 ? 'lazy' : 'eager', decoding: 'async', draggable: 'false' }), s = h('div', { class: 'slide', onclick: ev => { if (ev.target === s) box.close(); } }, im);
      im.addEventListener('error', () => { im.replaceWith(h('p', { text: 'Снимок не загрузился: нет сети. Он появится, когда связь вернётся.' })); });
      track.append(s);
    });
    const paint = () => {
      const p = L[cur.at]; num.textContent = L.length > 1 ? (cur.at + 1) + ' из ' + L.length : ''; back.hidden = !cur.at; next.hidden = cur.at === L.length - 1; cap.textContent = '';
      cap.append(h('b', { text: title || byId[id].name }), title ? h('span', { text: ' · ' + place }) : '', p.cap ? h('div', { text: p.cap }) : '',
        h('div', { class: 'by' }, 'Фото: ' + p.by + (p.year ? ', ' + p.year : '') + ' · ', p.lic[1] ? h('a', { href: p.lic[1], target: '_blank', rel: 'noopener', text: p.lic[0] }) : p.lic[0] === 'Public domain' ? 'общественное достояние' : p.lic[0], ' · ',
          h('a', { href: 'https://commons.wikimedia.org/wiki/File:' + encodeURIComponent(p.file.replace(/ /g, '_')), target: '_blank', rel: 'noopener', text: 'Wikimedia Commons ↗' })));
    };
    cur = { at, step };
    track.addEventListener('scroll', () => { const n = Math.round(track.scrollLeft / (track.clientWidth || 1)); if (cur && n !== cur.at && L[n]) { cur.at = n; paint(); } }, { passive: true });
    box.textContent = ''; box.append(track, h('div', { class: 'vtop' }, num, h('button', { class: 'x', type: 'button', 'aria-label': 'Закрыть', onclick: () => box.close() }, '×')), back, next, cap);
    paint(); box.showModal(); track.scrollTo({ left: at * track.clientWidth, behavior: 'instant' });
  }
  box.addEventListener('close', () => { cur = null; box.textContent = ''; });
  box.addEventListener('keydown', e => { if (cur && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); cur.step(e.key === 'ArrowLeft' ? -1 : 1); } });
  /* повернули телефон: снимок остаётся тем же */
  window.addEventListener('resize', () => { const t = cur && $('.track', box); if (t) t.scrollTo({ left: cur.at * t.clientWidth, behavior: 'instant' }); });

  /* ---------- запас без сети ---------- */
  /* Снимки весят больше всего остального, поэтому сами качаются только по Wi-Fi. Вид сети сообщает лишь Chrome на Android; где браузер молчит (iPhone, Firefox, компьютер),
     запас делает кнопка в «О приложении». Открытые снимки остаются в запасе в любом случае (sw.js). */
  const net = () => { const c = navigator.connection; return !c || !c.type && !c.saveData ? '' : !c.saveData && /^(wifi|ethernet)$/.test(c.type) ? 'wifi' : 'cell'; }, frugal = () => net() !== 'wifi';
  const all = () => (D ? Object.keys(D.p) : []), full = k => new URL(url(k), document.baseURI).href;
  let busy = null;
  async function status() {
    if (!D || !window.caches) return null;
    const have = new Set((await (await caches.open(CACHE)).keys()).map(r => r.url)), L = all();
    return { have: L.filter(k => have.has(full(k))).length, all: L.length, mb: D.mb };
  }
  /* докачать недостающее и убрать лишнее; tick(сколько есть, сколько всего) */
  function pack(tick) {
    if (!D || !window.caches) return Promise.resolve(false);
    if (busy) { if (tick) busy.tick = tick; return busy.run; }
    const job = busy = { tick }; job.run = (async () => {
      const c = await caches.open(CACHE), have = new Set((await c.keys()).map(r => r.url)), want = new Set(all().map(full)), need = [...want].filter(u => !have.has(u)); let n = want.size - need.length, bad = 0;
      for (const u of have) if (!want.has(u)) await c.delete(u);
      const work = async () => { while (need.length && bad < 5) { const u = need.shift(); try { const r = await fetch(u); if (!r.ok) throw new Error(r.status); await c.put(u, r); n++; if (job.tick) job.tick(n, want.size); } catch (e) { bad++; } } };
      await Promise.all([work(), work(), work(), work()]);
      return n === want.size;
    })().finally(() => { busy = null; });
    return job.run;
  }
  /* строка для «О приложении»: сколько снимков в запасе и кнопка, чтобы докачать остальное */
  function about() {
    if (!D) return null;
    const p = h('p', { class: 'small muted', text: 'Фотографии взяты с Wikimedia Commons под свободными лицензиями и уменьшены. Автор и лицензия подписаны под снимком, когда он открыт на весь экран.' }), line = h('p', { class: 'small muted' }), btn = h('button', { class: 'btn sm', type: 'button', hidden: true }), e = h('div', { class: 'phs' }, p, line, btn);
    const rest = { wifi: ' Остальные скачиваются сами.', cell: ' По Wi-Fi остальные скачаются сами.', '': ' Сами остальные не скачаются: браузер не говорит, Wi-Fi это или мобильная сеть.' };
    const paint = (n, k) => { line.textContent = n >= k ? 'Все ' + k + ' фото сохранены и открываются без сети.' : 'Сохранено фото для работы без сети: ' + n + ' из ' + k + '.' + rest[net()]; btn.hidden = n >= k; };
    btn.addEventListener('click', () => { btn.disabled = true; btn.textContent = 'Скачиваю…'; pack(paint).then(ok => { btn.disabled = false; btn.textContent = ok ? '' : 'Не всё скачалось. Повторить'; }); });
    status().then(s => { if (!s) return; paint(s.have, s.all); btn.textContent = 'Скачать остальные, ≈ ' + Math.max(1, Math.round(s.mb * (s.all - s.have) / s.all)) + ' МБ'; if (busy) busy.tick = paint; }).catch(() => {});
    return e;
  }

  AG.pics = { row, list, show, pack, status, about, frugal, get open() { return !!cur; } };
})();
