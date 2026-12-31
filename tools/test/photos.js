// Фотографии: ряды в карточках, просмотр на весь экран, карточка детали на карте, подписи с авторами, работа без сети.
// node photos.js [данные | карточка | все | просмотр | карта | сеть]   без слова — всё по очереди
const { BASE, open, sleep } = require('./common');
const want = process.argv[2]; let bad = 0;
const ok = (c, s) => { console.log((c ? '  да   ' : '  НЕТ  ') + s); if (!c) bad++; };
const start = async (hash, args, pre) => { const x = await open(args); if (pre) await x.p.evaluateOnNewDocument(pre); await x.p.goto(BASE + '/index.html' + hash, { waitUntil: 'load' }); await sleep(1500); return x; };
// место, где есть и своя лента, и ряды у пунктов
const PICK = `(() => { const P = ANGKOR_PHOTOS.t, id = ['bayon', 'ta-som'].concat(Object.keys(P)).find(i => P[i] && P[i][''] && P[i][''].length > 2 && AG.byId[i].pts.some(p => (P[i][p.t] || []).length > 1 && p.s && !p.o)); return { id, n: AG.byId[id].pts.findIndex(p => (P[id][p.t] || []).length > 1 && p.s && !p.o) }; })()`;
const tests = {
  async данные() {
    const { b, p } = await start('#temples');
    const r = await p.evaluate(async () => {
      const D = ANGKOR_PHOTOS, K = Object.keys(D.p), used = new Set(Object.values(D.t).flatMap(t => Object.values(t).flat())), lost = [];
      const names = Object.entries(D.t).flatMap(([id, t]) => Object.keys(t).filter(n => n && !(AG.byId[id] && AG.byId[id].pts.some(q => q.t === n))).map(n => id + ' — ' + n));
      const queue = K.slice(); await Promise.all(Array.from({ length: 12 }, async () => { while (queue.length) { const k = queue.pop(), q = await fetch(D.dir + k + '.avif', { method: 'HEAD' }); if (!q.ok) lost.push(k); } }));
      return { n: K.length, lost, names, idle: K.filter(k => !used.has(k)).length, holes: [...used].filter(k => !D.p[k]).length, nobody: K.filter(k => !D.by[D.p[k][2]] || !(D.lic[D.p[k][3]] || [])[0]).length, unfree: D.lic.filter(l => !/^(CC0|CC[ -]BY|CC[ -]SA|Public domain|No restrictions)/i.test(l[0]) || /NC|ND/.test(l[0])).map(l => l[0]) };
    });
    ok(r.n > 0 && !r.lost.length, 'все ' + r.n + ' файлов на месте' + (r.lost.length ? ', нет: ' + r.lost.slice(0, 5) : ''));
    ok(!r.names.length, 'каждый ряд привязан к существующему пункту' + (r.names.length ? ': ' + r.names.slice(0, 5) : '')); ok(!r.idle && !r.holes, 'нет лишних и недостающих записей');
    ok(!r.nobody, 'у каждого снимка есть автор и лицензия'); ok(!r.unfree.length, 'лицензии свободные' + (r.unfree.length ? ', кроме ' + r.unfree : '')); await b.close();
  },
  async карточка() {
    const { b, p } = await start('#temples'), at = await p.evaluate(PICK); console.log('  место', at.id, 'пункт', at.n + 1);
    const r = await p.evaluate(async at => {
      AG.openTemple(at.id, at.n); await new Promise(q => setTimeout(q, 1500)); const big = document.querySelector('#sheet .ph.big'), txt = document.querySelector('#sheet .txt'), pt = document.querySelectorAll('#sheet .pt')[at.n], ph = pt.querySelector('.ph'), box = [...ph.children].map(e => e.getBoundingClientRect());
      const shut = document.querySelector('#sheet .pt.shut .ph');
      return { after: big && txt.nextElementSibling === big, big: big.children.length, last: pt.lastElementChild === ph, n: box.length, h: box.map(q => Math.round(q.height)), in: box[box.length - 1].right <= innerWidth, loaded: [...ph.querySelectorAll('img')].every(i => i.complete && i.naturalWidth > 0), shut: !shut || !shut.getClientRects().length, alt: [...ph.children].every(q => q.getAttribute('aria-label')) };
    }, at);
    ok(r.after && r.big > 2, 'лента места стоит сразу после рассказа, снимков ' + r.big); ok(r.last && r.n > 1, 'ряд пункта стоит после описания, снимков ' + r.n); ok(r.loaded, 'снимки пункта загрузились');
    ok(Math.max(...r.h) - Math.min(...r.h) < 2 && r.in, 'в ряду одна высота (' + r.h[0] + ' px) и за край он не выходит'); ok(r.shut, 'у свёрнутого пункта снимков не видно'); ok(r.alt, 'у каждого снимка есть подпись для чтения с экрана'); await b.close();
  },
  async все() {                             // все карточки подряд, пункты раскрыты: загрузилось ли, верны ли пропорции, не шире ли экрана
    const { b, p } = await start('#temples'), odd = []; let n = 0;
    for (const id of await p.evaluate(() => Object.keys(ANGKOR_PHOTOS.t))) {
      const r = await p.evaluate(async id => {
        AG.openTemple(id); await new Promise(q => setTimeout(q, 200)); const s = document.querySelector('#sheet'), out = []; s.querySelectorAll('.pt.shut').forEach(e => e.classList.remove('shut'));
        const im = [...s.querySelectorAll('.ph img')]; im.forEach(i => { i.loading = 'eager'; }); await Promise.all(im.map(i => i.complete && i.naturalWidth ? 0 : new Promise(q => { i.onload = i.onerror = q; setTimeout(q, 15000); })));
        im.forEach(i => { if (!i.naturalWidth) out.push('не загрузился ' + i.src); else if (Math.abs(i.naturalWidth / i.naturalHeight * i.clientHeight / i.clientWidth - 1) > .03) out.push('искажён или срезан ' + i.src); });
        s.querySelectorAll('.ph:not(.big)').forEach(e => { const k = [...e.children].map(q => q.getBoundingClientRect()); if (Math.max(...k.map(q => q.right)) > innerWidth) out.push('ряд за краем'); if (Math.min(...k.map(q => q.width)) < 40) out.push('слишком узкий снимок'); });
        if (s.scrollWidth > s.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth) out.push('карточка шире экрана'); return { n: im.length, out };
      }, id); n += r.n; r.out.forEach(q => odd.push(id + ': ' + q));
    }
    ok(n > 0 && !odd.length, 'снимков во всех карточках ' + n + ', все загрузились и не искажены, ничего не вылезает за край' + (odd.length ? ': ' + odd.slice(0, 6).join('; ') : '')); await b.close();
  },
  async просмотр() {
    const { b, p } = await start('#temples'), at = await p.evaluate(PICK); await p.evaluate(at => AG.openTemple(at.id, at.n), at); await sleep(1200);
    const see = () => p.evaluate(() => { const v = document.querySelector('#viewer'), t = v.querySelector('.track'); if (!v.open) return { open: false }; const i = Math.round(t.scrollLeft / t.clientWidth), im = t.children[i].querySelector('img'), a = [...v.querySelectorAll('.by a')].map(q => q.href); return { open: true, i, num: v.querySelector('.num').textContent, by: v.querySelector('.by').textContent, a, w: im && im.naturalWidth, fits: im && im.getBoundingClientRect().right <= innerWidth + 1 && im.getBoundingClientRect().bottom <= innerHeight }; });
    const thumb = await p.evaluateHandle(at => document.querySelectorAll('#sheet .pt')[at.n].querySelector('.ph button'), at); await thumb.tap(); await sleep(900); let v = await see();
    ok(v.open && v.i === 0 && v.w > 0 && v.fits, 'касание открывает снимок целиком: ' + v.num); ok(/^Фото: .+ · /.test(v.by) && v.a.some(u => /commons\.wikimedia\.org\/wiki\/File:/.test(u)), 'подписан: ' + v.by);
    const c = await p.createCDPSession(), touch = (type, x) => c.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: 380 }] }); await touch('touchStart', 330); for (let x = 330; x >= 90; x -= 20) { await touch('touchMove', x); await sleep(16); } await touch('touchEnd'); await sleep(900); v = await see(); ok(v.i === 1 && /^2 из/.test(v.num), 'смахивание листает: ' + v.num);
    await p.keyboard.press('ArrowLeft'); await sleep(900); v = await see(); ok(v.i === 0, 'стрелка на клавиатуре возвращает'); await p.keyboard.press('Escape'); await sleep(300); v = await see(); ok(!v.open && await p.evaluate(() => !!AG.state.open), 'Esc закрывает снимок, карточка остаётся открытой');
    await thumb.tap(); await sleep(500); await (await p.$('#viewer .x')).tap(); await sleep(300); ok(!(await see()).open, 'крестик закрывает'); await b.close();
  },
  async карта() {
    const { b, p } = await start('#map'), at = await p.evaluate(PICK); await p.evaluate(at => AG.map.showPt(at.id, at.n), at); await sleep(1500);
    const r = await p.evaluate(() => { const c = document.querySelector('#mapcard'), ph = c.querySelector('.ph.mini'), q = ph && ph.getBoundingClientRect(), bt = [...c.querySelectorAll('.btn')].pop().getBoundingClientRect(); return { n: ph ? ph.children.length : 0, h: q && Math.round(q.height), apart: q && q.right <= bt.left + 1, card: Math.round(c.getBoundingClientRect().height) }; });
    ok(r.n > 1 && r.apart, 'в карточке детали снимков ' + r.n + ', высота ' + r.h + ' px, с кнопкой не пересекаются, вся карточка ' + r.card + ' px');
    await (await p.$('#mapcard .ph button')).tap(); await sleep(700); ok(await p.evaluate(() => document.querySelector('#viewer').open && !AG.state.open), 'касание открывает снимок, а не описание'); await b.close();
  },
  async сеть() {
    const { b, p } = await start('#temples'), at = await p.evaluate(PICK); await p.evaluate(async () => { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; }); await sleep(1200);
    const t0 = Date.now(), done = await p.evaluate(() => AG.pics.pack()), s = await p.evaluate(() => AG.pics.status()); ok(done && s.have === s.all, 'в запасе ' + s.have + ' из ' + s.all + ', ' + s.mb + ' МБ, ' + Math.round((Date.now() - t0) / 1000) + ' с');
    await p.setOfflineMode(true); await p.reload({ waitUntil: 'load' }).catch(() => {}); await sleep(1500); await p.evaluate(at => AG.openTemple(at.id, at.n), at); await sleep(1500);
    ok(await p.evaluate(at => [...document.querySelectorAll('#sheet .pt')[at.n].querySelectorAll('.ph img')].every(i => i.naturalWidth > 0), at), 'без сети снимки открываются'); await p.setOfflineMode(false);
    await p.evaluate(async () => { const c = await caches.open('angkor-photos-v1'); await c.put('photos/lishnij.avif', new Response('x')); await AG.pics.pack(); }); ok(await p.evaluate(async () => !(await (await caches.open('angkor-photos-v1')).match('photos/lishnij.avif'))), 'лишнее из запаса убирается');
    const nets = await p.evaluate(() => [{ type: 'wifi' }, { type: 'wifi', saveData: true }, { type: 'cellular' }, { effectiveType: '4g' }, undefined].map(c => { Object.defineProperty(navigator, 'connection', { value: c, configurable: true }); return !AG.pics.frugal(); }));
    ok(nets.join() === 'true,false,false,false,false', 'сами фото качаются только по Wi-Fi: Wi-Fi, Wi-Fi с экономией, мобильная, неизвестно, нет данных — ' + nets.map(x => x ? 'да' : 'нет')); await b.close();
    const claude = await start('#bayon', [], 'window.claude={hot:null,use:async()=>null}'); ok(await claude.p.evaluate(() => AG.IN_CLAUDE && !document.querySelector('.ph') && !performance.getEntriesByType('resource').some(r => /\/photos\//.test(r.name))), 'внутри Claude снимков нет и они не запрашиваются'); await claude.b.close();
  }
};
(async () => { for (const k of want ? [want] : Object.keys(tests)) { console.log(k); await tests[k](); } console.log(bad ? 'НЕ ПРОШЛО: ' + bad : 'всё в порядке'); process.exit(bad ? 1 : 0); })();
