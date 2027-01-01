/* Компас: куда смотрит читатель и куда нацелена камера телефона. Датчики слушаем, только пока направление кому-то нужно: карте с включённой геопозицией или вкладке «Камера».
   Азимуты — градусы по часовой от севера; null — направления нет: нет датчика, доступ к нему закрыт или данные ещё не пришли. */
(function () {
  'use strict';
  const AG = window.AG, RAD = Math.PI / 180, DOE = window.DeviceOrientationEvent, users = new Set(), subs = [];
  /* iPhone пускает к датчикам только с согласия читателя, остальные — сразу. Внутри Claude датчиков нет */
  const gated = !!DOE && typeof DOE.requestPermission === 'function', KIND = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
  let open = !!DOE && !gated && !AG.IN_CLAUDE, refused = false, waiting = false, on = false, goal = null, aim = null, lens = null, acc = null, at = 0, told = null, raf = 0;   /* goal — что сказал датчик, aim — что показываем: единичные векторы */

  const az = (x, y) => (Math.atan2(x, y) / RAD + 360) % 360, off = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  const turned = () => (screen.orientation && typeof screen.orientation.angle === 'number' ? screen.orientation.angle : window.orientation || 0);   /* на сколько градусов повёрнут экран */

  /* Куда смотрит читатель. Телефон стоит — туда же, куда задняя камера; лежит на ладони — туда, куда показывает верх экрана; между ними плавно переходим от одного к другому.
     Оси телефона в осях восток–север–вверх — из спецификации DeviceOrientation: x — вправо, y — к верхнему краю, z — из экрана на читателя. */
  function gaze(e) {
    const a = e.alpha * RAD, b = e.beta * RAD, g = e.gamma * RAD, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
    const x = [ca * cg - sa * sb * sg, sa * cg + ca * sb * sg], y = [-sa * cb, ca * cb], z = [ca * sg + sa * sb * cg, sa * sg - ca * sb * cg], up = cb * cg;
    if (Math.abs(z[0]) + Math.abs(z[1]) > 0.15) lens = az(-z[0], -z[1]);   /* камера смотрит в землю или в небо — остаётся прежнее направление */
    const t = turned() * RAD, top = [0, 1].map(i => Math.cos(t) * y[i] + Math.sin(t) * x[i]), lt = Math.hypot(...top) || 1, lz = Math.hypot(...z) || 1, flat = Math.max(0, Math.min(1, (up - 0.5) / 0.35));
    return [0, 1].map(i => flat * top[i] / lt - (1 - flat) * z[i] / lz);
  }
  function onOri(e) {
    let v = null;
    if (typeof e.webkitCompassHeading === 'number' && !isNaN(e.webkitCompassHeading)) { const d = (e.webkitCompassHeading + turned()) * RAD; v = [Math.sin(d), Math.cos(d)]; lens = e.webkitCompassHeading; acc = e.webkitCompassAccuracy > 0 ? e.webkitCompassAccuracy : null; }
    else if (e.absolute && e.alpha != null && e.beta != null && e.gamma != null) v = gaze(e);
    const l = v && Math.hypot(v[0], v[1]); if (!l || l < 0.2) return;
    goal = [v[0] / l, v[1] / l]; if (!raf) { at = performance.now(); raf = requestAnimationFrame(ease); }
  }
  /* датчик дрожит и присылает данные рывками: догоняем его плавно, за десятую долю секунды */
  function ease(now) {
    const k = 1 - Math.exp(-Math.max(0, Math.min(200, now - at)) / 110); raf = 0; at = now;
    aim = goal && (aim ? [0, 1].map(i => aim[i] + (goal[i] - aim[i]) * k) : goal);
    const h = heading(); if (h === null || told === null || off(h, told) >= 1) { told = h; subs.forEach(f => f()); }
    if (goal && off(h, az(goal[0], goal[1])) > 0.5) raf = requestAnimationFrame(ease);
  }
  const heading = () => (aim ? az(aim[0], aim[1]) : null);

  function sync() {
    const want = open && users.size > 0; if (want === on) return; on = want;
    if (on) window.addEventListener(KIND, onOri); else { window.removeEventListener(KIND, onOri); goal = aim = lens = acc = null; if (!raf) raf = requestAnimationFrame(ease); }
  }
  /* Спросить согласие можно только в ответ на касание. Зовём и без него — браузер мог его запомнить; откажет — повторим при первом касании. Ответ «нет» — больше не спрашиваем */
  function ask() {
    if (open || refused || !gated || AG.IN_CLAUDE) return;
    DOE.requestPermission().then(s => { if (s === 'granted') { open = true; sync(); } else refused = true; }, () => {
      if (!waiting) { waiting = true; document.addEventListener('click', () => { waiting = false; if (users.size) ask(); }, { once: true, capture: true }); }
    });
  }

  AG.compass = {
    use(who, want) { if (want === users.has(who)) return; if (want) { users.add(who); ask(); } else users.delete(who); sync(); },
    ask, heading, lens: () => lens,
    spread: () => Math.max(16, Math.min(45, acc || 27)),   /* половина ширины луча, градусы: на Android погрешность неизвестна */
    on: f => subs.push(f)
  };
})();
