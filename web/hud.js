'use strict';
// All drawing uses the 1280x720 coordinate space of the reference video.
const W = 1280, H = 720;
const C = { bg: '#231324', g: '#2bf09a', t: '#42f5bd', fill: '#1fb87c', dim: '#137a4e', dark: '#0b3a28', ink: '#06281b',
            line: '#36c98f', lime: '#a4dc14', y: '#d8c41a', yb: '#f4ee2a', grid: '#1f4a2c' };
const view = document.getElementById('view');
const buf = document.createElement('canvas');
const c = buf.getContext('2d', { alpha: false });
const hosted = !!(window.chrome && chrome.webview);
const log = m => hosted ? chrome.webview.postMessage(String(m)) : console.log(m);
window.onerror = (m, s, l) => log(`${m} @${s}:${l}`);

/* ---------- state ---------- */
let cfg = { fps: 60, fpsOnBattery: 30, glitch: 1, callsign: 'YD1RUH' };
let area = { top: 0, bottom: 0, height: 1080 };
let S = null, news = [], paused = false;
const sm = {}; // smoothed values
const ease = (k, v, dt, rate = 4) => sm[k] = sm[k] === undefined ? v : sm[k] + (v - sm[k]) * (1 - Math.exp(-dt * rate));

function onMessage(m) {
  if (m.type === 'stats') S = m;
  else if (m.type === 'news') news = m.items;
  else if (m.type === 'config') cfg = Object.assign(cfg, m);
  else if (m.type === 'welcome') { Panel.hide(true); startIntro(); }
  else if (m.type === 'article') Panel.article(m);
  else if (m.type === 'related') Panel.related(m);
  else if (m.type === 'click') onClick(m.x, m.y);
  else if (m.type === 'wheel') Panel.wheel(m.x / (window.devicePixelRatio || 1), m.d);
  else if (m.type === 'layout') { area = m; resize(); }
  else if (m.type === 'pause') { const was = paused; paused = m.value; if (was && !paused) { last = 0; requestAnimationFrame(frame); } }
}
if (hosted) chrome.webview.addEventListener('message', e => onMessage(e.data));

/* ---------- helpers ---------- */
const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
const rnd = n => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
// Random value that glides between steps instead of jumping.
const glide = (n, t) => { const i = Math.floor(t), f = t - i, k = f * f * (3 - 2 * f); return rnd(n + i * 17.3) * (1 - k) + rnd(n + (i + 1) * 17.3) * k; };
const pad = (n, l = 2) => String(Math.floor(n)).padStart(l, '0');
const JP = '"Yu Gothic UI","Yu Gothic","MS Gothic",sans-serif';
const FONT = { h: `Hud,${JP}`, m: `Term,Consolas,${JP}`, j: `"Yu Gothic",${JP}` };
function T(s, x, y, size, col, o = {}) { // y is the vertical centre
  c.font = `${o.w || 700} ${size}px ${FONT[o.f || 'h']}`;
  c.textAlign = o.a || 'left'; c.textBaseline = 'middle'; c.fillStyle = col;
  o.max ? c.fillText(s, x, y, o.max) : c.fillText(s, x, y);
}
const R = (x, y, w, h, col) => { c.fillStyle = col; c.fillRect(x, y, w, h); };
const B = (x, y, w, h, col, lw = 1) => { c.strokeStyle = col; c.lineWidth = lw; c.strokeRect(x, y, w, h); };
function poly(pts, close = true) { c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); if (close) c.closePath(); }
function clip(x, y, w, h, fn) { c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); fn(); c.restore(); }
function hatch(x, y, w, h, col, pitch, thick, off = 0) { // 45 degree stripes
  clip(x, y, w, h, () => {
    c.fillStyle = col; c.beginPath();
    for (let i = -h - pitch + (((off % pitch) + pitch) % pitch); i < w + pitch; i += pitch) {
      c.moveTo(x + i, y + h); c.lineTo(x + i + h, y); c.lineTo(x + i + h + thick, y); c.lineTo(x + i + thick, y + h); c.closePath();
    }
    c.fill();
  });
}
function A(a, fn) { if (a <= 0) return; const o = c.globalAlpha; c.globalAlpha = o * Math.min(1, a); fn(); c.globalAlpha = o; }
// Stepped flicker like the video: full, dimmed, gone.
function pulse(t, period, phase, off = .12, dim = .2) {
  const k = ((t / period + phase) % 1 + 1) % 1;
  return k < 1 - off - dim ? 1 : k < 1 - off ? .42 : 0;
}
function size(b, d = 1) {
  if (!(b > 0)) return '0B';
  const u = ['B', 'K', 'M', 'G', 'T']; let i = 0;
  while (b >= 1000 && i < 4) { b /= 1024; i++; }
  return (i < 2 || b >= 100 ? Math.round(b) : b.toFixed(d)) + u[i];
}
const rate = b => size(b) + '/s';
function chip(x, y, w, h, s, col, box = C.line, fs = h * .62) { B(x, y, w, h, box); T(s, x + w / 2, y + h / 2 + .5, fs, col, { a: 'center', max: w - 3 }); }

/* ---------- 1: RAM + memory ---------- */
const dig = [0, 1, 2, 3].map(i => ({ pos: 0, goal: 0, x: [34, 83, 191, 240][i] }));
let lastSpin = 0;
function odometer(t, dt, vals) {
  const spin = Math.floor(t / 9);
  dig.forEach((d, i) => {
    let delta = ((vals[i] - d.goal) % 10 + 10) % 10; if (delta > 5) delta -= 10;
    d.goal += delta;
    if (spin !== lastSpin) d.goal += 10; // periodic full roll, as in the video
    d.pos += (d.goal - d.pos) * (1 - Math.exp(-dt * (1.5 + i * .35)));
    if (Math.abs(d.goal - d.pos) < .004) d.pos = d.goal;
  });
  lastSpin = spin;
  clip(22, 27, 274, 70, () => dig.forEach(d => {
    const b = Math.floor(d.pos), f = d.pos - b;
    for (let k = -1; k <= 1; k++) T(String((((b + k) % 10) + 10) % 10), d.x + 22, 64 + (k - f) * 74, 78, C.t, { a: 'center', w: 800, max: 45 });
  }));
}
function folder(x, w, title, head, rows) {
  poly([[x, 100], [x + w, 100], [x + w, 297], [x + 19, 297], [x + 19, 242], [x, 226]]); c.fillStyle = C.fill; c.fill();
  R(x + w - 34, 97, 14, 6, C.ink); R(x + w - 30, 95, 6, 4, C.g);
  T(title, x + 5, 107, 8.5, C.ink, { w: 800 }); R(x + 4, 113, w - 8, .8, C.ink);
  T(head, x + 5, 121, 10.5, C.ink, { w: 800, max: w - 10 }); R(x + 4, 128, w - 8, .8, C.ink);
  rows.forEach((r, i) => {
    const y = 135.5 + i * 11.4, l = y > 222 ? x + 23 : x + 5;
    T(r[0], l, y, 9, C.ink, { f: 'm', w: 400, max: x + w - 40 - l });
    T(r[1], x + w - 4, y, 9, C.ink, { f: 'm', w: 400, a: 'right' });
    if (r[2] !== undefined) R(l, y + 4.6, (x + w - 4 - l) * clamp(r[2]), 1, 'rgba(6,40,27,.55)');
  });
}
function panelMemory(t, dt) {
  B(20, 18, 278, 282, C.t);
  const rp = S.ram.used / S.ram.total * 100, mp = S.mem.used / S.mem.limit * 100;
  const r = Math.min(99, Math.round(rp)), m = Math.min(99, Math.round(mp));
  odometer(t, dt, [Math.floor(r / 10), r % 10, Math.floor(m / 10), m % 10]);
  R(132, 28, 54, 68, C.bg); B(132.5, 28.5, 53, 67, C.line);
  T('記憶', 159, 42, 22, C.g, { f: 'j', a: 'center', max: 48 });
  T('◂RAM MEM▸', 159, 59, 8.5, C.t, { a: 'center', max: 49 });
  hatch(135, 67, 48, 26, C.g, 11, 6, t * 5);
  const top = S.top, big = top.length ? top[0].b : 1;
  folder(32, 124, 'RAM // PHYSICAL', `${size(S.ram.used)} / ${size(S.ram.total)}  ${Math.round(rp)}%`, top.slice(0, 14).map(p => [p.n, size(p.b), p.b / big]));
  const L = S.mem.limit;
  folder(163, 125, 'MEMORY // COMMIT', `${size(S.mem.used)} / ${size(L)}  ${Math.round(mp)}%`, [
    ['COMMITTED', size(S.mem.used), S.mem.used / L], ['LIMIT', size(L), 1], ['PEAK', size(S.mem.peak), S.mem.peak / L],
    ['HEADROOM', size(L - S.mem.used), 1 - S.mem.used / L], ['PAGED POOL', size(S.mem.paged)], ['NONPAGED', size(S.mem.nonpaged)],
    ['RAM FREE', size(S.ram.free), S.ram.free / S.ram.total], ['RAM CACHE', size(S.ram.cache), S.ram.cache / S.ram.total],
    ['PROCESSES', S.sys.procs], ['THREADS', S.sys.threads], ['HANDLES', S.sys.handles], ['UPTIME', uptime()]]);
}
const uptime = () => { const u = S.sys.uptime; return u >= 86400 ? `${Math.floor(u / 86400)}D ${pad(u / 3600 % 24)}:${pad(u / 60 % 60)}` : `${pad(u / 3600)}:${pad(u / 60 % 60)}`; };

/* ---------- 2: clock + CPU ---------- */
function panelCpu(t, dt) {
  const n = new Date(), load = ease('cpu', S.cpu.load, dt), g = C.g;
  R(340, 18, 20, 281, C.dark); hatch(340, 18, 20, 281, g, 12, 7, -t * 10);
  B(361.5, 18.5, 165, 32, g);
  [n.toLocaleDateString('en', { weekday: 'short' }).toUpperCase(), pad(n.getDate()), n.toLocaleDateString('en', { month: 'short' }).toUpperCase(), n.getFullYear()]
    .forEach((s, i) => chip(367 + i * 40.5, 25.5, 32, 18, String(s), C.t));
  B(531.5, 18.5, 88, 53, g);
  A(pulse(t, 2.6, 0, .25, .12), () => { T('処理', 564, 36, 27, C.t, { f: 'j', a: 'center' }); T('PROCESS', 564, 60, 12.5, g, { a: 'center', w: 800, max: 56 }); });
  hatch(596, 20, 22, 50, g, 13, 8, -t * 8);
  const hm = pad(n.getHours()) + ':' + pad(n.getMinutes());
  T(hm, 361, 79, 45, C.t, { w: 800, max: 112 }); T(':' + pad(n.getSeconds()), 474, 83.5, 34, C.t, { w: 800, max: 51 });
  T('現在時刻', 482, 62, 9.5, g, { f: 'j' });
  c.setLineDash([2, 2]); c.strokeStyle = C.line; c.lineWidth = 1; c.beginPath(); c.moveTo(362, 101); c.lineTo(526, 101); c.stroke(); c.setLineDash([]);
  B(531.5, 76.5, 88, 24, g); T(S.cpu.name.replace(/\(R\)|\(TM\)|w\/.*$|with .*$|@.*$/g, '').trim().toUpperCase(), 535, 83, 7, g, { max: 82 });
  T((S.cpu.mhz / 1000).toFixed(2) + ' GHZ', 535, 93, 11, C.t, { w: 800 }); for (let i = 0; i < 3; i++) R(594, 89 + i * 3, 22, 1, g);

  B(361.5, 105.5, 258, 76, g);
  T('負荷', 394, 122, 28, C.t, { f: 'j', a: 'center' }); T('CPU LOAD', 394, 144, 13, g, { a: 'center', w: 800, max: 58 });
  T('PROCESSOR UTILIZATION // ALL CORES', 428, 111.5, 5.5, g);
  A(pulse(t, 3.1, .3, .1, .15), () => T(load.toFixed(1) + '%', 428, 124, 15, C.t, { w: 800, max: 52 }));
  for (let i = 0; i < 12; i++) { const on = i < Math.round(load / 100 * 12); B(483.5 + i * 11.2, 120.5, 7, 7, g); if (on) R(485 + i * 11.2, 122, 4, 4, C.t); }
  [S.cpu.cores.length + 'T', S.sys.procs + 'P', 'MAX', Math.round(Math.max(...S.cpu.cores)) + '%', 'MIN', Math.round(Math.min(...S.cpu.cores)) + '%'].forEach((s, i) => chip(428 + i * 32, 135.5, 26, 15, s, C.t));
  c.fillStyle = g; const w = 135 * load / 100;
  for (let x = 0; x < 135; x += 3.4) { c.globalAlpha = x <= w ? 1 : .16; c.fillRect(365 + x, 155, 1.8, 23); } c.globalAlpha = 1;
  B(505.5, 154.5, 109, 23, g); c.fillStyle = C.line;
  for (let r = 0; r < 5; r++) for (let x = 0; x < 100;) { const k = Math.floor(t * 3) + r * 31 + x; const l = 6 + rnd(k) * 26; if (rnd(k + 5) > .25) c.fillRect(509 + x, 158 + r * 4, Math.min(l, 102 - x), 1.6); x += l + 3; }

  // One bar per physical pair on many-core chips, so bars keep the chunky look.
  B(361.5, 187.5, 258, 76, g);
  const src = S.cpu.cores, k = Math.max(1, Math.ceil(src.length / 8)), bars = [];
  for (let i = 0; i < src.length; i += k) { const a = src.slice(i, i + k); bars.push(a.reduce((p, q) => p + q, 0) / a.length); }
  const pitch = 180 / bars.length;
  bars.forEach((b, i) => {
    const v = clamp(ease('core' + i, b, dt, 5) / 100 + .012 * Math.sin(t * 5 + i * 2)), h = 3 + v * 60, x = 365 + i * pitch;
    R(x, 260 - h, pitch - 3.5, h, g); c.fillStyle = 'rgba(6,40,27,.55)'; for (let y = 256; y > 260 - h; y -= 4) c.fillRect(x, y, pitch - 3.5, 1);
    T(Math.round(b), x + (pitch - 3.5) / 2, 254 - h, 7.5, C.t, { a: 'center' });
  });
  B(548.5, 190.5, 67, 69, g); T('核心', 582, 206, 26, C.t, { f: 'j', a: 'center' }); T(load > 85 ? 'OVERLOAD' : 'CORES', 582, 226, 12.5, g, { a: 'center', w: 800, max: 60 });
  T(`${src.length} THREADS`, 582, 240, 8, g, { a: 'center' }); T(`${Math.round(S.cpu.mhz)} MHZ`, 582, 251, 8, g, { a: 'center' });

  hatch(361, 267, 88, 31, C.dim, 15, 2.5, -t * 6); hatch(361, 267, 88, 31, g, 15, 1.2, -t * 6);
  B(451.5, 267.5, 168, 31, g);
  [['PROC', S.sys.procs], ['THRD', S.sys.threads], ['HNDL', Math.round(S.sys.handles / 1000) + 'K'], ['UP', S.sys.uptime >= 86400 ? (S.sys.uptime / 86400).toFixed(1) + 'D' : (S.sys.uptime / 3600).toFixed(1) + 'H']].forEach((s, i) => {
    const x = 458 + i * 40.5; B(x, 272.5, 33, 21, C.line); T(s[0], x + 16.5, 277.5, 6.5, g, { a: 'center' }); T(String(s[1]), x + 16.5, 287, 10, C.t, { a: 'center', max: 30 });
  });
}

/* ---------- 3: storage ---------- */
const logBar = (v, max) => clamp(Math.log10(1 + v / 200) / Math.log10(1 + max / 200));
function panelStorage(t, dt) {
  B(661, 18, 280, 282, C.t);
  c.strokeStyle = C.grid; c.lineWidth = 1; c.setLineDash([1.5, 1.5]); c.beginPath();
  for (const x of [712, 734, 777, 799, 821, 865, 887, 911]) { c.moveTo(x, 20); c.lineTo(x, 298); }
  for (const y of [27, 71, 92, 158, 181, 224, 245]) { c.moveTo(664, y); c.lineTo(939, y); } c.stroke(); c.setLineDash([]);

  const P = 11, k = t % P, loop = Math.floor(t / P), d = S.disk.drives;
  const pick = i => d.length ? d[(d.length > 2 ? loop * 2 + i : i) % d.length] : { n: '--', total: 1, free: 1 };
  const row = v => { const u = v.total - v.free; return { v: u / v.total, a: `${Math.round(u / v.total * 100)}%`, l: v.n, s: `${size(v.free)} FREE / ${size(v.total)}` }; };
  const rows = [row(pick(0)), d.length > 1 ? row(pick(1)) : { v: S.disk.active / 100, a: Math.round(S.disk.active) + '%', l: 'ACTIVE', s: 'DISK ACTIVE TIME' },
    { v: logBar(S.disk.read, 5e9), a: size(S.disk.read), l: '読込', s: 'READ ' + rate(S.disk.read) }, { v: logBar(S.disk.write, 5e9), a: size(S.disk.write), l: '書込', s: 'WRITE ' + rate(S.disk.write) }];

  // Vertical katakana band behind the bars.
  const band = clamp((k - 1.2) * 2) * clamp((9.9 - k) * 3);
  A(band * .8, () => { R(761, 20, 79, 278, '#124a2c'); 'ストレージ'.split('').forEach((s, i) => A(clamp((k - 1.4 - i * .15) * 5), () => T(s === 'ー' ? '｜' : s, 800, 50 + i * 55, 44, '#0a2417', { f: 'j', a: 'center' }))); });

  B(666, 22, 65, 65, C.line); R(667, 23, 63, 45, C.dark);
  T('保存', 698.5, 39, 28, C.t, { f: 'j', a: 'center' }); T('STORAGE', 698.5, 60, 12.5, C.g, { a: 'center', w: 800, max: 59 });
  A(pulse(t, 4.3, .2), () => { R(668, 70, 61, 15, C.g); T(`ACTIVE ${Math.round(S.disk.active)}%`, 698.5, 78, 8.5, C.ink, { a: 'center', w: 800, max: 57 }); });

  rows.forEach((r, i) => {
    const y = 23 + i * 68.6, h = 64, start = .25 + (3 - i) * .28, end = 9.3 + ((i * 2 + loop) % 4) * .22;
    const grow = clamp((k - start) * 2.2); if (k < start || k > end) return;
    const al = k > 8.7 ? .38 : 1, v = ease('dsk' + i, r.v, dt, 3), full = clamp(v * 10, .35, 10) * (1 - Math.pow(1 - grow, 3));
    A(al, () => {
      for (let b = 0; b < Math.ceil(full); b++) {
        const x = 935 - (b + 1) * 20, last = b >= Math.floor(full);
        if (last || al < 1) { c.fillStyle = C.g; c.globalAlpha = al * .55; for (let s = 0; s < 17; s += 3) c.fillRect(x + s, y, 1.7, h); c.globalAlpha = al; }
        else { R(x, y, 17, h, C.g); c.fillStyle = 'rgba(6,40,27,.22)'; for (let s = 2; s < 17; s += 3) c.fillRect(x + s, y, .8, h); }
      }
    });
    A(al < 1 ? .7 : 1, () => {
      R(824, y + 15, 92, 36, '#0f4630'); B(824.5, y + 15.5, 91, 35, C.g);
      T(r.a, 829, y + 27, 18, C.t, { w: 800, max: 42 }); T(r.l, 896, y + 27, 13, C.t, { a: 'right', max: 23 });
      B(899.5, y + 20.5, 12, 12, C.g); if (Math.floor(t * 2 + i) % 2) R(902, y + 23, 7, 7, C.g);
      T(r.s, 829, y + 43, 7.6, C.t, { max: 83 });
    });
  });
  if (k < .5 || k > 9.9) { const y = 173 + (loop % 2) * 70; R(892, y, 19, 19, C.dim); B(892, y, 19, 19, C.g); }
  // Persistent micro readout: storage stays readable during the blank phase.
  d.slice(0, 4).forEach((v, i) => { T(`${v.n} ${Math.round((1 - v.free / v.total) * 100)}%`, 667, 102 + i * 13, 9, C.g, { f: 'm', w: 400 }); });
  T('R ' + size(S.disk.read), 667, 168, 9, C.g, { f: 'm', w: 400 }); T('W ' + size(S.disk.write), 667, 181, 9, C.g, { f: 'm', w: 400 });
}

/* ---------- 4: network ---------- */
const mix = (a, b, k) => { const p = s => [1, 3, 5].map(i => parseInt(s.substr(i, 2), 16)); const x = p(a), y = p(b); return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * k)).join()})`; };
const CELLS = Array.from({ length: 21 }, (_, i) => i < 10 ? mix('#33f0ae', '#8edc2a', i / 10) : mix('#8edc2a', '#d2b81c', (i - 10) / 10));
function panelNetwork(t, dt) {
  const N = S.net; B(982, 18, 278, 282, C.t); R(1228, 5, 26, 1, C.t); R(1228, 8, 26, 1, C.t); R(1228, 11, 26, 1, C.t);
  const ty = (t + 4) % 14, chars = Math.floor(ty * 6); // typed-on heading
  T('通信'.slice(0, chars), 988, 37, 29, C.t, { f: 'j' }); T('NETWORK'.slice(0, Math.max(0, chars - 2)), 988, 61, 12.5, C.g, { w: 800, max: 62 });
  const link = N.link > 0 ? (N.link >= 1e9 ? (N.link / 1e9).toFixed(1) + ' GBPS' : Math.round(N.link / 1e6) + ' MBPS') : 'NO LINK';
  T('INTERFACE TRAFFIC MONITOR // LIVE', 1055, 26, 5.5, C.g); A(pulse(t, 3.7, .1), () => T(N.nic.toUpperCase(), 1055, 41, 13, C.y, { w: 800, max: 62 }));
  [['RX ' + size(N.totalDown), 1125], [link, 1193]].forEach((p, i) => { const a = pulse(t, 5, i * .08); R(p[1], 33, 57, 16, a === 1 ? C.g : C.dim); A(a, () => T(p[0], p[1] + 28.5, 41.5, 9, C.ink, { a: 'center', w: 800, max: 53 })); });
  const cols = [['DOWN', rate(N.down), logBar(N.down, 125e6)], ['UP', rate(N.up), logBar(N.up, 125e6)], ['PING', N.ping < 0 ? '--' : N.ping + ' MS', N.ping < 0 ? 0 : clamp(N.ping / 200)], ['CONN', String(N.tcp), clamp(N.tcp / 300)]];
  ['DL', size(N.down), 'UL', size(N.up), 'MS', N.ping < 0 ? '--' : N.ping].forEach((s, i) => { R(1055 + i * 34.3, 53, 27, 15, '#1a0d0a'); chip(1055 + i * 34.3, 53, 27, 15, String(s), i % 2 ? C.yb : C.y); });
  cols.forEach((q, i) => {
    const x = 986 + i * 68.6, v = ease('net' + i, q[2], dt, 2.5) * 11 + .35 * Math.sin(t * 1.3 + i * 1.9);
    for (let r = 0; r < 11; r++) {
      const lvl = clamp(v - (10 - r) + (r === 10 ? 1 : 0)), y = 74.5 + r * 20.3;
      R(x, y, 65, 18, CELLS[Math.round(lvl * 20)]);
    }
    c.fillStyle = 'rgba(20,40,10,.20)'; for (let s = 1; s < 65; s += 3) c.fillRect(x + s, 74.5, .9, 221);
    c.fillStyle = C.bg; for (let r = 0; r < 11; r++) c.fillRect(x, 92.5 + r * 20.3, 65, 2.3);
    T(q[1], x + 32.5, 267, 13, '#1a1204', { a: 'center', w: 800, max: 61 }); T(q[0], x + 32.5, 287, 13, '#1a1204', { a: 'center', w: 800 });
  });
}

/* ---------- strip: news ticker ---------- */
let tick = { x: 0, i: 0 }, hits = []; // hits: where each headline is on screen right now
function headline(i) { return news.length ? news[((i % news.length) + news.length) % news.length] : { source: 'NEWS', title: 'WAITING FOR GLOBAL NEWS FEED', time: 0 }; }
const widths = new Map();
function width(s, font) { const k = font + s; let w = widths.get(k); if (w === undefined) { if (widths.size > 400) widths.clear(); c.font = font; w = c.measureText(s).width; widths.set(k, w); } return w; }
function strip(t, dt) {
  const a = pulse(t, 2.9, 0, .28, .2);
  A(a, () => clip(18, 330, 1244, 60, () => {
    c.fillStyle = C.lime; c.beginPath();
    for (let i = -1; i < 13; i++) for (const dir of [1, -1]) {
      const x = 78 + i * 102.3, y0 = dir > 0 ? 331 : 388, y1 = dir > 0 ? 347 : 372; // chevrons mirrored around the ticker
      for (const s of [-1, 1]) for (const o of [6, 22, 38]) { const l = 18; c.moveTo(x + s * o, y1); c.lineTo(x + s * (o + 9), y1); c.lineTo(x + s * (o + 9 + l * .8), y0); c.lineTo(x + s * (o + l * .8), y0); c.closePath(); }
    }
    c.fill();
  }));
  A(a < 1 ? .8 : .95, () => { for (let i = 0; i < 12; i++) { const x = 27 + i * 102.3; for (const y of [339, 380]) { R(x - 17, y - 5, 34, 10, C.bg); T(i % 2 ? 'WORLD' : 'NEWS', x, y + .5, 7.5, C.lime, { a: 'center' }); } } });
  R(18, 349, 1244, 1, C.g); R(18, 369, 1244, 1, C.g);
  tick.x -= dt * 48; hits = [];
  clip(18, 350, 1244, 19, () => {
    let x = tick.x + 18, i = tick.i;
    for (let n = 0; n < 40 && x < 1262; n++, i++) {
      const h = headline(i), s = h.title.toUpperCase(), f = `700 13px ${FONT.h}`, f2 = `800 11px ${FONT.h}`;
      const w2 = width(h.source, f2) + 12, w = w2 + 8 + width(s, f) + 46;
      if (x + w < 18) { tick.x += w; tick.i++; x += w; continue; }
      hits.push({ x0: x, x1: x + w, h });
      R(x, 352.5, w2, 14, C.g); T(h.source, x + 6, 360, 11, C.ink, { w: 800 }); T(s, x + w2 + 8, 360, 13, C.t);
      const e = x + w - 32; for (let k = 0; k < 3; k++) { poly([[e + k * 7, 365], [e + 4 + k * 7, 365], [e + 9 + k * 7, 354], [e + 5 + k * 7, 354]]); c.fillStyle = C.lime; c.fill(); }
      x += w;
    }
  });
}
// Desktop click, in physical pixels of the wallpaper.
function onClick(px, py) {
  const d = window.devicePixelRatio || 1;
  if (intro || Panel.click(px / d, py / d)) return;
  const x = px / (scale[0] * squeeze), y = (py - scale[2]) / scale[1];
  if (y < 330 || y > 390 || !news.length) return;
  const hit = hits.find(q => x >= q.x0 && x < q.x1);
  if (hit) { Panel.toggle(hit.h); burstEnd = clock + 3.4; }
}

/* ---------- globe ---------- */
function sphere(cx, cy, r, rot, col, lw, nLon, nLat, tilt) {
  c.strokeStyle = col; c.lineWidth = lw; c.beginPath();
  const st = Math.sin(tilt), ct = Math.cos(tilt);
  const pt = (la, lo) => { const x = Math.cos(la) * Math.sin(lo), y = Math.sin(la), z = Math.cos(la) * Math.cos(lo); return [cx + r * x, cy - r * (y * ct - z * st), y * st + z * ct]; };
  const run = f => { let pen = false; for (let i = 0; i <= 36; i++) { const p = f(i / 36); if (p[2] < -.02) { pen = false; continue; } pen ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]); pen = true; } };
  for (let i = 0; i < nLon; i++) { const lo = i / nLon * Math.PI * 2 + rot; run(k => pt((k - .5) * Math.PI, lo)); }
  for (let i = 1; i < nLat; i++) { const la = (i / nLat - .5) * Math.PI; run(k => pt(la, k * Math.PI * 2)); }
  c.stroke(); c.beginPath(); c.arc(cx, cy, r, 0, 7); c.stroke();
}
const NEWS_T = 11; // seconds per featured headline
const featured = t => headline(Math.floor(t / NEWS_T));
const age = h => { if (!h.time) return 'LIVE'; const m = Math.max(0, (Date.now() - h.time) / 6e4); return m < 60 ? `${Math.floor(m)} MIN AGO` : m < 2880 ? `${Math.floor(m / 60)} H AGO` : `${Math.floor(m / 1440)} D AGO`; };
function wrap(s, max, font, lines) {
  const out = ['']; for (const w of s.split(' ')) { const l = out[out.length - 1], n = l ? l + ' ' + w : w; if (width(n, font) <= max || !l) out[out.length - 1] = n; else out.push(w); }
  if (out.length > lines) { out.length = lines; out[lines - 1] += ' …'; } return out;
}
function panelGlobe(t) {
  const h = featured(t);
  sphere(198, 571, 119, t * .09, C.y, 1, 24, 14, .22);
  const a = pulse(t, 2.9, .05, .3, .22);
  [[58, 'GLOBAL NEWS'], [263, h.source]].forEach(p => { const q = pulse(t, 2.9, .15, .22, .25); if (q) { R(p[0], 431, 77, 24, q === 1 ? C.g : C.dim); T(p[1], p[0] + 38.5, 443.5, 11, C.ink, { a: 'center', w: 800, max: 71 }); } });
  A(a, () => clip(37, 538, 320, 65, () => {
    c.fillStyle = C.lime; c.beginPath();
    for (let i = 0; i < 5; i++) for (const s of [-1, 1]) { const o = 6 + i * 46 - (t * 9 % 46); c.moveTo(197 + s * o, 538); c.lineTo(197 + s * (o + 25), 538); c.lineTo(197 + s * (o + 67), 603); c.lineTo(197 + s * (o + 42), 603); c.closePath(); }
    c.fill();
  }));
  R(37, 510, 320, 13, C.lime); R(37, 618, 320, 13, C.lime);
  R(101, 551, 197, 39, C.bg);
  const k = (t * .55) % 1, o = k < .6 ? 0 : 5 * Math.sin((k - .6) / .4 * Math.PI);
  c.strokeStyle = C.t; c.lineWidth = 3; c.beginPath(); c.moveTo(108 - o, 552); c.lineTo(102 - o, 552); c.lineTo(102 - o, 589); c.lineTo(108 - o, 589); c.moveTo(291 + o, 552); c.lineTo(297 + o, 552); c.lineTo(297 + o, 589); c.lineTo(291 + o, 589); c.stroke();
  A(pulse(t, 2.3, .4, .06, .14), () => { T('世界ニュース', 199.5, 563, 17, C.yb, { f: 'j', a: 'center' }); T(age(h), 199.5, 581, 11, C.lime, { a: 'center' }); });
  clip(37, 633, 320, 26, () => {
    const s = `${h.title.toUpperCase()}   ///   `, w = width(s, `800 18px ${FONT.h}`), x = 37 - (t * 38) % w;
    for (let q = x; q < 357; q += w) { c.lineWidth = 4; c.lineJoin = 'round'; c.font = `800 18px ${FONT.h}`; c.textAlign = 'left'; c.textBaseline = 'middle'; c.strokeStyle = C.bg; c.strokeText(s, q, 647); T(s, q, 647, 18, C.t, { w: 800 }); }
  });
}

/* ---------- radar: system overview + typed headline ---------- */
function panelRadar(t, dt) {
  clip(388, 422, 505, 282, () => {
    c.strokeStyle = C.line; c.lineWidth = .9; c.beginPath();
    for (let r = 390; r < 700; r += 27) { c.moveTo(643 + r * Math.cos(-2.4), 1090 + r * Math.sin(-2.4)); c.arc(643, 1090, r, -2.4, -.74); }
    for (let i = -4; i <= 4; i++) { const a = -Math.PI / 2 + i * .15; c.moveTo(643 + 380 * Math.cos(a), 1090 + 380 * Math.sin(a)); c.lineTo(643 + 760 * Math.cos(a), 1090 + 760 * Math.sin(a)); } c.stroke();
    // Curtain of vertical lines that sweeps across.
    const sx = 388 + (t * 42) % 640 - 70; c.fillStyle = C.g;
    for (let i = 0; i < 34; i++) { c.globalAlpha = .28 * Math.sin(i / 34 * Math.PI) * glide(i, t * 2.2); c.fillRect(sx + i * 3.4, 422, 1.3, 282); } c.globalAlpha = 1;
    // Data packets: more of them when the network is busy.
    const n = ease('packets', 5 + 6 * logBar(S.net.down + S.net.up, 125e6), dt, .8);
    for (let i = 0; i < Math.ceil(n); i++) {
      const sp = 26 + rnd(i) * 40, x = 380 + ((t * sp + rnd(i + 9) * 620) % 540), y = 505 + rnd(i + 3) * 130 - 26 * Math.sin((x - 388) / 505 * Math.PI), s = i % 3 === 0 ? 15 : 8;
      // Fade at both edges and with the packet count, so nothing pops in or out.
      const a = clamp((x - 384) / 50) * clamp((890 - x) / 50) * clamp(n - i) * (.6 + .4 * glide(i * 7, t * 1.1)); if (a <= .01) continue;
      const col = i % 3 ? '43,240,154' : '90,240,224', tail = 20 + sp * .7, g = c.createLinearGradient(x - tail, 0, x, 0);
      g.addColorStop(0, `rgba(${col},0)`); g.addColorStop(1, `rgba(${col},.55)`);
      c.globalAlpha = a; c.fillStyle = g; c.fillRect(x - tail, y + s * .4 - .7, tail, 1.4);
      c.fillStyle = `rgb(${col})`; for (let q = 0; q < s; q += 3.4) c.fillRect(x + q, y, 2.4, s * .8); c.globalAlpha = 1;
    }
  });
  B(389.5, 423.5, 502, 279, C.g, 3); B(393.5, 427.5, 494, 271, C.dim);
  R(600, 519, 86, 92, 'rgba(30,16,31,.45)'); sphere(643, 565, 46, -t * .5, C.g, 1, 16, 10, .18);

  // Terminal: types the featured headline.
  const h = featured(t), k = t % NEWS_T, f = `700 16px ${FONT.h}`, lines = wrap(h.title.toUpperCase(), 460, f, 3);
  let left = Math.floor(k * 34);
  R(398, 432, 487, 18 + lines.length * 19, 'rgba(24,12,25,.82)');
  T(`c:/world_news.feed  >  ${h.source}  >  ${age(h)}`, 404, 441, 9.5, C.g, { f: 'm', w: 400 });
  lines.forEach((l, i) => { const s = l.slice(0, Math.max(0, left)); const typing = left >= 0 && left < l.length; T(s + (typing || (i === lines.length - 1 && left >= l.length && Math.floor(t * 3) % 2) ? '_' : ''), 404, 459 + i * 19, 16, C.t); left -= l.length; });

  const cpu = S.cpu.load, ram = S.ram.used / S.ram.total * 100, mem = S.mem.used / S.mem.limit * 100, net = logBar(S.net.down + S.net.up, 125e6) * 100;
  const cd = S.disk.drives[0], dsk = cd ? (1 - cd.free / cd.total) * 100 : S.disk.active;
  R(755, 521, 131, 124, 'rgba(24,12,25,.6)');
  [['CPU', cpu], ['RAM', ram], ['MEM', mem], ['DSK', dsk], ['NET', net]].forEach((b, i) => {
    const x = 760 + i * 25.6, v = ease('ov' + i, b[1], dt, 4) / 100 * 7;
    for (let q = 0; q < 7; q++) {
      const y = 620 - q * 13.6, l = clamp(v - q + (q ? 0 : .3));
      if (l > .15) { R(x, y, 18, 12, C.g); c.fillStyle = 'rgba(6,40,27,.4)'; for (let s = 3.4; s < 18; s += 4) c.fillRect(x + s, y, 1.2, 12); }
      else { R(x + 5, y + 5, 8, 2.4, C.dim); R(x + 7, y + 5, 3, 2.4, C.g); }
    }
    T(b[0], x + 9, 638.5, 8.5, C.t, { a: 'center' }); T(Math.round(b[1]), x + 9, 529, 9.5, C.t, { a: 'center' });
  });

  // Striped gauge: total CPU load.
  const gh = 92 * clamp(sm.cpu / 100 || 0, .03); R(400, 506, 25, 92, C.bg); B(400.5, 505.5, 24, 92, C.line); R(402, 597 - gh, 21, gh, C.g); clip(402, 597 - gh, 21, gh, () => hatch(402, 500, 21, 97, C.bg, 17, 5, t * 8));
  R(400, 599, 81, 100, C.dark); B(400.5, 599.5, 80, 99, C.line);
  T('総合', 440, 617, 32, C.t, { f: 'j', a: 'center' }); T('SYSTEM', 440, 641, 14, C.g, { a: 'center', w: 800 });
  hatch(404, 653, 73, 42, C.g, 18, 11, t * 7);
  for (let y = 0; y < 14; y++) R(487, 654 + y * 3.2, 33 * (.55 + .45 * rnd(y + Math.floor(t * 4))), 1.7, C.line);
  const bat = S.sys.battery; B(524.5, 667.5, 74, 31, C.line); T('電源', 541, 678, 14, C.t, { f: 'j', a: 'center' }); T(S.sys.ac ? 'AC' : 'BATT', 541, 691, 8, C.g, { a: 'center' }); T(bat < 0 ? 'AC' : bat + '%', 577, 683.5, 15, C.t, { a: 'center', w: 800, max: 36 });
  R(615, 647, 267, 52, C.bg); hatch(616, 648, 265, 50, C.dark, 14, 1.5, t * 5); B(615.5, 646.5, 267, 52, C.g);
  [['CPU', Math.round(cpu) + '%'], ['RAM', Math.round(ram) + '%'], [cd ? 'DISK ' + cd.n : 'DISK', Math.round(dsk) + '%'], ['NET DL', size(S.net.down)]].forEach((p, i) => { const x = 624 + i * 64.5; R(x, 653, 55, 39, C.bg); B(x, 653, 55, 39, C.g); T(p[0], x + 27.5, 662, 8.5, C.g, { a: 'center' }); T(p[1], x + 27.5, 679.5, 17, C.t, { a: 'center', w: 800, max: 51 }); });
}

/* ---------- hexagon cluster ---------- */
const HEX = [ // outline, pill position, thick accent segment
  { p: [[948, 422], [1027, 422], [1047, 447], [1047, 476], [948, 476]], l: [955, 428], e: [4, 0, 1] },
  { p: [[1031, 418], [1085, 418], [1111, 440], [1111, 491], [1072, 491], [1051, 470], [1051, 445]], l: [1058, 432], e: [1, 2, 3], w: 44 },
  { p: [[948, 481], [1032, 481], [1048, 497], [1048, 531], [968, 531], [948, 511]], l: [955, 486], e: [2, 3, 4] },
  { p: [[1052, 496], [1132, 496], [1157, 520], [1152, 551], [1074, 551], [1052, 533]], l: [1058, 501], e: [5, 0, 1] },
  { p: [[1142, 467], [1220, 467], [1235, 482], [1235, 533], [1217, 517], [1159, 517], [1142, 502]], l: [1149, 473], e: [0, 1, 2, 3] },
  { p: [[1161, 522], [1215, 522], [1235, 539], [1235, 584], [1181, 584], [1161, 563]], l: [1166, 527], e: [1, 2] },
  { p: [[948, 536], [1050, 536], [1068, 553], [1068, 584], [966, 584], [948, 567]], l: [955, 541], e: [3, 4, 5] },
  { p: [[948, 579], [968, 590], [997, 590], [1013, 609], [1013, 641], [968, 641], [948, 622]], grid: 1, e: [1, 2, 3] },
  { p: [[948, 627], [968, 646], [1022, 646], [1043, 668], [1043, 697], [958, 697], [948, 686]], l: [958, 652], e: [5, 6], w: 60 },
  { p: [[1181, 589], [1235, 589], [1220, 603], [1220, 680], [1200, 696], [1159, 696], [1159, 609]], vert: 1, e: [3, 4, 5] }];
function panelHex(t, dt) {
  const N = S.net, D = S.disk, vals = [['PROCESSES', S.sys.procs], ['THREAD', S.sys.threads], ['HANDLES', S.sys.handles.toLocaleString('en')], ['CPU CLOCK', (S.cpu.mhz / 1000).toFixed(2) + 'G'],
    ['DISK IO', size(D.read + D.write)], ['TCP CONN', N.tcp], ['TOTAL DOWN / UP', `${size(N.totalDown)} / ${size(N.totalUp)}`], null, ['UPTIME', uptime()], null];
  const layer = (dx, dy, main, phase, period) => HEX.forEach((h, i) => {
    const a = pulse(t, period, phase + (h.p[0][0] > 1130 ? .18 : 0) + (i % 3) * .035, .2, .22); if (!a) return;
    A(a, () => {
      c.save(); c.translate(dx, dy); poly(h.p); c.strokeStyle = main; c.lineWidth = 1.2; c.stroke();
      const s = h.e.map(k => h.p[k]), f = s[0], g = s[1], z = s[s.length - 1], y = s[s.length - 2], m = (u, v, k) => [u[0] + (v[0] - u[0]) * k, u[1] + (v[1] - u[1]) * k];
      const q = s.length > 2 ? [m(f, g, .45), ...s.slice(1, -1), m(y, z, .55)] : [f, z];
      poly(q, false); c.lineWidth = 4.5; c.lineJoin = 'miter'; c.stroke(); c.restore();
    });
  });
  layer(-10, -4, C.t, 0, 6.2); layer(0, 0, C.yb, .37, 4.9);
  HEX.forEach((h, i) => {
    const v = vals[i], on = pulse(t, 5.3, i * .07, .1, .25), col = Math.floor(t / 5.3 + i * .07) % 2 ? C.g : C.yb;
    if (v) {
      const [x, y] = h.l, w = h.w || (i === 6 ? 84 : 62); R(x, y, w, 13, on === 1 ? col : C.dim); T(v[0], x + w / 2, y + 7, 8.6, C.ink, { a: 'center', w: 800, max: w - 5 });
      T(String(v[1]), x + 1, y + 26, i === 6 ? 13 : 17, C.t, { w: 800, max: i === 6 ? 104 : w + 10 });
    }
    if (h.grid) { const load = Math.round((sm.cpu || 0) / 100 * 24); for (let k = 0; k < 24; k++) { const X = 965 + (k % 6) * 7.4, Y = 631 - Math.floor(k / 6) * 8; R(X, Y - 2, 5.4, 5, k < load ? C.yb : C.dark); } }
    if (h.vert) {
      T('RAM', 1190, 607, 11, C.t, { a: 'center', w: 800 }); const r = ease('hexram', S.ram.used / S.ram.total, dt, 3), hh = 62;
      T(Math.round(r * 100) + '%', 1190, 621, 13, C.yb, { a: 'center', w: 800 });
      R(1176, 631, 16, hh, C.dark); R(1176, 631 + hh * (1 - r), 16, hh * r, on === 1 ? col : C.dim);
      for (let k = 0; k < 16; k++) R(1164, 631 + k * 4, k % 4 ? 5 : 9, 1.4, C.line);
    }
  });
}

/* ---------- background + frame ---------- */
function backdrop(t) {
  R(0, -60, W, H + 120, C.bg);
  c.strokeStyle = '#2c1a2d'; c.lineWidth = 1; c.beginPath(); for (let x = 97; x < W; x += 137) { c.moveTo(x, -60); c.lineTo(x, H + 60); } for (let y = 13; y < H; y += 104) { c.moveTo(0, y); c.lineTo(W, y); } c.stroke();
  // Jittering vertical edges.
  c.strokeStyle = C.g; c.lineWidth = 1; const q = Math.floor(t * 10);
  for (const x of [14, 1265]) { c.beginPath(); for (let y = -60; y < H + 60; y += 9) c.lineTo(x + (rnd(y + q) > .8 ? (rnd(y * 3 + q) - .5) * 5 : 0), y); c.stroke(); }
  // Dashes drifting between panels; each one fades in, glides, then fades out.
  c.fillStyle = C.g;
  for (let r = 0; r < 7; r++) {
    const y = [308, 315, 398, 405, 412, 260, 600][r];
    for (let i = 0; i < 12; i++) {
      const id = r * 50 + i, life = t / (4 + rnd(id) * 4) + rnd(id + 7), n = Math.floor(life), k = life - n;
      c.globalAlpha = .6 * Math.sin(k * Math.PI);
      c.fillRect(20 + rnd(id * 3 + n * 13) * 1200 + k * (rnd(id + 3) - .3) * 70, y + rnd(id) * 3, 1.5 + rnd(id + 1) * (r % 2 ? 26 : 5), 1);
    }
  } c.globalAlpha = 1;
}
function boot(t) { T('INITIALIZING SENSORS' + '.'.repeat(Math.floor(t * 3) % 4), 640, 360, 26, C.g, { a: 'center', w: 800 }); }

/* ---------- intro: loading + welcome ---------- */
// Plays on page load and on every 'welcome' message. Its own clock stops while paused, so it is never missed behind a window.
const LOAD_T = 2.6, WELCOME_T = 3, OPEN_T = .8;
let intro = { t: 0, p: 0, at: -1 }; // at: moment loading finished
const startIntro = () => { intro = { t: 0, p: 0, at: -1 }; };
function introRing(t, x, y, r, p) {
  c.lineWidth = 1; c.strokeStyle = C.dark; c.beginPath(); c.arc(x, y, r, 0, 7); c.stroke();
  c.lineWidth = 7; c.strokeStyle = C.g; c.beginPath(); c.arc(x, y, r - 9, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2); c.stroke();
  c.lineWidth = 2; c.strokeStyle = C.t;
  for (let i = 0; i < 3; i++) { const a = t * 1.6 + i * 2.094; c.beginPath(); c.arc(x, y, r + 6, a, a + 1.1); c.stroke(); }
  c.strokeStyle = C.yb; for (let i = 0; i < 2; i++) { const a = -t * 2.3 + i * Math.PI; c.beginPath(); c.arc(x, y, r - 20, a, a + .7); c.stroke(); }
}
function introLoading(t) {
  const p = intro.p, wait = 'WAITING';
  introRing(t, 640, 235, 72, p);
  T(Math.floor(p * 100) + '%', 640, 236, 34, C.t, { a: 'center', w: 800 });
  T('起動中', 640, 340, 24, C.t, { f: 'j', a: 'center' });
  T('SYSTEM LOADING' + '.'.repeat(Math.floor(t * 4) % 4).padEnd(3, ' '), 640, 366, 16, C.g, { a: 'center', w: 800 });
  B(400.5, 388.5, 479, 20, C.g);
  for (let i = 0; i < 47; i++) R(405 + i * 10.06, 393, 7.4, 11, i < p * 47 ? C.g : C.dark);
  const rows = [
    ['HUD CORE', post ? 'WEBGL2' : 'CANVAS 2D'],
    ['PROCESSOR', S ? S.cpu.cores.length + ' THREADS' : wait],
    ['PHYSICAL MEMORY', S ? size(S.ram.total) : wait],
    ['STORAGE', S ? S.disk.drives.length + ' DRIVES' : wait],
    ['NETWORK', S ? S.net.tcp + ' CONNECTIONS' : wait],
    ['OPERATOR', cfg.callsign]];
  rows.forEach((r, i) => {
    if (p < (i + .4) / rows.length) return;
    const y = 430 + i * 19;
    T('> ' + r[0] + ' ' + '.'.repeat(40 - r[0].length), 402, y, 13, C.g, { f: 'm', w: 400, max: 340 });
    T(String(r[1]), 878, y, 13, r[1] === wait ? C.yb : C.t, { f: 'm', w: 400, a: 'right' });
  });
}
function introWelcome(t, k) { // k: seconds since loading finished
  const s = String(cfg.callsign).toUpperCase(), n = s.length, slot = Math.min(112, 860 / n), x0 = 640 - n * slot / 2;
  const w = clamp(k / .35), half = (n * slot / 2 + 40) * w * w * (3 - 2 * w);
  T('ようこそ', 640, 212, 26, C.t, { f: 'j', a: 'center' });
  T('W E L C O M E', 640, 252, 34, C.g, { a: 'center', w: 800 });
  R(640 - half, 281, half * 2, 1.5, C.g); R(640 - half, 429, half * 2, 1.5, C.g);
  for (const d of [-1, 1]) { R(640 + d * half - 3, 276, 6, 11, C.yb); R(640 + d * half - 3, 424, 6, 11, C.yb); }
  const glyphs = 'ABCDEFGHJKLMNPRSTUVXYZ0123456789#/';
  for (let i = 0; i < n; i++) { // letters scramble, then lock from left to right
    const lock = .45 + i * .14; if (k < i * .05) continue;
    const done = k >= lock, ch = done ? s[i] : glyphs[Math.floor(rnd(i * 9 + Math.floor(t * 22)) * glyphs.length)];
    T(ch, x0 + (i + .5) * slot, 358, slot * 1.12, done ? (k - lock < .1 ? '#e8fff6' : C.t) : C.dim, { a: 'center', w: 800, max: slot * .92 });
  }
  if (k > .45 + n * .14) {
    const d = new Date();
    A(pulse(k, 1.1, .1, .1, .15), () => T('ACCESS GRANTED // ALL SYSTEMS ONLINE', 640, 455, 15, C.g, { a: 'center', w: 800 }));
    T(`${d.toLocaleDateString('en', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }).toUpperCase()}  ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`, 640, 480, 13, C.t, { f: 'm', w: 400, a: 'center' });
  }
}
// Draws the intro on top of whatever is on the canvas. The last phase opens like a shutter.
function drawIntro(t, dt) {
  intro.t += dt;
  if (intro.at < 0) {
    // Real sensor data completes the bar. After 8 s continue without it.
    const goal = S || intro.t > 8 ? 1 : .8;
    intro.p = Math.min(goal, intro.p + dt / LOAD_T * (.45 + 1.1 * glide(5, intro.t * 3)));
    if (intro.p >= 1) { intro.at = intro.t; burstEnd = t + .35; }
  }
  const k = intro.at < 0 ? -1 : intro.t - intro.at, q = clamp((k - WELCOME_T) / OPEN_T), open = q * q * (3 - 2 * q) * 430;
  if (q >= 1) { intro = null; return; }
  for (const d of [-1, 1]) {
    clip(0, d < 0 ? -70 - open : 360 + open, W, 430, () => {
      c.translate(0, d * open); backdrop(t);
      if (k < 0) introLoading(t); else introWelcome(t, k);
    });
    if (open) R(0, 360 + d * open - 1, W, 2, C.t);
  }
}

/* ---------- main loop ---------- */
let post = null, plain = null, scale = [1, 1, 0];
try { post = createPost(view); } catch (e) { log('shader: ' + e.message); }
if (!post) plain = view.getContext('2d');
view.addEventListener('webglcontextlost', e => { e.preventDefault(); log('gl context lost'); setTimeout(() => location.reload(), 1000); });
function resize() {
  const d = window.devicePixelRatio || 1;
  view.width = buf.width = Math.max(1, Math.round(innerWidth * d)); view.height = buf.height = Math.max(1, Math.round(innerHeight * d));
  // Fit the HUD above the taskbar.
  const k = buf.height / (area.height || buf.height), top = area.top * k, h = buf.height - top - area.bottom * k;
  scale = [buf.width / W, h / H, top];
  Panel.layout(h / H / d, top / d, area.bottom * k / d);
}
addEventListener('resize', resize);
let squeeze = 1, last = 0, clock = 0, nextBurst = 4, burstEnd = 0, seed = 0, frames = 0, prevRaf = 0, period = 1000 / 60, skip = 0;
function frame(now) {
  if (paused) return;
  requestAnimationFrame(frame);
  // Draw on every Nth display refresh: even spacing, no judder on fast monitors.
  const gap = now - prevRaf; prevRaf = now; if (gap > 2 && gap < 40) period += (gap - period) * .05;
  const every = Math.max(1, Math.round(1000 / ((S && !S.sys.ac ? cfg.fpsOnBattery : cfg.fps) || 60) / period));
  if (++skip < every) return;
  skip = 0;
  const dt = last ? Math.min(.1, (now - last) / 1000) : 0; last = now; clock += dt; frames++;
  const t = clock + 3;
  squeeze = Panel.step(dt); // 1: full width, .75: news panel open
  c.setTransform(scale[0] * squeeze, 0, 0, scale[1], 0, scale[2]); c.globalAlpha = 1;
  const covered = intro && (intro.at < 0 || intro.t - intro.at < WELCOME_T); // panels are fully hidden
  if (!covered) backdrop(t);
  if (covered) { /* drawIntro paints everything */ }
  else if (S) { panelMemory(t, dt); panelCpu(t, dt); panelStorage(t, dt); panelNetwork(t, dt); strip(t, dt); panelGlobe(t); panelRadar(t, dt); panelHex(t, dt); }
  else boot(t);
  if (intro) drawIntro(t, dt);
  if (t > nextBurst) { burstEnd = t + .25 + Math.random() * .45; nextBurst = t + 4 + Math.random() * 5; }
  if (t < burstEnd) seed = Math.floor(t * 14) % 97;
  if (post) post.render(buf, t, cfg.glitch, t < burstEnd ? 1 : 0, seed); else plain.drawImage(buf, 0, 0);
}

if (!hosted) { // Demo data when the page is opened in a normal browser.
  const G = 2 ** 30; news = [{ source: 'DEMO', title: 'Sample headline shown only outside the wallpaper host', time: Date.now() }];
  const f = () => { const r = Math.random; S = { cpu: { load: 20 + r() * 30, cores: Array.from({ length: 16 }, () => r() * 80), mhz: 4200, name: 'DEMO CPU' }, ram: { total: 32 * G, used: 18 * G, free: 14 * G, cache: 6 * G }, mem: { used: 24 * G, limit: 40 * G, peak: 30 * G, paged: G, nonpaged: G }, disk: { drives: [{ n: 'C:', total: 700 * G, free: 60 * G }], read: r() * 1e8, write: r() * 1e7, active: 12 }, net: { down: r() * 1e7, up: r() * 1e6, totalDown: G, totalUp: G / 9, ping: 20, tcp: 90, nic: 'DEMO', link: 1e9 }, sys: { procs: 300, threads: 4000, handles: 150000, uptime: 90000, ac: true, battery: 80 }, top: [{ n: 'demo', b: G }] }; }; f(); setInterval(f, 1000);
}
resize();
Promise.all([document.fonts.load('800 20px Hud'), document.fonts.load('20px Term')]).catch(e => log('fonts: ' + e)).then(() => requestAnimationFrame(frame));
