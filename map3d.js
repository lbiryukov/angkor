/* 3D-слой карты на WebGL2, без библиотек. Земля, вода, лес, дороги и стены — из mapdata.js, модели храмов — из models.js.
   Вид: cx, cy — что в центре экрана (метры карты), z — пикселей в метре, rot — куда смотрим (градусы от севера по часовой), tilt — наклон.
   Подписи, номера и жесты живут поверх этого холста в mapview.js. Рисуем только по требованию: draw() говорит, нужен ли следующий кадр. */
(function () {
  'use strict';
  const AG = window.AG, M = AG.models.M, HILLS = AG.models.HILLS, RAD = Math.PI / 180, FOV = 30;
  const cl = (v, a, b) => (v < a ? a : v > b ? b : v), lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => { const t = cl((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const hash = (i, j, k) => { let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1440662683) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return (h ^ h >>> 16) >>> 0; };
  const hex = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16) / 255);

  /* ---------- камера ---------- */
  function camera(v, W, H) {
    const a = v.rot * RAD, t = v.tilt * RAD, sa = Math.sin(a), ca = Math.cos(a), st = Math.sin(t), ct = Math.cos(t), F = H / 2 / Math.tan(FOV / 2 * RAD), d = F / v.z;
    const r = [ca, -sa, 0], u = [sa * ct, ca * ct, st], b = [-sa * st, -ca * st, ct], near = d * 0.12, far = d * 9, A = (far + near) / (far - near), B = 2 * far * near / (far - near), sx = 2 * F / W, sy = 2 * F / H;
    const m = new Float32Array([sx * r[0], sy * u[0], -A * b[0], -b[0], sx * r[1], sy * u[1], -A * b[1], -b[1], 0, sy * u[2], -A * b[2], -b[2], 0, 0, A * d - B, d]);
    return { x: v.cx, y: v.cy, z: v.z, W, H, F, d, r, u, b, f: [sa, ca], m, tilt: v.tilt, rot: v.rot };
  }
  /* точка мира → [экран x, экран y, пикселей в метре в этом месте]; за спиной камеры — null */
  function project(c, x, y, z) {
    const dx = x - c.x, dy = y - c.y, w = c.d - dx * c.b[0] - dy * c.b[1] - z * c.b[2]; if (w < c.d * 0.05) return null;
    const s = c.F / w; return [c.W / 2 + s * (dx * c.r[0] + dy * c.r[1]), c.H / 2 - s * (dx * c.u[0] + dy * c.u[1] + z * c.u[2]), s];
  }
  /* точка экрана → точка земли; lim — не дальше стольких расстояний до цели, z — высота, на которой ищем */
  function unproject(c, px, py, lim, z) {
    const p = (px - c.W / 2) / c.F, q = (c.H / 2 - py) / c.F, den = c.b[2] - c.u[2] * q, w = Math.min(den > 1e-4 ? (c.d * c.b[2] - (z || 0)) / den : 1e12, (lim || 4) * c.d);
    return [c.x + c.b[0] * c.d + (c.r[0] * p + c.u[0] * q - c.b[0]) * w, c.y + c.b[1] * c.d + (c.r[1] * p + c.u[1] * q - c.b[1]) * w];
  }

  /* ---------- холмы ---------- */
  function hillAt(h, x, y) {
    const dx = (x - h.c[0]) / h.r[0], dy = (y - h.c[1]) / h.r[1], e = Math.hypot(dx, dy); if (e >= 1.13) return 0;
    const a = Math.atan2(dy, dx), t = e / (1 + 0.07 * Math.sin(3 * a + h.h) + 0.05 * Math.sin(5 * a + 2 * h.h)); return t >= 1 ? 0 : h.h * (1 - smooth(h.top, 1, t));
  }
  const hillOf = (x, y) => HILLS.findIndex(h => hillAt(h, x, y) > 0);

  /* ---------- шейдеры ---------- */
  const HEAD = '#version 300 es\nprecision highp float;precision highp int;precision highp sampler2DShadow;\n';
  const LIT = `uniform sampler2DShadow u_sh;uniform float u_px;
float lit(vec3 p){if(p.x<=0.||p.y<=0.||p.x>=1.||p.y>=1.||p.z>=1.)return 1.;
return .25*(texture(u_sh,p+vec3(-.9,-.35,0)*vec3(u_px,u_px,0))+texture(u_sh,p+vec3(.35,-.9,0)*vec3(u_px,u_px,0))+texture(u_sh,p+vec3(.9,.35,0)*vec3(u_px,u_px,0))+texture(u_sh,p+vec3(-.35,.9,0)*vec3(u_px,u_px,0)));}
`;
  const VS_MESH = `layout(location=0) in vec3 a_p;layout(location=1) in vec3 a_n;layout(location=2) in vec3 a_c;
uniform mat4 u_m;
#ifdef INST
layout(location=3) in vec4 i_p;layout(location=4) in vec2 i_s;uniform vec2 u_t;
#else
uniform vec4 u_o,u_k;
#endif
#ifndef DEPTH
uniform mat4 u_s;uniform float u_nb,u_h;uniform vec3 u_l1,u_l2,u_l3;uniform float u_leaf;out vec3 v_c,v_n,v_s;out vec2 v_w;
#endif
void main(){
#ifdef INST
float a=i_p.z*6.2832,c=cos(a),s=sin(a),w=i_s.x*(.84+.34*fract(i_p.z*7.31)),q=i_s.x*(.8+.42*fract(i_p.z*13.7));
vec3 p=vec3((a_p.x*c-a_p.y*s)*w+i_p.x-u_t.x,(a_p.x*s+a_p.y*c)*w+i_p.y-u_t.y,a_p.z*q+i_s.y);
vec3 n=vec3((a_n.x*c-a_n.y*s)*q,(a_n.x*s+a_n.y*c)*q,a_n.z*w);
#else
vec3 p=vec3((a_p.x*u_k.x-a_p.y*u_k.y)*u_k.z,(a_p.x*u_k.y+a_p.y*u_k.x)*u_k.z,a_p.z*u_k.w)+u_o.xyz;
vec3 n=vec3((a_n.x*u_k.x-a_n.y*u_k.y)*u_k.w,(a_n.x*u_k.y+a_n.y*u_k.x)*u_k.w,a_n.z*u_k.z);
#endif
gl_Position=u_m*vec4(p,1);
#ifndef DEPTH
n=normalize(n+vec3(0,0,1e-6));v_n=n;v_s=(u_s*vec4(p+n*u_nb,1)).xyz*.5+.5;v_w=vec2(gl_Position.w,a_p.z*u_h);
#ifdef INST
v_c=u_leaf>.5?(a_c.g>.5*a_c.r?mix(u_l1,u_l2,fract(i_p.z*5.17)):u_l3)*a_c.r*1.275:a_c;
#else
v_c=a_c;
#endif
#endif
}`;
  const FS_MESH = LIT + `in vec3 v_c,v_n,v_s;in vec2 v_w;uniform vec3 u_L,u_sun,u_sky,u_low,u_fog,u_mul,u_glow;uniform vec4 u_fx;out vec4 o;
void main(){vec3 n=normalize(v_n);float d=dot(n,u_L);if(d>0.)d*=lit(v_s);else d=0.;
vec3 c=v_c*u_mul;c=c*(mix(u_low,u_sky,n.z*.5+.5)+u_sun*d)+c*u_glow*pow(clamp(1.-v_w.y,0.,1.),1.6)*(1.-.72*max(n.z,0.));
c=mix(c,u_fog,max(u_fx.z,smoothstep(u_fx.x,u_fx.y,v_w.x)));o=vec4(c,1);}`;
  const FS_NONE = 'out vec4 o;void main(){o=vec4(1);}';
  const VS_FAN = 'layout(location=0) in vec2 a_p;uniform mat4 u_m;uniform vec2 u_t;void main(){gl_Position=u_m*vec4(a_p-u_t,0,1);}';
  const VS_LINE = `layout(location=0) in vec2 a_p;layout(location=1) in vec2 a_n;layout(location=2) in vec2 a_d;uniform mat4 u_m;uniform vec2 u_t,u_w;out vec2 v_d;
void main(){gl_Position=u_m*vec4(a_p-u_t+a_n*u_w.x,a_d.y*u_w.y,1);v_d=vec2(a_d.x,gl_Position.w);}`;
  const FS_LINE = `in vec2 v_d;uniform vec4 u_c,u_fx;uniform vec3 u_fog;uniform vec2 u_dash;out vec4 o;
void main(){if(u_dash.x>0.&&fract(v_d.x/u_dash.x)>u_dash.y)discard;o=vec4(mix(u_c.rgb,u_fog,smoothstep(u_fx.x,u_fx.y,v_d.y)),u_c.a);}`;
  /* земля: 0 — поля, 1 — лес, 2 — вода, 3 — тени, 4 — поляна под моделью, 5 — кольцо выбора */
  const VS_GND = `layout(location=0) in vec2 a_p;uniform mat4 u_m;uniform vec4 u_o;out vec2 v_x,v_q;out float v_w;
void main(){v_q=a_p;v_x=a_p*u_o.z+u_o.xy;gl_Position=u_m*vec4(v_x,u_o.w,1);v_w=gl_Position.w;}`;
  const FS_GND = LIT + `in vec2 v_x,v_q;in float v_w;uniform vec2 u_t;uniform float u_mode,u_F;uniform vec3 u_a,u_b,u_c,u_fog;uniform vec4 u_fx;uniform mat4 u_s;out vec4 o;
float rnd(ivec2 c){uint h=uint(c.x)*374761393u+uint(c.y)*668265263u;h=(h^(h>>13u))*1274126177u;return float((h>>16u)&65535u)/65535.;}
vec2 plot(vec2 w,float s,float px){vec2 q=vec2(w.x+.06*w.y,w.y-.06*w.x)/s;q.x+=rnd(ivec2(9,int(floor(q.y))))*3.;ivec2 c=ivec2(floor(q));vec2 f=fract(q);float h=rnd(c),n=1.+floor(h*3.99);
bool up=rnd(c+ivec2(41,7))>.42;float a=up?f.x:f.y,b=up?f.y:f.x,k=floor(a*n),r=fract(a*n);vec2 e=vec2(min(r,1.-r)/n,min(b,1.-b))*s*px;return vec2(rnd(ivec2(c.x*5+int(k),c.y)),1.-smoothstep(.3,1.3,min(e.x,e.y)));}
void main(){float px=u_F/v_w;vec3 c=u_a;float al=1.;
if(u_mode<1.5){float cell=u_mode<.5?64.:30.,mn=u_mode<.5?130.:44.,l=max(0.,log2(cell/(px*mn))),k=floor(l),t=smoothstep(.6,1.,l-k),s=mn*exp2(k);vec2 w=v_x+u_t,A=plot(w,s,px),B=plot(w,s*2.,px),Q=mix(A,B,t);
c=mix(u_a,u_b,Q.x);if(u_mode<.5)c=mix(c,u_c,Q.y*.5);}
else if(u_mode<2.5)c=u_a;
else if(u_mode<3.5){vec3 p=(u_s*vec4(v_x,0,1)).xyz*.5+.5;al=(1.-lit(p))*u_b.x*(1.-smoothstep(u_fx.x,u_fx.y,v_w));o=vec4(u_a,al);return;}
else if(u_mode<4.5){float r=length(v_q);al=(1.-smoothstep(.62,1.,r))*u_b.x;}
else{float r=length(v_q),f=fwidth(r)*u_b.x,e=(1.-r)/f;al=smoothstep(0.,1.,e)*(1.-smoothstep(6.,7.,e));c=mix(u_c,u_a,smoothstep(1.2,2.2,e)*(1.-smoothstep(5.,6.,e)));}
o=vec4(mix(c,u_fog,smoothstep(u_fx.x,u_fx.y,v_w)),al);}`;

  /* ---------- палитры ---------- */
  const P = s => { const o = {}; for (const k in s) o[k] = typeof s[k] === 'string' ? hex(s[k]) : s[k]; return o; };
  const LIGHT = P({ land: '#EFEDDD', land2: '#E4E8CD', plot: '#D3D3B8', wood: '#CBDDB5', wood2: '#BDD2A6', glade: '#E9EBCF', water: '#95CCD8', rim: '#B9E3E6', shore: '#5FA5B4', dry: '#E3DDB9', dryE: '#BDB184',
    ra: '#FFFFFF', raC: '#C2B897', rb: '#FFFCF2', rc: '#F8F3E3', foot: '#B7AA85', wall: '#9A9078', line: '#FFFFFF', leaf: '#86B06C', leaf2: '#A6C883', bark: '#A08C6B', shadow: '#2E4236', shA: 0.34, fog: '#ECEFE7',
    sun: [0.62, 0.56, 0.46], sky: [0.66, 0.67, 0.69], low: [0.55, 0.53, 0.54], glow: [0, 0, 0], mul: [1, 1, 1] });
  const DARK = P({ land: '#17201B', land2: '#1C2720', plot: '#26322A', wood: '#142119', wood2: '#192A1F', glade: '#253226', water: '#103B47', rim: '#1C5865', shore: '#3A8492', dry: '#26301F', dryE: '#4A5338',
    ra: '#59644F', raC: '#0E1411', rb: '#465041', rc: '#333D32', foot: '#6C7760', wall: '#938C78', line: '#0F1512', leaf: '#2C5236', leaf2: '#3B6644', bark: '#4B4436', shadow: '#000000', shA: 0.42, fog: '#0F1512',
    sun: [0.38, 0.42, 0.5], sky: [0.34, 0.38, 0.46], low: [0.2, 0.22, 0.28], glow: [0.95, 0.6, 0.28], mul: [1, 0.98, 0.94] });

  /* ---------- сцена ---------- */
  const SUN = (() => { const a = 240 * RAD, e = 44 * RAD; return [Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e)]; })();
  const SX = (() => { const l = Math.hypot(SUN[0], SUN[1]); return [-SUN[1] / l, SUN[0] / l, 0]; })();
  const SY = [SUN[1] * SX[2] - SUN[2] * SX[1], SUN[2] * SX[0] - SUN[0] * SX[2], SUN[0] * SX[1] - SUN[1] * SX[0]];
  const MIN = { 1: 60, 2: 42, 3: 31, 4: 23 };                /* поперечник модели на экране, пикс., не меньше */
  const FROM = { 1: 0, 2: 0.017, 3: 0.045, 4: 0.1 };          /* с какого масштаба (пикс. на метр) показываем места этой важности */
  const NOSE = [[[12.4, 0], [-8.1, 9.2], [-4.6, 0], [-8.1, -9.2]], [[8.4, 0], [-5.6, 6.4], [-2.9, 0], [-5.6, -6.4]]];   /* стрелка маршрута носом по x, пикс.: светлая кайма и тело цвета линии */
  const CELL = 32;                                           /* клетка сетки леса и просек, м */

  function create(cv, LY, BOUNDS) {
    const gl = cv.getContext('webgl2', { alpha: true, antialias: true, stencil: true, depth: true, powerPreference: 'high-performance' });
    if (!gl) return null;
    let G = null, lost = false, last = 0, frames = 0, SH = 2048;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

    /* места на карте */
    const items = Object.keys(M).filter(id => !M[id].card && AG.byId[id]).map(id => {
      const m = M[id], hi = hillOf(m.at[0], m.at[1]); return { id, m, t: AG.byId[id], x: m.at[0], y: m.at[1], tier: AG.byId[id].tier || 3, size: Math.max(m.size, m.h * 1.7), k: 1, g: 0, on: false, px: 0, z: 0, hill: hi, gz: hi < 0 ? 0 : hillAt(HILLS[hi], m.at[0], m.at[1]), core: null, site: null };
    });
    const byId = {}; items.forEach(i => { byId[i.id] = i; });
    const hs = HILLS.map(() => 1), reff = HILLS.map(h => (h.top + 0.17 * (1 - h.top)) * Math.min(h.r[0], h.r[1]));

    /* ---------- буферы ---------- */
    function program(vs, fs, def) {
      const p = gl.createProgram(), d = (def || []).map(x => '#define ' + x + '\n').join('');
      [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(s => { const o = gl.createShader(s[0]); gl.shaderSource(o, HEAD + d + s[1]); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(o)); gl.attachShader(p, o); });
      gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
      const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0; for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
      gl.useProgram(p); if (u.u_sh) gl.uniform1i(u.u_sh, 0); return { p, u };
    }
    function use(p, o) { gl.useProgram(p.p); set(p, o); }
    function set(p, o) { for (const k in o) { const l = p.u[k], x = o[k]; if (!l || x == null) continue; if (typeof x === 'number') gl.uniform1f(l, x); else if (x.length === 16) gl.uniformMatrix4fv(l, false, x); else gl['uniform' + x.length + 'fv'](l, x); } }
    function vao(data, attrs, idx, stride) {
      const v = gl.createVertexArray(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      attrs.forEach(a => { gl.enableVertexAttribArray(a[0]); gl.vertexAttribPointer(a[0], a[1], a[2], a[3], stride, a[4]); });
      if (idx) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW); }
      gl.bindVertexArray(null); return { v, n: idx ? idx.length : 0, t: idx instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT };
    }
    const index = a => { let m = 0; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m < 65536 ? new Uint16Array(a) : new Uint32Array(a); };
    /* сетка из набора деталей: координата, нормаль, цвет — 20 байт на вершину */
    function mesh(d) {
      const n = d.p.length / 3, b = new ArrayBuffer(n * 20), f = new Float32Array(b), s = new Int8Array(b), u = new Uint8Array(b);
      for (let k = 0; k < n; k++) for (let j = 0; j < 3; j++) { f[k * 5 + j] = d.p[k * 3 + j]; s[k * 20 + 12 + j] = d.n[k * 3 + j]; u[k * 20 + 16 + j] = d.c[k * 3 + j]; }
      return vao(b, [[0, 3, gl.FLOAT, false, 0], [1, 3, gl.BYTE, true, 12], [2, 3, gl.UNSIGNED_BYTE, true, 16]], index(d.i), 20);
    }
    const draw1 = b => { gl.bindVertexArray(b.v); gl.drawElements(gl.TRIANGLES, b.n, b.t, b.o || 0); };

    /* многоугольники с дырками рисуем через трафарет, поэтому хватает веера из первой точки */
    function fans(list) {
      const V = [], I = [];
      list.forEach(f => f.rings.forEach(r => { const p = r.p, n = p.length / 2, b = V.length / 2; for (let i = 0; i < n * 2; i++) V.push(p[i]); for (let i = 1; i < n - 1; i++) I.push(b, b + i, b + i + 1); }));
      return vao(new Float32Array(V), [[0, 2, gl.FLOAT, false, 0]], index(I), 8);
    }
    /* лента вдоль ломаной: толщина задаётся при рисовании; high — высота над землёй */
    function ribbon(list, close, high) {
      const V = [], I = [];
      list.forEach(p => {
        const q = []; for (let i = 0; i < p.length; i += 2) { const l = q[q.length - 1]; if (!l || Math.hypot(p[i] - l[0], p[i + 1] - l[1]) > 0.6) q.push([p[i], p[i + 1]]); }
        if (close && q.length > 2 && Math.hypot(q[0][0] - q[q.length - 1][0], q[0][1] - q[q.length - 1][1]) > 0.6) q.push(q[0]);
        const n = q.length; if (n < 2) return; const ring = close || Math.hypot(q[0][0] - q[n - 1][0], q[0][1] - q[n - 1][1]) < 1; let s = 0, cnt = 0;
        const pair = (c, ax, ay, bx, by) => { const h = high ? high(c[0], c[1]) : 0, k = V.length / 6; V.push(c[0], c[1], ax, ay, s, h, c[0], c[1], bx, by, s, h); if (cnt++) I.push(k - 2, k - 1, k, k - 1, k + 1, k); };
        const dir = i => { const a = q[(i + n - 1) % (n - 1)], b = q[(i + n - 1) % (n - 1) + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l, l]; };
        for (let i = 0; i < n; i++) {
          const a = i > 0 || ring ? dir(i - 1) : null, b = i < n - 1 || ring ? dir(i) : null; if (i > 0) s += a[2];
          if (a && b) {
            const mx = -a[1] - b[1], my = a[0] + b[0], l = mx * mx + my * my;
            if (l > 0.8) { const k = 2 / l; pair(q[i], mx * k, my * k, -mx * k, -my * k); } else { pair(q[i], -a[1], a[0], a[1], -a[0]); pair(q[i], -b[1], b[0], b[1], -b[0]); }
          } else { const e = a || b, k = a ? 0.8 : -0.8; pair(q[i], -e[1] + e[0] * k, e[0] + e[1] * k, e[1] + e[0] * k, -e[0] + e[1] * k); }
        }
      });
      return vao(new Float32Array(V), [[0, 2, gl.FLOAT, false, 0], [1, 2, gl.FLOAT, false, 8], [2, 2, gl.FLOAT, false, 16]], index(I), 24);
    }
    /* стрелки маршрута: у каждой кайма и тело. Их немного, поэтому собираем заново каждый кадр */
    function arrows(list) {
      const F = G.flow || (G.flow = { v: gl.createVertexArray(), p: gl.createBuffer(), i: gl.createBuffer() }), V = new Float32Array(list.length * 48), I = new Uint16Array(list.length * 12), half = list.length * 6; let n = 0;
      list.forEach((h, k) => NOSE.forEach((q, e) => {
        q.forEach(a => { V.set([h[0], h[1], (h[2] * a[0] - h[3] * a[1]) * h[4], (h[3] * a[0] + h[2] * a[1]) * h[4], 0, 0], n); n += 6; }); const b = k * 8 + e * 4; I.set([b, b + 1, b + 2, b, b + 2, b + 3], e * half + k * 6);
      }));
      gl.bindVertexArray(F.v); gl.bindBuffer(gl.ARRAY_BUFFER, F.p); gl.bufferData(gl.ARRAY_BUFFER, V, gl.DYNAMIC_DRAW); [0, 1, 2].forEach(a => { gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 24, a * 8); });
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, F.i); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, I, gl.DYNAMIC_DRAW); gl.bindVertexArray(null); return [0, 1].map(e => ({ v: F.v, n: half, t: gl.UNSIGNED_SHORT, o: e * half * 2 }));
    }
    /* стены и постройки, поднятые над планом */
    function extruded() {
      const D = { p: [], n: [], c: [], i: [] };
      const quad = (a, b, c, d, n, col, s0, s1) => { const k = D.p.length / 3; [a, b, c, d].forEach((p, j) => { D.p.push(p[0], p[1], p[2]); D.n.push(n[0] * 127, n[1] * 127, n[2] * 127); const s = j < 2 ? s0 : s1; D.c.push(col[0] * s, col[1] * s, col[2] * s); }); D.i.push(k, k + 1, k + 2, k, k + 2, k + 3); };
      return { D, quad, wall(p, h, t, col) {
        const n = p.length / 2;
        for (let i = 0; i + 1 < n; i++) {
          let x0 = p[2 * i], y0 = p[2 * i + 1], x1 = p[2 * i + 2], y1 = p[2 * i + 3]; const l = Math.hypot(x1 - x0, y1 - y0); if (l < 0.5) continue;
          const ux = (x1 - x0) / l, uy = (y1 - y0) / l, a = -uy * t / 2, b = ux * t / 2; x0 -= ux * t / 2; y0 -= uy * t / 2; x1 += ux * t / 2; y1 += uy * t / 2;
          quad([x0 - a, y0 - b, 0], [x1 - a, y1 - b, 0], [x1 - a, y1 - b, h], [x0 - a, y0 - b, h], [uy, -ux, 0], col, 0.76, 0.98); quad([x1 + a, y1 + b, 0], [x0 + a, y0 + b, 0], [x0 + a, y0 + b, h], [x1 + a, y1 + b, h], [-uy, ux, 0], col, 0.76, 0.98);
          quad([x0 - a, y0 - b, h], [x1 - a, y1 - b, h], [x1 + a, y1 + b, h], [x0 + a, y0 + b, h], [0, 0, 1], col, 1.04, 1.04);
          quad([x1 - a, y1 - b, 0], [x1 + a, y1 + b, 0], [x1 + a, y1 + b, h], [x1 - a, y1 - b, h], [ux, uy, 0], col, 0.76, 0.98); quad([x0 + a, y0 + b, 0], [x0 - a, y0 - b, 0], [x0 - a, y0 - b, h], [x0 + a, y0 + b, h], [-ux, -uy, 0], col, 0.76, 0.98);
        }
      }, block(p, h, col) {
        const q = []; for (let i = 0; i < p.length; i += 2) { const l = q[q.length - 1]; if (!l || Math.hypot(p[i] - l[0], p[i + 1] - l[1]) > 0.3) q.push([p[i], p[i + 1]]); } if (q.length > 1 && Math.hypot(q[0][0] - q[q.length - 1][0], q[0][1] - q[q.length - 1][1]) < 0.3) q.pop(); if (q.length < 3) return;
        let s = 0; q.forEach((a, i) => { const b = q[(i + 1) % q.length]; s += a[0] * b[1] - b[0] * a[1]; }); if (s < 0) q.reverse();
        q.forEach((a, i) => { const b = q[(i + 1) % q.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); quad([a[0], a[1], 0], [b[0], b[1], 0], [b[0], b[1], h], [a[0], a[1], h], [(b[1] - a[1]) / l, (a[0] - b[0]) / l, 0], col, 0.76, 0.98); });
        const k = D.p.length / 3; q.forEach(a => { D.p.push(a[0], a[1], h); D.n.push(0, 0, 127); D.c.push(col[0] * 1.04, col[1] * 1.04, col[2] * 1.04); }); ears(q).forEach(i => D.i.push(k + i));
      } };
    }
    /* крыша: отрезаем уши у небольшого многоугольника */
    function ears(q) {
      const V = q.map((_, i) => i), o = [], area = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]); let guard = q.length * q.length;
      while (V.length > 3 && guard-- > 0) {
        let cut = false;
        for (let i = 0; i < V.length; i++) {
          const ia = V[(i + V.length - 1) % V.length], ib = V[i], ic = V[(i + 1) % V.length], a = q[ia], b = q[ib], c = q[ic]; if (area(a, b, c) <= 0) continue;
          if (V.some(j => j !== ia && j !== ib && j !== ic && area(a, b, q[j]) >= 0 && area(b, c, q[j]) >= 0 && area(c, a, q[j]) >= 0)) continue;
          o.push(ia, ib, ic); V.splice(i, 1); cut = true; break;
        }
        if (!cut) break;
      }
      for (let i = 1; i + 1 < V.length; i++) o.push(V[0], V[i], V[i + 1]); return o;
    }

    /* ---------- сетка леса и просек ---------- */
    const GW = Math.ceil((BOUNDS[2] - BOUNDS[0]) / CELL), GH = Math.ceil((BOUNDS[3] - BOUNDS[1]) / CELL);
    let wood = null, near = null; const segs = [], segGrid = new Map(), claims = new Set();
    const LAWN = [[290, -3262, 745, -3090], [712, -3300, 1008, -3058], [-24, 335, 196, 835], [-130, -98, 118, 100], [6560, 505, 6690, 690]];   /* где деревьев нет: двор Ангкор-Вата, площадь перед террасами, Байон, Восточный Мебон */
    function rows(poly, f) {
      const y0 = Math.max(0, Math.floor((poly.b[1] - BOUNDS[1]) / CELL)), y1 = Math.min(GH - 1, Math.floor((poly.b[3] - BOUNDS[1]) / CELL)), X = []; for (let j = y0; j <= y1; j++) X.push([]);
      poly.rings.forEach(r => { const p = r.p, n = p.length; for (let i = 0; i < n; i += 2) {
        let ax = p[i], ay = p[i + 1], bx = p[(i + 2) % n], by = p[(i + 3) % n]; if (ay === by) continue; if (ay > by) { let t = ax; ax = bx; bx = t; t = ay; ay = by; by = t; }
        for (let j = Math.max(y0, Math.ceil((ay - BOUNDS[1]) / CELL - 0.5)); j <= y1; j++) { const y = BOUNDS[1] + (j + 0.5) * CELL; if (y >= by) break; X[j - y0].push(ax + (bx - ax) * (y - ay) / (by - ay)); }
      } });
      X.forEach((a, j) => { a.sort((p, q) => p - q); for (let i = 0; i + 1 < a.length; i += 2) for (let k = Math.max(0, Math.ceil((a[i] - BOUNDS[0]) / CELL - 0.5)); k < GW && BOUNDS[0] + (k + 0.5) * CELL < a[i + 1]; k++) f((j + y0) * GW + k); });
    }
    function survey() {
      wood = new Uint8Array(GW * GH); near = new Uint8Array(GW * GH).fill(255);
      LY.forest.forEach(f => rows(f, i => { wood[i] = 1; })); LY.water.forEach(f => rows(f, i => { near[i] = 0; }));
      const roads = [[LY.ra, 6, 1, 1], [LY.rb, 4.5, 1, 1], [LY.rc, 3.5, 0, 1], [LY.wall, 3, 0, 1], [LY.wline, 5, 0, 1]].concat(Object.keys(LY.routes).map(k => [LY.routes[k], 6, 1, 0]));   /* линии, полуширина, сажать ли гуще рядом, держать ли от них деревья */
      roads.forEach(r => r[0].forEach(f => { const p = f.p; for (let i = 0; i + 3 < p.length; i += 2) {
        const x0 = p[i], y0 = p[i + 1], x1 = p[i + 2], y1 = p[i + 3], l = Math.hypot(x1 - x0, y1 - y0);
        if (r[2]) for (let s = 0; s <= l; s += 14) { const gx = Math.floor((x0 + (x1 - x0) * s / (l || 1) - BOUNDS[0]) / CELL), gy = Math.floor((y0 + (y1 - y0) * s / (l || 1) - BOUNDS[1]) / CELL); if (gx >= 0 && gy >= 0 && gx < GW && gy < GH) near[gy * GW + gx] = 0; }
        if (r[3]) { const n = segs.length; segs.push([x0, y0, x1, y1, r[1]]); for (let a = Math.floor((Math.min(x0, x1) - 14) / 64); a <= Math.floor((Math.max(x0, x1) + 14) / 64); a++) for (let b = Math.floor((Math.min(y0, y1) - 14) / 64); b <= Math.floor((Math.max(y0, y1) + 14) / 64); b++) { const k = a * 4096 + b; let c = segGrid.get(k); if (!c) segGrid.set(k, c = []); c.push(n); } }
      } }));
      /* расстояние до ближайшей дороги или воды, в половинах клетки */
      const A = near, W1 = GW; for (let y = 0; y < GH; y++) for (let x = 0; x < W1; x++) { const i = y * W1 + x; let v = A[i]; if (!v) continue; if (x) v = Math.min(v, A[i - 1] + 2); if (y) { v = Math.min(v, A[i - W1] + 2); if (x) v = Math.min(v, A[i - W1 - 1] + 3); if (x < W1 - 1) v = Math.min(v, A[i - W1 + 1] + 3); } A[i] = v; }
      for (let y = GH - 1; y >= 0; y--) for (let x = W1 - 1; x >= 0; x--) { const i = y * W1 + x; let v = A[i]; if (!v) continue; if (x < W1 - 1) v = Math.min(v, A[i + 1] + 2); if (y < GH - 1) { v = Math.min(v, A[i + W1] + 2); if (x) v = Math.min(v, A[i + W1 - 1] + 3); if (x < W1 - 1) v = Math.min(v, A[i + W1 + 1] + 3); } A[i] = v; }
    }
    function roadGap(x, y) {
      const c = segGrid.get(Math.floor(x / 64) * 4096 + Math.floor(y / 64)); let m = 99; if (!c) return m;
      for (let i = 0; i < c.length; i++) { const s = segs[c[i]], dx = s[2] - s[0], dy = s[3] - s[1], t = cl(((x - s[0]) * dx + (y - s[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1), d = Math.hypot(x - s[0] - dx * t, y - s[1] - dy * t) - s[4]; if (d < m) m = d; }
      return m;
    }
    function inWater(x, y) {
      for (const f of LY.water) { const b = f.b; if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue; let c = false; for (const r of f.rings) { const p = r.p, n = p.length; for (let i = 0, j = n - 2; i < n; j = i, i += 2) if ((p[i + 1] > y) !== (p[j + 1] > y) && x < (p[j] - p[i]) * (y - p[i + 1]) / (p[j + 1] - p[i + 1]) + p[i]) c = !c; } if (c) return true; }
      return false;
    }
    /* за краем данных OpenStreetMap лес условный */
    const noise = (x, y) => { const i = Math.floor(x / 1700), j = Math.floor(y / 1700), a = smooth(0, 1, x / 1700 - i), b = smooth(0, 1, y / 1700 - j), r = (p, q) => (hash(p, q, 5) & 1023) / 1023; return lerp(lerp(r(i, j), r(i + 1, j), a), lerp(r(i, j + 1), r(i + 1, j + 1), a), b); };

    /* ---------- деревья: чем ближе, тем гуще ---------- */
    const TOWN = [-330, -9500, 1900, 2700]; let STEP = 15;     /* Сием-Рип: середина и полуоси; шаг посадки на экране, пикс. */
    const crop = { lb: -1, z: 0, poly: null, n: [0, 0, 0], a: [[], [], []], sig: '' };
    function inside(q, x, y) { for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) return false; } return true; }
    function plant(c, force) {
      const want = Math.max(0, Math.log2(STEP / (c.z * 16))), lb = Math.floor(want), k = [[0, c.H], [c.W, c.H], [c.W, 0], [0, 0]].map(p => unproject(c, p[0], p[1], 2.6));
      if (!force && crop.lb === lb && c.z / crop.z < 1.5 && c.z / crop.z > 0.75 && k.every(p => inside(crop.poly, p[0], p[1]))) return want;
      const mx = c.W * 0.14, my = c.H * 0.14, q = [[-mx, c.H + my], [c.W + mx, c.H + my], [c.W + mx, -my], [-mx, -my]].map(p => unproject(c, p[0], p[1], 3)), S = 16 * (1 << lb);
      const x0 = Math.floor(Math.min(...q.map(p => p[0])) / S), x1 = Math.floor(Math.max(...q.map(p => p[0])) / S), y0 = Math.floor(Math.min(...q.map(p => p[1])) / S), y1 = Math.floor(Math.max(...q.map(p => p[1])) / S), out = [[], [], []];
      for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
        if (!inside(q, (i + 0.5) * S, (j + 0.5) * S)) continue;
        const top = (hash(i >> 1, j >> 1, lb + 1) & 3) === ((i & 1) | (j & 1) << 1); let a = i, b = j;
        for (let l = lb; l > 0; l--) { const h = hash(a, b, l) & 3; a = a * 2 + (h & 1); b = b * 2 + (h >> 1); }
        const r = hash(a, b, 77), x = (a + 0.12 + 0.76 * (r & 1023) / 1023) * 16, y = (b + 0.12 + 0.76 * (r >>> 10 & 1023) / 1023) * 16, gx = Math.floor((x - BOUNDS[0]) / CELL), gy = Math.floor((y - BOUNDS[1]) / CELL), inn = gx >= 0 && gy >= 0 && gx < GW && gy < GH, seed = (r >>> 20 & 4095) / 4096;
        let kind = 0; const tw = Math.hypot((x - TOWN[0]) / TOWN[2], (y - TOWN[1]) / TOWN[3]);
        if (inn && tw < 1) { if (seed > 0.72 - tw * 0.4) continue; kind = seed < 0.12 ? 0 : 2; }
        else if (inn ? !wood[gy * GW + gx] : noise(x, y) < 0.62 && hillOf(x, y) < 0) { if ((r >>> 5 & 63) > (lb > 3 ? 2 : 4)) continue; kind = (r >>> 7 & 1); }
        const gap = inn ? near[gy * GW + gx] * CELL / 2 : 999, crown = kind === 2 ? S * 0.2 : S * 0.42;
        if (lb > 1) { if (gap < Math.min(crown, 300) + 18) continue; }
        else { if (roadGap(x, y) < (kind === 2 ? 7 : 5) || claims.has(Math.floor(x / 8) * 8192 + Math.floor(y / 8)) || (gap < 90 && inWater(x, y))) continue; }
        let bad = false; for (const w of LAWN) if (x > w[0] && x < w[2] && y > w[1] && y < w[3]) { bad = true; break; } if (bad) continue;
        const hi = hillOf(x, y); out[kind].push(x, y, seed, top ? 1 : 0, hi, hi < 0 ? 0 : hillAt(HILLS[hi], x, y));
      }
      crop.lb = lb; crop.z = c.z; crop.poly = q; crop.a = out; crop.sig = '';
      out.forEach((a, n) => { const T = G.inst[n], c2 = a.length / 6, st = new Float32Array(c2 * 4); for (let i = 0; i < c2; i++) { st[i * 4] = a[i * 6]; st[i * 4 + 1] = a[i * 6 + 1]; st[i * 4 + 2] = a[i * 6 + 2]; st[i * 4 + 3] = n; } T.count = c2; T.dyn = new Float32Array(c2 * 2); gl.bindBuffer(gl.ARRAY_BUFFER, T.b0); gl.bufferData(gl.ARRAY_BUFFER, st, gl.DYNAMIC_DRAW); });
      return want;
    }
    /* размер каждого дерева: новые подрастают при приближении, под моделями деревьев нет */
    function grow(c, want) {
      const S = Math.max(STEP / c.z, 16), part = want - crop.lb, act = items.filter(i => i.g > 0.02 && !i.m.flat);
      const sig = [c.z.toPrecision(5), act.map(i => i.g.toFixed(2)).join(), hs.map(h => h.toFixed(2)).join()].join('|'); if (sig === crop.sig) return; crop.sig = sig;
      const C = act.map(i => [i.x, i.y, i.size * i.k * i.g * 0.56 + S * 0.55]);
      crop.a.forEach((a, n) => {
        const T = G.inst[n], d = T.dyn, base = S * (n === 1 ? 0.95 : n === 2 ? 0.7 : 1.02);
        for (let i = 0, o = 0; i < a.length; i += 6, o += 2) {
          const x = a[i], y = a[i + 1], e0 = 0.1 + 0.85 * (a[i + 2] * 37 % 1); let s = a[i + 3] ? 1 : 1 - smooth(e0 - 0.07, e0 + 0.03, part);
          if (s > 0) for (let k = 0; k < C.length; k++) { const q = C[k], dx = x - q[0], dy = y - q[1], r = q[2]; if (dx > r || dx < -r || dy > r || dy < -r) continue; const e = Math.sqrt(dx * dx + dy * dy) / r; if (e < 1) { s *= smooth(0.86, 1, e); if (!s) break; } }
          d[o] = s * base; d[o + 1] = a[i + 4] < 0 ? 0 : a[i + 5] * hs[a[i + 4]];
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, T.b1); gl.bufferData(gl.ARRAY_BUFFER, d, gl.DYNAMIC_DRAW);
      });
    }

    /* ---------- ресурсы ---------- */
    function treeMeshes() {
      const Kit = AG.models.Kit, C = [200, 200, 0], B = [200, 0, 0], o = (k, r, f) => k.oval(0, 0, r, r, 6, f || 0), t = Kit(), p = Kit(), s = Kit();
      t.loft([[t.oval(0, 0, 0.05, 0.05, 4), 0, 0.8], [t.oval(0, 0, 0.035, 0.035, 4), 0.42, 1]], B, true); t.loft([[o(t, 0.19), 0.24, 0.68], [o(t, 0.37, 0.5), 0.42, 0.84], [o(t, 0.38, 1), 0.62, 0.99], [o(t, 0.25, 1.5), 0.87, 1.12], [o(t, 0.05, 2), 1, 1.2]], C);
      p.loft([[p.oval(0, 0, 0.032, 0.032, 4), 0, 0.8], [p.oval(0, 0, 0.022, 0.022, 4), 0.8, 1]], B, true);
      for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283, z = 0.84 + (i % 2) * 0.05, q = (r, w, h) => [[Math.cos(a) * r - Math.sin(a) * w, Math.sin(a) * r + Math.cos(a) * w, h], [Math.cos(a) * r + Math.sin(a) * w, Math.sin(a) * r - Math.cos(a) * w, h]], A = q(0, 0.03, z), D = q(0.15, 0.07, z + 0.09), E = q(0.3, 0.02, z - 0.04); p.quad(A[1], D[1], D[0], A[0], C, 0.9, 1.05); p.quad(D[1], E[1], E[0], D[0], C, 1.05, 0.86); }
      s.box(0, 0, 0, 0.62, 0.44, 0.34, [236, 226, 208]); s.loft([[s.rect(0, 0, 0.38, 0.29), 0.32, 0.8], [s.rect(0, 0, 0.38, 0.29), 0.36, 0.95], [s.rect(0, 0, 0.18, 0.02), 0.66, 1.1]], [201, 122, 82]);
      return [t, p, s].map(k => k.data());
    }
    const wallH = b => {
      const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, w = b[2] - b[0], l = Math.max(w, b[3] - b[1]);
      if (l > 150 && b[0] > -1640 && b[2] < 1620 && b[1] > -1600 && b[3] < 1600 && (Math.abs(b[0] + 1557) < 40 || Math.abs(b[2] - 1548) < 26 || Math.abs(b[1] + 1518) < 24 || Math.abs(b[3] - 1525) < 24)) return 8;   /* стены Ангкор-Тома */
      if (cx > 60 && cx < 1580 && cy > -3840 && cy < -2500) return w > 1000 ? 0.9 : l > 500 ? 4.5 : 1;                                                                                                       /* рвы, ограда и дорожки Ангкор-Вата */
      return Math.abs(cx - 57) < 12 && cy < -1520 ? 1 : 3.2;
    };
    function init() {
      G = { mesh: program(VS_MESH, FS_MESH), inst0: program(VS_MESH, FS_MESH, ['INST']), meshD: program(VS_MESH, FS_NONE, ['DEPTH']), instD: program(VS_MESH, FS_NONE, ['DEPTH', 'INST']), fan: program(VS_FAN, FS_NONE), line: program(VS_LINE, FS_LINE), gnd: program(VS_GND, FS_GND) };
      G.quad = vao(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), [[0, 2, gl.FLOAT, false, 0]], new Uint16Array([0, 1, 2, 0, 2, 3]), 8);
      G.forest = fans(LY.forest); G.water = fans(LY.water);
      const P2 = l => l.map(f => f.p), rings = LY.water.flatMap(f => f.rings.map(r => r.p));
      G.shore = ribbon(rings, true); ['wline', 'ra', 'rb', 'rc', 'rd', 'wall'].forEach(k => { G[k] = ribbon(P2(LY[k])); });
      G.routes = {}; Object.keys(LY.routes).forEach(id => { const l = LY.routes[id]; G.routes[id] = { drive: ribbon(P2(l.filter(x => !x.walk))), walk: ribbon(P2(l.filter(x => x.walk))) }; });
      /* сухой Восточный барай */
      const c = Math.cos(2 * RAD), s = Math.sin(2 * RAD), eb = [[-3600, -880], [3600, -880], [3600, 880], [-3600, 880]].flatMap(p => [6690 + p[0] * c - p[1] * s, 687 + p[0] * s + p[1] * c]); G.dry = fans([{ rings: [{ p: eb }] }]); G.dryE = ribbon([eb], true);
      const X = extruded(); LY.wall.forEach(f => { if (!covered(f.b)) X.wall(f.p, wallH(f.b), wallH(f.b) > 6 ? 7 : 1.6, [186, 176, 150]); }); G.walls = mesh(X.D);
      G.hills = HILLS.map(h => hillMesh(h)); G.hillLines = HILLS.map(h => hillLines(h));
      const k = AG.models.Kit(); k.loft([[1, 0, 0.8], [0.94, 0.3, 0.92], [0.78, 0.66, 1], [0.6, 0.9, 1.05], [0.5, 1, 1.08]].map(l => [k.oval(0, 0, l[0], l[0], 18), l[1], l[2]]), [205, 205, 205]); G.dome = mesh(k.data());
      G.inst = treeMeshes().map(d => { const T = mesh(d); T.b0 = gl.createBuffer(); T.b1 = gl.createBuffer(); T.count = 0; gl.bindVertexArray(T.v); gl.bindBuffer(gl.ARRAY_BUFFER, T.b0); gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(3, 1); gl.bindBuffer(gl.ARRAY_BUFFER, T.b1); gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 2, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(4, 1); gl.bindVertexArray(null); return T; });
      items.forEach(i => { i.core = i.site = null; }); G.extra = {}; G.bld = null; crop.lb = -1; shadowMap();
    }
    function shadowMap() {
      if (G.st) { gl.deleteTexture(G.st); gl.deleteFramebuffer(G.sf); }
      G.st = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.st); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SH, SH);
      [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]].forEach(p => gl.texParameteri(gl.TEXTURE_2D, p[0], p[1]));
      G.sf = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, G.sf); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, G.st, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    function hillMesh(h) {
      const D = { p: [], n: [], c: [], i: [] }, nr = 22, na = 64, X = (r, a) => [h.c[0] + h.r[0] * 1.13 * r * Math.cos(a), h.c[1] + h.r[1] * 1.13 * r * Math.sin(a)];
      for (let i = 0; i <= nr; i++) for (let j = 0; j < na; j++) {
        const p = X(i / nr, j / na * 6.28319), e = Math.min(h.r[0], h.r[1]) * 0.03, z = hillAt(h, p[0], p[1]), nx = (hillAt(h, p[0] - e, p[1]) - hillAt(h, p[0] + e, p[1])) / (2 * e), ny = (hillAt(h, p[0], p[1] - e) - hillAt(h, p[0], p[1] + e)) / (2 * e), l = Math.hypot(nx, ny, 1), s = 232 + 18 * z / h.h;
        D.p.push(p[0], p[1], i === nr ? -2 : z); D.n.push(nx / l * 127, ny / l * 127, 127 / l); D.c.push(s, s, s);
        if (i < nr) { const a = i * na + j, b = i * na + (j + 1) % na; D.i.push(a, a + na, b + na, a, b + na, b); }
      }
      return mesh(D);
    }
    function hillLines(h) {
      const o = {}, b = [h.c[0] - h.r[0], h.c[1] - h.r[1], h.c[0] + h.r[0], h.c[1] + h.r[1]];
      ['wline', 'rb', 'rc', 'rd'].forEach(k => {
        const L = []; LY[k].forEach(f => { if (f.b[2] < b[0] || f.b[0] > b[2] || f.b[3] < b[1] || f.b[1] > b[3]) return; const p = f.p, q = []; for (let i = 0; i + 3 < p.length; i += 2) { const n = Math.max(1, Math.ceil(Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]) / 18)); for (let s = 0; s < n; s++) q.push(p[i] + (p[i + 2] - p[i]) * s / n, p[i + 1] + (p[i + 3] - p[i + 1]) * s / n); } q.push(p[p.length - 2], p[p.length - 1]); if (q.some((_, i) => !(i % 2) && hillAt(h, q[i], q[i + 1]) > 1)) L.push(q); });
        o[k] = L.length ? ribbon(L, false, (x, y) => hillAt(h, x, y) + 2.2) : null;
      });
      return o;
    }
    /* контур OSM целиком внутри главной модели — его рисует сама модель */
    const covered = b => items.some(i => { const r = i.m.size * 0.56; return !i.m.flat && b[0] > i.x - r && b[2] < i.x + r && b[1] > i.y - r && b[3] < i.y + r; });
    /* какие клетки 8×8 м заняты моделью: там не растут деревья и не нужны контуры OSM */
    function claim(d, m) {
      const c = Math.cos((m.rot || 0) * RAD), s = Math.sin((m.rot || 0) * RAD), P = d.p, I = d.i, mark = (x, y) => { claims.add(Math.floor(x / 8) * 8192 + Math.floor(y / 8)); };
      const at = i => { const x = P[3 * i], y = P[3 * i + 1]; return [m.at[0] + x * c - y * s, m.at[1] + x * s + y * c]; };
      for (let i = 0; i < I.length; i += 3) { const a = at(I[i]), b = at(I[i + 1]), e = at(I[i + 2]); [[a, b], [b, e]].forEach(l => { const n = Math.ceil(Math.hypot(l[1][0] - l[0][0], l[1][1] - l[0][1]) / 6); if (n > 60) return; for (let k = 0; k <= n; k++) mark(l[0][0] + (l[1][0] - l[0][0]) * k / (n || 1), l[0][1] + (l[1][1] - l[0][1]) * k / (n || 1)); }); }
    }
    function build(i, part) { if (i[part] || !i.m[part]) return; const d = AG.models.build(i.id, part); i[part] = mesh(d); if (!i.m.flat || part === 'site') claim(d, i.m); else claim(d, i.m); }
    /* модели строим понемногу, сначала то, что видно */
    function pump(ms) {
      const t0 = performance.now(), q = items.filter(i => !i.core && i.on).concat(items.filter(i => !i.site && i.m.site && i.on), items.filter(i => !i.core), items.filter(i => !i.site && i.m.site)); let done = 0;
      for (const i of q) { if (!i.core) build(i, 'core'); else build(i, 'site'); done++; if (performance.now() - t0 > ms) break; }
      if (done && done >= q.length) {
        const X = extruded(), hit = (x, y) => claims.has(Math.floor(x / 8) * 8192 + Math.floor(y / 8)); LY.bld.forEach(f => { const b = f.b; if (b[2] - b[0] > 90 || b[3] - b[1] > 90) return; let n = 0; const p = f.p; for (let k = 0; k < p.length; k += 2) if (hit(p[k], p[k + 1])) n++; if (n * 2.4 < p.length / 2 && !hit((b[0] + b[2]) / 2, (b[1] + b[3]) / 2)) X.block(p, Math.min(4.6, 2 + Math.min(b[2] - b[0], b[3] - b[1]) * 0.25), [196, 186, 160]); }); G.bld = X.D.i.length ? mesh(X.D) : null;
        G.ready = true; crop.lb = -1;
      }
      return q.length > done;
    }

    /* ---------- кто виден и какого размера ---------- */
    /* во сколько раз растянуть холм по высоте: издали он выше настоящего, вблизи — не больше 150 пикс. над землёй */
    const steep = (n, z) => Math.min(lerp(2.6, 1, smooth(0.012, 0.12, z)), 150 / (z * HILLS[n].h));
    const lift = (id, z) => { const i = byId[id]; return i && i.hill >= 0 ? i.gz * steep(i.hill, z) : 0; };
    /* верх кладки над точками (метры карты): [[главная часть, окружение], …], листва не в счёт. По нему метки деталей садятся на крыши, а не на землю под ними */
    function heights(id, pts) {
      const m = M[id], out = pts.map(() => [0, 0]); if (!m || m.card) return out;
      const r = -(m.rot || 0) * RAD, cs = Math.cos(r), sn = Math.sin(r), Q = pts.map(p => { const x = p[0] - m.at[0], y = p[1] - m.at[1]; return [x * cs - y * sn, x * sn + y * cs]; });
      ['core', 'site'].forEach((part, n) => {
        const d = AG.models.build(id, part); if (!d) return; const P = d.p, I = d.i, K = d.c;
        for (let t = 0; t < I.length; t += 3) {
          const a = 3 * I[t], b = 3 * I[t + 1], e = 3 * I[t + 2]; if (K[a + 1] > K[a] + 6) continue;
          const x0 = Math.min(P[a], P[b], P[e]), x1 = Math.max(P[a], P[b], P[e]), y0 = Math.min(P[a + 1], P[b + 1], P[e + 1]), y1 = Math.max(P[a + 1], P[b + 1], P[e + 1]), D = (P[b + 1] - P[e + 1]) * (P[a] - P[e]) + (P[e] - P[b]) * (P[a + 1] - P[e + 1]); if (Math.abs(D) < 1e-6) continue;
          for (let j = 0; j < Q.length; j++) {
            const x = Q[j][0], y = Q[j][1]; if (x < x0 || x > x1 || y < y0 || y > y1) continue;
            const u = ((P[b + 1] - P[e + 1]) * (x - P[e]) + (P[e] - P[b]) * (y - P[e + 1])) / D, v = ((P[e + 1] - P[a + 1]) * (x - P[e]) + (P[a] - P[e]) * (y - P[e + 1])) / D; if (u < -1e-3 || v < -1e-3 || u + v > 1.001) continue;
            const z = u * P[a + 2] + v * P[b + 2] + (1 - u - v) * P[e + 2]; if (z > out[j][n]) out[j][n] = z;
          }
        }
      });
      return out;
    }
    /* как масштаб меняет модель: k — во сколько раз она крупнее своего размера, vz — вытянутость вверх, up — рост окружения; холм n под местом с k */
    const wide = (i, z, sel) => (i.m.flat ? 1 : Math.max(MIN[i.tier] * lerp(0.58, 1, smooth(0.004, 0.026, z)) * (sel ? 1.12 : 1), i.size * z) / (i.size * z));
    const tall = (z, k) => lerp(1.28, 1, smooth(0.5, 2, z)) + 0.3 * smooth(1.2, 4, k), grown = (i, k) => (i.m.site ? smooth(1.75, 1.15, k) : 0);
    const swell = (n, i, k) => k * i.size * 0.5 / reff[n], sunk = (n, z, q) => steep(n, z) * (1 - 0.9 * smooth(1.6, 4, q));
    /* на какой высоте рисовать точку (x, y) места id; q — её пара из heights, z — масштаб, к которому летит карта, без него — этот кадр */
    function level(id, x, y, q, z) {
      const i = byId[id], n = i ? i.hill : -1; if (!i) return 0; let k = i.k, vz = i.vz, up = i.up, e = smooth(0, 1, i.g), h = n < 0 ? 0 : hs[n], base = i.z;
      if (z) { k = wide(i, z); vz = tall(z, k); up = grown(i, k); e = 1; if (n >= 0) { const s = swell(n, i, k); h = sunk(n, z, s); base = i.gz * h + smooth(2, 4.5, s) * i.size * k * 0.2; } else base = i.gz; }
      const r = Math.max(i.m.solo && up > 0.5 ? 0 : q[0] * k, q[1] * up) * vz * e; return r > 0.05 ? base + r : n < 0 ? 0 : hillAt(HILLS[n], x, y) * h;
    }
    function layout(v, o, dt) {
      const shown = []; let busy = false;
      items.forEach(i => { i.off = !!(o.off && o.off.has(i.id)); i.stop = o.stops && !i.off ? o.stops.indexOf(i.id) : -1; i.sel = o.sel === i.id; i.fav = !!(o.fav && o.fav.has(i.id)); i.hi = !!(o.king && o.king.includes(i.id)); i.k = wide(i, v.z, i.sel); i.px = i.k * i.size * v.z; i.pr = i.sel ? 0 : i.hi ? 0.5 + i.tier * 0.01 : i.tier === 1 ? 1 + (i.stop < 0 ? 0.2 : 0) : i.stop >= 0 ? 1.4 + i.tier * 0.1 : i.tier; });
      items.slice().sort((a, b) => a.pr - b.pr).forEach(i => {
        let ok = i.off ? false : i.m.flat ? i.px >= (i.sel || i.fav ? 20 : 52) : i.sel || i.hi || i.fav || i.stop >= 0 || v.z >= FROM[i.tier] * (i.on ? 0.94 : 1) * (i.x > 2e4 ? 0 : 1);
        if (ok && !i.m.flat && !i.sel) for (const j of shown) if (!j.m.flat && Math.hypot(i.x - j.x, i.y - j.y) * v.z < (i.px + j.px) * 0.5 * (i.on ? 0.78 : 0.86)) { ok = false; break; }
        i.on = ok; if (ok) shown.push(i);
      });
      HILLS.forEach((h, n) => { const i = byId[h.id], q = swell(n, i, i.k); hs[n] = sunk(n, v.z, q); i.mound = smooth(2, 4.5, q) * i.size * i.k * 0.2; });
      items.forEach(i => {
        const to = i.on && i.core ? 1 : 0; if (i.g !== to) { if (calm.matches) i.g = to; else { i.g = cl(i.g + (to ? 1 : -1) * dt / 260, 0, 1); if (i.g !== to) busy = true; } }
        i.z = i.gz * (i.hill < 0 ? 0 : hs[i.hill]) + (i.mound || 0) * smooth(0, 1, i.g); i.vz = tall(v.z, i.k); i.up = grown(i, i.k);
      });
      return busy;
    }

    /* ---------- тени ---------- */
    function sunView(c) {
      const near = unproject(c, c.W, c.H, 2.6), far = unproject(c, c.W, 0, 2.6), rel = p => { const dx = p[0] - c.x, dy = p[1] - c.y; return [dx * c.r[0] + dy * c.r[1], dx * c.f[0] + dy * c.f[1]]; }, a = rel(near), b = rel(far);
      const y = Math.min(b[1], (b[0] * b[0] - a[0] * a[0] + b[1] * b[1] - a[1] * a[1]) / (2 * (b[1] - a[1]))), r0 = Math.hypot(b[0], b[1] - y) * 1.02, R = Math.pow(1.12, Math.ceil(Math.log(r0) / Math.log(1.12)));
      return sunMatrix(c.x + c.f[0] * y, c.y + c.f[1] * y, R, c);
    }
    /* матрица солнца; середину двигаем по целым пикселям тени, чтобы края не дрожали */
    function sunMatrix(x, y, R, c) {
      const t = 2 * R / SH, u = Math.round((x * SX[0] + y * SX[1]) / t) * t - (c.x * SX[0] + c.y * SX[1]), w = Math.round((x * SY[0] + y * SY[1]) / t) * t - (c.x * SY[0] + c.y * SY[1]), l = (x - c.x) * SUN[0] + (y - c.y) * SUN[1], D = R * 1.25;
      return { R, x, y, t, m: new Float32Array([SX[0] / R, SY[0] / R, -SUN[0] / D, 0, SX[1] / R, SY[1] / R, -SUN[1] / D, 0, SX[2] / R, SY[2] / R, -SUN[2] / D, 0, -u / R, -w / R, l / D, 1]) };
    }
    function place(i, a, c, part) {
      const r = (i.m.rot || 0) * RAD, e = smooth(0, 1, i.g), k = part === 'core' ? i.k * lerp(0.35, 1, e) : 1, z = part === 'core' ? i.k * i.vz * e : i.up * i.vz * e; return { u_o: [a[0] - c.x, a[1] - c.y, i.z, 0], u_k: [Math.cos(r), Math.sin(r), k, Math.max(z, 1e-3)] };
    }
    /* перебор всего, что стоит на земле: f(сетка, положение, место) */
    function each(c, view, f) {
      items.forEach(i => {
        if (i.g <= 0.01 || !i.core) return; const spots = i.m.also ? [i.m.at].concat(i.m.also) : [i.m.at], solo = i.m.solo && i.site && i.up > 0.5;
        spots.forEach(a => { if (!solo && view(a[0], a[1], i.size * i.k * 0.8 + i.m.h * i.k)) f(i.core, place(i, a, c, 'core'), i); if (i.site && i.up > 0.02 && (!i.m.solo || solo) && (i.m.reach ? Math.hypot(a[0] - c.x, a[1] - c.y) < i.m.reach + c.d * 3 : view(a[0], a[1], i.size * 5))) f(i.site, place(i, a, c, 'site'), i); });
      });
    }
    function shadows(c, S) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, G.sf); gl.viewport(0, 0, SH, SH); gl.colorMask(false, false, false, false); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.6, 3);
      const view = (x, y, r) => Math.hypot(x - S.x, y - S.y) < S.R + r; use(G.meshD, { u_m: S.m });
      each(c, view, (b, u) => { set(G.meshD, u); draw1(b); });
      const flat = { u_o: [-c.x, -c.y, 0, 0], u_k: [1, 0, 1, 1] }; if (wallUp(c) > 0) { set(G.meshD, { u_o: flat.u_o, u_k: [1, 0, 1, wallUp(c)] }); draw1(G.walls); } if (G.bld && bldUp(c) > 0) { set(G.meshD, { u_o: flat.u_o, u_k: [1, 0, 1, bldUp(c)] }); draw1(G.bld); }
      use(G.instD, { u_m: S.m, u_t: [c.x, c.y] }); G.inst.forEach(T => { if (T.count) { gl.bindVertexArray(T.v); gl.drawElementsInstanced(gl.TRIANGLES, T.n, T.t, 0, T.count); } });
      gl.disable(gl.POLYGON_OFFSET_FILL); gl.colorMask(true, true, true, true); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    /* собрать сцену, если её ещё нет. Сорвалось на середине — разбираем и в следующий раз собираем с начала: на половине сцены карта осталась бы пустой */
    function forget() { G = null; claims.clear(); segGrid.clear(); segs.length = 0; }
    function ready() { if (G) return; try { survey(); init(); } catch (e) { forget(); throw e; } }
    const wallUp = c => smooth(0.05, 0.09, c.z) * cl(2.6 / (8 * c.z), 1, 3), bldUp = c => smooth(0.22, 0.42, c.z);

    /* ---------- кадр ---------- */
    let C = null;
    function draw(v, W, H, q, o) {
      if (lost) return false; ready();
      const now = performance.now(), dt = Math.min(64, now - last); last = now; const w = Math.round(W * q), h = Math.round(H * q); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      const p = o.dark ? DARK : LIGHT, c = C = camera(v, W, H); let busy = pump(frames++ ? 9 : 24); busy = layout(v, o, dt) || busy;
      const want = plant(c, crop.lb < 0); grow(c, want); const S = sunView(c); shadows(c, S);
      gl.viewport(0, 0, w, h); gl.clearColor(p.land[0], p.land[1], p.land[2], 1); gl.stencilMask(255); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      const fx = [c.d * lerp(1.5, 1.9, smooth(40, 65, v.tilt)), c.d * lerp(2.6, 3.4, smooth(40, 65, v.tilt)), 0, 0], all = { u_m: c.m, u_s: S.m, u_t: [c.x, c.y], u_fx: fx, u_fog: p.fog, u_px: 1 / SH, u_F: c.F }, z = c.z;

      /* земля: слои один поверх другого, без глубины */
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const wide = [0, 0, c.d * 11, 0], cover = (mode, a, b, e) => { use(G.gnd, all); set(G.gnd, { u_mode: mode, u_a: a, u_b: b || a, u_c: e || a, u_o: wide }); draw1(G.quad); };
      const poly = (f, mode, a, b, rim) => { gl.enable(gl.STENCIL_TEST); gl.colorMask(false, false, false, false); gl.stencilFunc(gl.ALWAYS, 0, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT); use(G.fan, all); draw1(f); gl.colorMask(true, true, true, true); gl.stencilFunc(gl.NOTEQUAL, 0, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP); cover(mode, a, b); if (rim) rim(); gl.stencilOp(gl.ZERO, gl.ZERO, gl.ZERO); gl.colorMask(false, false, false, false); cover(2, a); gl.colorMask(true, true, true, true); gl.disable(gl.STENCIL_TEST); };
      const line = (b, col, px, dash, al, hz) => { if (!b || !b.n) return; use(G.line, all); set(G.line, { u_c: [col[0], col[1], col[2], al == null ? 1 : al], u_w: [px / 2 / z, hz || 0], u_dash: dash ? [(dash[0] + dash[1]) / z, dash[0] / (dash[0] + dash[1])] : [0, 0] }); draw1(b); };
      const spot = (mode, x, y, r, a, b, zz, e) => { use(G.gnd, all); set(G.gnd, { u_mode: mode, u_a: a, u_b: b, u_c: e || a, u_o: [x - c.x, y - c.y, r, zz || 0] }); draw1(G.quad); };
      cover(0, p.land, p.land2, p.plot); poly(G.forest, 1, p.wood, p.wood2);
      items.forEach(i => { if (i.g > 0.02 && !i.m.flat && i.k > 1.05) spot(4, i.x, i.y, i.size * i.k * 0.78 * smooth(0, 1, i.g), p.glade, [0.92 * smooth(1.05, 1.6, i.k), 0, 0]); });
      poly(G.dry, 2, p.dry); line(G.dryE, p.dryE, cl(60 * z, 1.4, 9)); poly(G.water, 2, p.water, null, () => { line(G.shore, p.rim, cl(34 * z, 3, 15), null, 0.5); line(G.shore, p.rim, cl(15 * z, 1.4, 7), null, 0.6); }); line(G.shore, p.shore, 1.2); if (z >= 0.02) line(G.wline, p.water, cl(12 * z, 1.4, 9));
      const wa = cl(11 * z, 2.4, 11), wb = cl(8 * z, 1.5, 8), wc = cl(5.5 * z, 1, 6);
      if (z >= 0.07) line(G.rc, p.raC, wc + 1.4); if (z >= 0.018) line(G.rb, p.raC, wb + 1.6); line(G.ra, p.raC, wa + 1.8); if (z >= 0.07) line(G.rc, p.rc, wc); if (z >= 0.018) line(G.rb, p.rb, wb); line(G.ra, p.ra, wa); if (z >= 0.3) line(G.rd, p.foot, cl(2.2 * z, 1, 2.6), [5, 4]);
      line(G.wall, p.wall, cl(3 * z, 1.3, 4));
      const R = G.routes[o.route], acc = o.accent, F = R ? arrows(o.heads) : null, route = al => { if (!R) return; if (al == null) { line(R.drive, p.line, 7.6); line(R.walk, p.line, 6); } line(R.drive, acc, 4.4, null, al); line(R.walk, acc, 3.2, [5, 4.5], al); if (al == null) line(F[0], p.line, 2); line(F[1], acc, 2, null, al); }; route();
      const sel = items.find(i => i.sel && i.g > 0.02), high = sel && sel.hill >= 0 && !(sel.mound > 0.5), ring = () => spot(5, sel.x, sel.y, Math.max(sel.m.flat ? sel.m.size * 0.6 : sel.size * sel.k * (sel.mound > 0.5 ? 0.95 : 0.74), 17 / z) * smooth(0, 1, sel.g), acc, [q, 0, 0], high ? sel.z + 0.6 : 0, p.line); if (sel && !high) ring();
      cover(3, p.shadow, [p.shA, 0, 0]); gl.disable(gl.BLEND);

      /* всё, что поднимается над землёй */
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.enable(gl.CULL_FACE);
      const sun = { u_L: SUN, u_sun: p.sun, u_sky: p.sky, u_low: p.low, u_glow: [0, 0, 0], u_mul: p.mul, u_nb: S.t * 1.7, u_h: 0 }; use(G.mesh, all); set(G.mesh, sun);
      const seen = (x, y, r) => { const e = project(c, x, y, 0); return !!e && e[0] > -r * e[2] && e[0] < W + r * e[2] && e[1] > -r * e[2] && e[1] < H + r * e[2] * 1.3; }, flat = [-c.x, -c.y, 0, 0];
      HILLS.forEach((hl, n) => { if (!seen(hl.c[0], hl.c[1], Math.max(hl.r[0], hl.r[1]))) return; use(G.mesh, { u_mul: p.wood.map((x, k) => (x + p.wood2[k]) / 2), u_o: flat, u_k: [1, 0, 1, hs[n]] }); draw1(G.hills[n]); if (z > 0.05) { const L = G.hillLines[n]; gl.disable(gl.CULL_FACE); line(L.wline, p.water, cl(9 * z, 1.2, 9), null, 1, hs[n]); if (z >= 0.07) line(L.rc, p.rc, wc, null, 1, hs[n]); line(L.rb, p.rb, wb, null, 1, hs[n]); if (z >= 0.2) line(L.rd, p.foot, cl(2.2 * z, 1, 2.6), [5, 4], 1, hs[n]); gl.enable(gl.CULL_FACE); } });
      use(G.mesh, { u_mul: p.mul, u_o: flat }); if (wallUp(c) > 0) { set(G.mesh, { u_k: [1, 0, 1, wallUp(c)] }); draw1(G.walls); } if (G.bld && bldUp(c) > 0) { set(G.mesh, { u_k: [1, 0, 1, bldUp(c)] }); draw1(G.bld); }
      items.forEach(i => { if (i.mound > 0.5 && i.g > 0.02) { set(G.mesh, { u_mul: p.wood2, u_o: [i.x - c.x, i.y - c.y, 0, 0], u_k: [1, 0, i.size * i.k * 0.86 * smooth(0, 1, i.g), i.mound * smooth(0, 1, i.g)] }); draw1(G.dome); } });
      if (high) { gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); ring(); gl.disable(gl.BLEND); gl.enable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); }
      use(G.mesh, { u_mul: p.mul, u_glow: p.glow }); each(c, seen, (b, u, i) => { set(G.mesh, u); set(G.mesh, { u_h: 1 / i.m.h, u_fx: o.king && !i.hi && !i.sel ? [fx[0], fx[1], 0.6, 0] : fx }); draw1(b); });
      gl.disable(gl.CULL_FACE); use(G.inst0, all); set(G.inst0, sun); set(G.inst0, { u_l1: p.leaf, u_l2: p.leaf2, u_l3: p.bark, u_mul: [1, 1, 1] });
      G.inst.forEach((T, n) => { if (T.count) { set(G.inst0, { u_leaf: n < 2 ? 1 : 0, u_mul: n < 2 ? [1, 1, 1] : p.mul }); gl.bindVertexArray(T.v); gl.drawElementsInstanced(gl.TRIANGLES, T.n, T.t, 0, T.count); } });
      /* маршрут просвечивает сквозь деревья и стены */
      gl.enable(gl.BLEND); gl.depthMask(false); gl.depthFunc(gl.GREATER); route(0.45); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND); gl.depthMask(true); gl.bindVertexArray(null);
      return busy;
    }

    /* ---------- портрет одного места: в карточку ---------- */
    /* огибающая модели: на каждой высоте самый дальний от середины камень; от поворота не зависит */
    const shapes = {};
    function shape(id) {
      if (shapes[id]) return shapes[id]; const d = AG.models.build(id, 'core').p, f = M[id].pic, use = []; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, top = 1;
      for (let i = 0; i < d.length; i += 3) { if (d[i + 2] < -0.5 || (f && Math.hypot(d[i] - f[0], d[i + 1] - f[1]) > f[2])) continue; use.push(i); x0 = Math.min(x0, d[i]); x1 = Math.max(x1, d[i]); y0 = Math.min(y0, d[i + 1]); y1 = Math.max(y1, d[i + 1]); top = Math.max(top, d[i + 2]); }
      const x = f ? f[0] : (x0 + x1) / 2, y = f ? f[1] : (y0 + y1) / 2, n = 9, r = new Array(n + 1).fill(0); use.forEach(i => { const k = Math.min(n, Math.ceil(d[i + 2] / top * n)); r[k] = Math.max(r[k], Math.hypot(d[i] - x, d[i + 1] - y)); });
      return (shapes[id] = { x, y, r: Math.max(...r), rings: r.map((v, k) => [v, k / n * top]).filter(q => q[0] > 0) });
    }
    function portrait(id, out, o) {
      if (lost || !M[id]) return false; ready();
      const w = out.width, h = out.height, m = M[id], it = byId[id]; if (cv.width < w || cv.height < h) { cv.width = Math.max(cv.width, w); cv.height = Math.max(cv.height, h); }
      let core = it ? (build(it, 'core'), it.core) : G.extra[id] || (G.extra[id] = mesh(AG.models.build(id, 'core')));
      const e = shape(id), R = e.r, p = o.dark ? DARK : LIGHT, a = (m.rot || 0) * RAD, ox = e.x * Math.cos(a) - e.y * Math.sin(a), oy = e.x * Math.sin(a) + e.y * Math.cos(a), pad = o.pad == null ? 0.07 : o.pad; let z0 = Math.min(w, h) / (2.4 * R), sx = 0, sy = 0, c;
      for (let n = 0; n < 5; n++) {
        c = camera({ cx: 0, cy: 0, z: z0, rot: o.rot || 0, tilt: o.tilt || 60 }, w, h); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
        e.rings.forEach(q => { for (let j = 0; j < 16; j++) { const t = j / 16 * 6.2832, u = project(c, q[0] * Math.cos(t), q[0] * Math.sin(t), q[1]); if (!u) continue; x0 = Math.min(x0, u[0]); x1 = Math.max(x1, u[0]); y0 = Math.min(y0, u[1]); y1 = Math.max(y1, u[1]); } });
        sx = w / 2 - (x0 + x1) / 2; sy = h / 2 - (y0 + y1) / 2; const k = Math.min(w * (1 - 2 * pad) / (x1 - x0), h * (1 - 2 * pad) / (y1 - y0)); if (n < 4) z0 *= k;
      }
      for (let j = 0; j < 4; j++) { c.m[4 * j] += 2 * sx / w * c.m[4 * j + 3]; c.m[4 * j + 1] -= 2 * sy / h * c.m[4 * j + 3]; }
      const S = sunMatrix(0, 0, Math.max(R, m.h) * 1.5, { x: 0, y: 0 }), u = { u_o: [-ox, -oy, 0, 0], u_k: [Math.cos(a), Math.sin(a), 1, 1] };
      gl.bindFramebuffer(gl.FRAMEBUFFER, G.sf); gl.viewport(0, 0, SH, SH); gl.colorMask(false, false, false, false); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.6, 3); use(G.meshD, { u_m: S.m }); set(G.meshD, u); draw1(core); gl.disable(gl.POLYGON_OFFSET_FILL); gl.colorMask(true, true, true, true); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h); gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      const all = { u_m: c.m, u_s: S.m, u_t: [0, 0], u_fx: [1e9, 2e9, 0, 0], u_fog: p.fog, u_px: 1 / SH, u_F: c.F, u_L: SUN, u_sun: p.sun, u_sky: p.sky, u_low: p.low, u_glow: p.glow, u_mul: p.mul, u_nb: S.t * 1.7, u_h: 1 / m.h };
      gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); use(G.gnd, all); set(G.gnd, { u_mode: 4, u_a: p.wood, u_b: [o.ground == null ? 0.9 : o.ground, 0, 0], u_c: p.wood, u_o: [0, 0, R * 1.16, 0] }); draw1(G.quad);
      set(G.gnd, { u_mode: 3, u_a: p.shadow, u_b: [p.shA, 0, 0], u_o: [0, 0, R * 1.3, 0] }); draw1(G.quad); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST);
      gl.colorMask(false, false, false, false); set(G.gnd, { u_mode: 2, u_o: [0, 0, R * 8, -0.3] }); draw1(G.quad); gl.colorMask(true, true, true, true);   /* всё, что ниже земли, не видно */
      gl.enable(gl.CULL_FACE); use(G.mesh, all); set(G.mesh, u); draw1(core); gl.disable(gl.SCISSOR_TEST); gl.bindVertexArray(null);
      const x = out.getContext('2d'); x.clearRect(0, 0, w, h); x.drawImage(cv, 0, cv.height - h, w, h, 0, 0, w, h); return true;
    }

    /* высота земли в точке (x, y) на последнем кадре: холмы издали выше настоящих */
    const floor = (x, y) => { const n = hillOf(x, y); return n < 0 ? 0 : hillAt(HILLS[n], x, y) * hs[n]; };
    const api = { items, byId, draw, portrait, lift, heights, level, floor, get lost() { return lost; }, get cam() { return C; }, onLost: null, onRestore: null, light() { if (SH === 1024) return; SH = 1024; STEP = 20; crop.lb = -1; if (G) shadowMap(); }, stats: () => ({ trees: G ? G.inst.map(t => t.count) : [], shown: items.filter(i => i.on).map(i => i.id), ready: !!(G && G.ready), lb: crop.lb }) };
    cv.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; if (api.onLost) api.onLost(); });
    cv.addEventListener('webglcontextrestored', () => { lost = false; forget(); if (api.onRestore) api.onRestore(); });
    return api;
  }

  AG.scene = { create, camera, project, unproject, HEAD: NOSE };
})();
