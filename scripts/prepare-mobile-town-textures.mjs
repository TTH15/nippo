// 街の質感画像を手続きで作り、zlib+base64のJSONへ格納する。外部素材・写真は使わない。
// 実行: node scripts/prepare-mobile-town-textures.mjs（結果は毎回同じ）
import { writeFile } from 'node:fs/promises';
import { zlibSync } from 'three/examples/jsm/libs/fflate.module.js';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const hash = (x, y, s = 0) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 982451653); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const wrap = (v, n) => ((v % n) + n) % n;
// u,vは0..1。cellsごとに繰り返す値ノイズ。
function noise(u, v, cx, cy = cx, s = 0) {
  const x = u * cx, y = v * cy, xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const at = (i, j) => hash(wrap(xi + i, cx), wrap(yi + j, cy), s);
  return mix(mix(at(0, 0), at(1, 0), sx), mix(at(0, 1), at(1, 1), sx), sy);
}
const fbm = (u, v, c, s = 0, octaves = 4, cy = c) => { let sum = 0, amp = .5, total = 0; for (let i = 0; i < octaves; i++) { sum += amp * noise(u, v, c << i, cy << i, s + i); total += amp; amp *= .5; } return sum / total; };
const edge = (f, w) => smooth(0, w, Math.min(f, 1 - f)); // マス目の目地

const recipes = {
  plaster: [256, 1, (u, v) => .9 + .1 * fbm(u, v, 6, 1, 5) - .07 * smooth(.55, .85, noise(u, v, 24, 2, 9))],
  siding: [256, 1, (u, v) => { const r = v * 8, row = Math.floor(r), f = r - row; return (.88 + .1 * f) * mix(.55, 1, smooth(0, .1, f)) * (.96 + .06 * hash(row, 0, 3)) * (.96 + .05 * noise(u, v, 4, 64, 4)); }],
  tile: [256, 1, (u, v) => { const r = v * 16, row = Math.floor(r), c = u * 8 + (row % 2) * .5, col = wrap(Math.floor(c), 8), g = Math.min(edge(r - row, .14), edge(c - Math.floor(c), .07)); return mix(.7, .84 + .16 * hash(col, row, 5), g) * (.95 + .05 * fbm(u, v, 8, 6)); }],
  roof: [256, 1, (u, v) => { const r = v * 8, row = Math.floor(r), f = r - row, c = u * 8, cf = c - Math.floor(c); return mix(.5, 1, smooth(0, .22, f)) * (.76 + .24 * Math.sin(cf * Math.PI)) * (.86 + .14 * hash(Math.floor(c), row, 7)); }],
  asphalt: [256, 1, (u, v) => { const crack = Math.abs(fbm(u, v, 3, 11, 4) - .5); return (.8 + .13 * noise(u, v, 128, 128, 12) + .09 * noise(u, v, 64, 64, 13)) * (.88 + .16 * fbm(u, v, 3, 14)) * mix(.8, 1, smooth(0, .006, crack)); }],
  paving: [256, 1, (u, v) => { const r = v * 16, row = Math.floor(r), c = u * 8 + (row % 2) * .5, col = wrap(Math.floor(c), 8), g = Math.min(edge(r - row, .12), edge(c - Math.floor(c), .06)); return mix(.66, .8 + .2 * hash(col, row, 15), g) * (.92 + .1 * noise(u, v, 64, 64, 16)); }],
  grass: [256, 1, (u, v) => .62 + .2 * noise(u, v, 128, 48, 81) + .12 * noise(u, v, 48, 128, 82) + .16 * fbm(u, v, 4, 83)],
};

// 葉: 小さな楕円を重ねる。RGBは明暗、Aはすき間。
function leaves() {
  const n = 256, value = new Float32Array(n * n), alpha = new Float32Array(n * n);
  for (let i = 0; i < 3200; i++) {
    const cx = hash(i, 1) * n, cy = hash(i, 2) * n, a = hash(i, 3) * 6.283, long = 6 + 5 * hash(i, 4), wide = long * .48, light = .5 + .5 * (i / 3200) * (.75 + .25 * hash(i, 5));
    for (let y = -17; y <= 17; y++) for (let x = -17; x <= 17; x++) {
      const p = (x * Math.cos(a) + y * Math.sin(a)) / long, q = (y * Math.cos(a) - x * Math.sin(a)) / wide, d = p * p + q * q; if (d > 1) continue;
      const k = wrap(Math.round(cy + y), n) * n + wrap(Math.round(cx + x), n); value[k] = light * (.86 + .14 * (1 - Math.abs(q) * .9)) * (q > 0 ? 1 : .93); alpha[k] = 1;
    }
  }
  const out = new Uint8Array(n * n * 2);
  for (let k = 0; k < n * n; k++) {
    const x = k % n, y = Math.floor(k / n), hole = fbm(x / n, y / n, 14, 21, 2) < .24;
    out[k * 2] = Math.round(clamp(value[k]) * 63) * 4; out[k * 2 + 1] = alpha[k] && !hole ? 255 : 0;
  }
  return { width: n, height: n, channels: 2, data: out };
}
// 枝先。丸いかたまりの輪郭に挿し、外周を葉の形にする。
function sprig() {
  const n = 128, out = new Uint8Array(n * n * 2);
  for (let i = 0; i < 150; i++) {
    const turn = hash(i, 71) * 6.283, reach = 50 * Math.sqrt(hash(i, 72)), cx = 64 + Math.cos(turn) * reach, cy = 64 + Math.sin(turn) * reach, a = turn + (hash(i, 73) - .5) * 1.6, long = 7 + 4 * hash(i, 74), wide = long * .45, light = .6 + .4 * hash(i, 75);
    for (let y = -12; y <= 12; y++) for (let x = -12; x <= 12; x++) {
      const p = (x * Math.cos(a) + y * Math.sin(a)) / long, q = (y * Math.cos(a) - x * Math.sin(a)) / wide, px = Math.round(cx + x), py = Math.round(cy + y);
      if (p * p + q * q > 1 || px < 1 || py < 1 || px > n - 2 || py > n - 2) continue;
      out[(py * n + px) * 2] = Math.round(clamp(light * (q > 0 ? 1 : .88)) * 63) * 4; out[(py * n + px) * 2 + 1] = 255;
    }
  }
  return { width: n, height: n, channels: 2, data: out };
}
// 木もれ日の影。中央ほど濃く、縁は葉の形にちぎれる。
function dapple() {
  const n = 128, out = new Uint8Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x / n, v = y / n, d = Math.hypot(u - .5, v - .5) * 2;
    out[y * n + x] = Math.round(255 * smooth(1, .45, d) * smooth(.36, .54, fbm(u, v, 7, 31, 3) + .3 * (1 - d)));
  }
  return { width: n, height: n, channels: 1, data: out };
}
// 窓: 空と向かいの建物の映り込み、レースのカーテン。
function glass() {
  const n = 128, out = new Uint8Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x / n, v = y / n, skyline = .34 + .14 * hash(Math.floor(u * 6), 0, 41);
    let c = v > skyline ? mix(.74, 1, v) : .5 + .06 * noise(u, v, 16, 16, 42);
    const curtain = u < .3 || u > .74 ? .16 * (.6 + .4 * Math.sin(u * 150)) : 0;
    c += curtain + .14 * smooth(.05, 0, Math.abs(wrap(u + v * .6, 1) - .55)) + .09 * smooth(.03, 0, Math.abs(wrap(u + v * .6, 1) - .68));
    out[y * n + x] = Math.round(clamp(c) * 63) * 4;
  }
  return { width: n, height: n, channels: 1, data: out };
}
// 店内: 天井灯、棚、色とりどりの商品。文字や実在の商品は描かない。
function shop() {
  const w = 256, h = 128, out = new Uint8Array(w * h * 3), goods = [[214, 92, 66], [236, 184, 74], [98, 158, 112], [92, 140, 184], [238, 232, 214], [186, 120, 150], [240, 206, 160]];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = x / w, v = y / h; let c = [206, 200, 184].map(k => k * (.62 + .38 * v));
    if (v > .86) c = Math.abs(wrap(u * 5, 1) - .5) < .3 && v > .9 && v < .95 ? [255, 255, 250] : [196, 200, 196];
    else if (v < .72 && v > .06) {
      const r = (v - .06) / .165, row = Math.floor(r), f = r - row, item = Math.floor(u * 46 + row * 7), bay = wrap(u * 6, 1);
      c = f < .12 ? [236, 236, 228] : f < .5 + .34 * hash(Math.floor(item / 3), row, 51) ? goods[Math.floor(hash(Math.floor(item / 3), row, 52) * 7)].map(k => k * (.72 + .26 * hash(item, row, 53))) : [120, 116, 106];
      if (bay < .03) c = [226, 228, 222];
    } else if (v <= .06) c = [150, 146, 136];
    const shine = .2 * smooth(.09, 0, Math.abs(wrap(u * 2 + v * .5, 1) - .5)) + .1 * v;
    for (let i = 0; i < 3; i++) out[(y * w + x) * 3 + i] = Math.round(clamp(mix(c[i] / 255 * .86, .86 + .05 * i, shine)) * 63) * 4;
  }
  return { width: w, height: h, channels: 3, data: out };
}
// 雲の濃さ。横は一周、下端が地平線。
function clouds() {
  const w = 512, h = 128, out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = x / w, v = y / h, warp = .05 * fbm(u, v, 8, 61, 3, 2), d = fbm(wrap(u + warp, 1), v, 10, 62, 5, 3);
    out[y * w + x] = Math.round(63 * smooth(.5, .74, d) * smooth(.02, .16, v) * smooth(1, .7, v)) * 4;
  }
  return { width: w, height: h, channels: 1, data: out };
}

// 凹凸の傾き(R・G)と、大きなむら(B)。濡れた路面のゆらぎ、水たまり、壁の汚れに使う。
function rough() {
  const n = 128, h = new Float32Array(n * n), out = new Uint8Array(n * n * 3);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) h[y * n + x] = fbm(x / n, y / n, 10, 91, 3);
  const at = (x, y) => h[wrap(y, n) * n + wrap(x, n)];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 3; out[i] = Math.round(clamp(.5 + (at(x + 1, y) - at(x - 1, y)) * 2.6) * 63) * 4; out[i + 1] = Math.round(clamp(.5 + (at(x, y + 1) - at(x, y - 1)) * 2.6) * 63) * 4;
    out[i + 2] = Math.round(clamp((fbm(x / n, y / n, 4, 95, 4) - .5) * 1.7 + .5) * 63) * 4;
  }
  return { width: n, height: n, channels: 3, data: out };
}

const images = { rough: rough(), leaves: leaves(), sprig: sprig(), dapple: dapple(), glass: glass(), shop: shop(), clouds: clouds() };
for (const [name, [n, channels, at]] of Object.entries(recipes)) {
  const data = new Uint8Array(n * n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) data[y * n + x] = Math.round(clamp(at(x / n, y / n)) * 63) * 4;
  images[name] = { width: n, height: n, channels, data };
}
const json = JSON.stringify({ version: 1, generator: 'scripts/prepare-mobile-town-textures.mjs', images: Object.fromEntries(Object.entries(images).map(([name, { data, ...size }]) => [name, { ...size, zlib: Buffer.from(zlibSync(data, { level: 9, mem: 8 })).toString('base64') }])) });
await writeFile('apps/mobile/ui-preview/scene/assets/town-textures.json', json + '\n');
console.log(Object.fromEntries(Object.entries(images).map(([k, v]) => [k, `${v.width}x${v.height}`])), Buffer.byteLength(json));
if (process.env.TOWN_TEXTURE_PREVIEW) await writeFile(process.env.TOWN_TEXTURE_PREVIEW, JSON.stringify(Object.fromEntries(Object.entries(images).map(([k, v]) => [k, { ...v, data: Buffer.from(v.data).toString('base64') }]))));
