import * as T from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Weather } from "./conditions";
import { LIT, litTexture, shadeTexture, skyTexture, surfaceTexture } from "./town-textures";
import { createStreetLight, haloMaterial, Halos, STREET, type Look, type Reflect } from "./street-light";

// 街並みは車と同じ実寸（m）。通り1周分を質感ごとに結合し、2つ並べて途切れなく流す。
// 影マップは使わず、軒・木・電柱の影は太陽の向きに合わせた半透明の面で焼き込む。
// 看板に実在の店名・ロゴは入れない。
export const TOWN_LENGTH = 60;
// 太陽は通りの手前上。店先が日なたになり、影は建物側へ落ちる。
export const SUN = [5, 8, 3.5] as const;
const WALK_SPEED = .9;
const ROAD_EDGE = 3.1;
const FRONT = -5.4;

type Geometry = T.BufferGeometry;
type Vec = [number, number, number];
// 1枚の画像が覆う実寸（m）。plainは画像を持たない。
const TILE = { plain: 1, plaster: 3, siding: 1.5, tile: 1.2, roof: 2, asphalt: 3, paving: 1.5, leaves: 1.25, sprig: 1 };
export type Surface = keyof typeof TILE;
const SURFACES = Object.keys(TILE) as Surface[];
// 葉の画像のうち、すき間のない1点。幹を葉と同じmeshに入れるため。
const BARK = [.658, .19], SOLID_SHADE = [.469, .344];

function paint(g: Geometry, color: string) {
  const c = new T.Color(color), colors = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) { colors[i] = c.r; colors[i + 1] = c.g; colors[i + 2] = c.b; }
  g.setAttribute("color", new T.BufferAttribute(colors, 3)); return g;
}

export function piece(geometry: Geometry, color: string, position: number[] = [0, 0, 0], scale: number[] = [1, 1, 1], surface: Surface = "plain") {
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone(); geometry.dispose();
  for (const key of Object.keys(g.attributes)) if (!["position", "normal"].includes(key)) g.deleteAttribute(key);
  g.scale(scale[0], scale[1], scale[2]); g.translate(position[0], position[1], position[2]);
  // 面の向きごとに実寸で貼る。大きさの違う建物でも目地や瓦の寸法が揃う。
  const at = g.attributes.position, count = at.count, uv = new Float32Array(count * 2), size = TILE[surface];
  const a = new T.Vector3(), b = new T.Vector3(), n = new T.Vector3();
  if (surface !== "plain") for (let i = 0; i < count; i += 3) {
    a.fromBufferAttribute(at, i); n.fromBufferAttribute(at, i + 1).sub(a); b.fromBufferAttribute(at, i + 2).sub(a); n.cross(b).normalize();
    const x = Math.abs(n.x), y = Math.abs(n.y), z = Math.abs(n.z);
    for (let v = i; v < i + 3; v++) {
      const px = at.getX(v), py = at.getY(v), pz = at.getZ(v);
      const [u, w] = y > .3 && z > .3 && x < .3 ? [px, py / z] : y >= x && y >= z ? [px, pz] : x > z ? [pz, py] : [px, py];
      uv[v * 2] = u / size; uv[v * 2 + 1] = w / size;
    }
  }
  g.setAttribute("uv", new T.BufferAttribute(uv, 2)); return paint(g, color);
}
export const box = (color: string, p: number[], s: number[], surface: Surface = "plain") => piece(new T.BoxGeometry(), color, p, s, surface);
export function join(parts: Geometry[]) { const g = mergeGeometries(parts)!; parts.forEach(p => p.dispose()); return g; }
function pin(g: Geometry, [u, v]: number[]) { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, u, v); return g; }
const rod = (top: number, bottom: number, height: number, sides = 10) => new T.CylinderGeometry(top, bottom, height, sides, 1);

// 葉のかたまり。球を少しゆがめ、法線は丸いまま残して柔らかい陰影にする。
function lobe(radius: number, color: string, at: number[], seed: number, detail = 1) {
  const g = mergeVertices(new T.IcosahedronGeometry(radius, detail).deleteAttribute("uv")), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const k = 1 + .16 * Math.sin(i * 12.9 + seed * 7.1); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * .92, p.getZ(i) * k); }
  const made = piece(g, color, at, [1, 1, 1], "leaves"), c = made.attributes.color, q = made.attributes.position;
  // 下側と内側ほど暗い、木の自己陰影。
  for (let i = 0; i < c.count; i++) { const k = .62 + .46 * T.MathUtils.clamp((q.getY(i) - at[1]) / radius * .5 + .5, 0, 1); c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k); }
  return made;
}
// 枝先の葉。裏からも同じ陰影に見えるよう、法線は中心から外向きにして表裏を持つ。
function sprigs(count: number, radius: number, color: string, at: number[], seed: number) {
  const position: number[] = [], normal: number[] = [], uv: number[] = [], out = new T.Vector3(), side = new T.Vector3(), up = new T.Vector3(), tones: number[] = [], base = new T.Color(color);
  for (let i = 0; i < count; i++) {
    const y = 1 - 1.55 * (i + .5) / count, turn = i * 2.4 + seed; out.set(Math.cos(turn) * Math.sqrt(1 - y * y), y, Math.sin(turn) * Math.sqrt(1 - y * y));
    side.set(-out.z, .5 * Math.sin(i * 5 + seed), out.x).normalize(); up.crossVectors(out, side).addScaledVector(out, .9).normalize();
    const size = radius * (.62 + .16 * Math.sin(i * 3.7 + seed)), tone = .7 + .3 * (y * .5 + .5) + .12 * Math.sin(i * 9.1 + seed);
    for (const k of [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]) {
      const [a, b] = [[-1, -1], [1, -1], [1, 1], [-1, 1]][k];
      position.push(...[0, 1, 2].map(c => at[c] + out.getComponent(c) * radius * .92 + (side.getComponent(c) * a + up.getComponent(c) * b) * size));
      normal.push(out.x, out.y, out.z); uv.push(a / 2 + .5, b / 2 + .5); tones.push(base.r * tone, base.g * tone, base.b * tone);
    }
  }
  const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(position, 3)); g.setAttribute("normal", new T.Float32BufferAttribute(normal, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2)); g.setAttribute("color", new T.Float32BufferAttribute(tones, 3)); return g;
}
const CROWN = [[0, 2.95, 0, .8, "#5C8F50"], [.42, 3.3, .3, .62, "#74A75A"], [-.42, 3.15, -.3, .66, "#4F8248"], [.3, 2.65, -.5, .55, "#5C8F50"], [-.34, 2.6, .46, .56, "#6B9D55"], [.02, 3.75, .04, .55, "#83B463"]] as const;
export const treeTips = (x: number, z: number, size = 1, seed = 1) => CROWN.map(([dx, y, dz, r, color], i) => sprigs(12, r * size, color, [x + dx * size, y * size, z + dz * size], seed * 10 + i));
export const bushTips = (x: number, y: number, z: number, r: number, color: string, seed: number) => sprigs(12, r, color, [x, y, z], seed);
export function treeParts(x: number, z: number, size = 1, seed = 1, detail = 1) {
  const trunk = [[0, 1.15, 0, .075, .13, 2.3, 0], [.16, 2.35, .06, .035, .07, .9, -.35], [-.16, 2.35, -.06, .035, .07, .9, .35]].map(([tx, ty, tz, r1, r2, h, lean]) => {
    const g = rod(r1, r2, h, 6); g.rotateZ(lean); return pin(piece(g, "#7A6350", [x + tx * size, ty * size, z + tz * size], [size, size, size], "leaves"), BARK);
  });
  return [...trunk, ...CROWN.map(([dx, y, dz, r, color], i) => lobe(r * size, color, [x + dx * size, y * size, z + dz * size], seed * 10 + i, detail))];
}
export const bush = (x: number, y: number, z: number, r: number, color: string, seed: number) => lobe(r, color, [x, y, z], seed);

type Kind = keyof typeof LIT;
// solid=昼夜で陰影が付く面（質感別） / glow=窓・看板・信号 / shade=焼き込みの影
class Kit {
  solid = Object.fromEntries(SURFACES.map(name => [name, [] as Geometry[]])) as Record<Surface, Geometry[]>;
  glow: Geometry[] = [];
  shade: Geometry[] = [];
  // 傘の布。光が透ける。
  veil: Geometry[] = [];
  // 灯りの中心・幅・高さ・色・強さ。
  lights: { at: T.Vector3; width: number; height: number; tint: string; strength: number }[] = [];
  constructor(readonly dark: boolean, readonly weather: Weather = "clear") {}
  // 日差しの影はくもりと雨で薄くする。
  get shadow() { return (this.dark ? .75 : 1) * (this.weather === "clear" ? 1 : .5); }
  box(color: string, p: Vec, s: Vec, surface: Surface = "plain") { this.solid[surface].push(box(color, p, s, surface)); }
  add(geometry: Geometry, color: string, p: Vec = [0, 0, 0], s: Vec = [1, 1, 1], surface: Surface = "plain") { this.solid[surface].push(piece(geometry, color, p, s, surface)); }
  lit(day: string, night: string, p: Vec, s: Vec, kind: Kind = "plain") {
    const g = new T.BoxGeometry().toNonIndexed(), uv = g.attributes.uv, [u, v, w, h] = LIT[kind];
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u + uv.getX(i) * w, v + uv.getY(i) * h);
    g.scale(...s); g.translate(...p); this.glow.push(paint(g, this.dark ? night : day));
    const width = Math.max(s[0], s[2]), area = width * s[1];
    if (night !== UNLIT && area > .5) this.halo(p, width * .55 + .5, s[1] * .55 + .45, night, .05 + .1 / Math.sqrt(area));
  }
  halo(p: Vec, width: number, height: number, tint: string, strength: number) { if (this.dark) this.lights.push({ at: new T.Vector3(...p), width, height, tint, strength }); }
  tree(x: number, z: number, size: number, seed: number, detail = 1) { this.solid.leaves.push(...treeParts(x, z, size, seed, detail)); this.solid.sprig.push(...treeTips(x, z, size, seed)); }
  bush(x: number, y: number, z: number, r: number, color: string, seed: number) { this.solid.leaves.push(bush(x, y, z, r, color, seed)); this.solid.sprig.push(bushTips(x, y, z, r, color, seed)); }
  // 影の四角形。角ごとに濃さを変えられる。順番は 左下・右下・右上・左上。
  dim(corners: [Vec, Vec, Vec, Vec], alpha: number[], leafy = false) {
    const g = new T.BufferGeometry(), order = [0, 1, 2, 0, 2, 3], uvs = [[0, 0], [1, 0], [1, 1], [0, 1]], power = this.shadow;
    g.setAttribute("position", new T.Float32BufferAttribute(order.flatMap(i => corners[i]), 3));
    g.setAttribute("uv", new T.Float32BufferAttribute(order.flatMap(i => leafy ? uvs[i] : SOLID_SHADE), 2));
    g.setAttribute("color", new T.Float32BufferAttribute(order.flatMap(i => [...(this.dark ? [.004, .007, .014] : [.035, .05, .085]), alpha[i] * power]), 4));
    g.computeVertexNormals(); this.shade.push(g);
  }
  // 壁に落ちる軒・庇の影。上が濃く、下端は短くぼける。
  under(x: number, y: number, z: number, width: number, drop: number, alpha = .42) {
    const w = width / 2, soft = Math.min(.16, drop * .3);
    this.dim([[x - w, y - drop, z], [x + w, y - drop, z], [x + w, y, z], [x - w, y, z]], [alpha * .85, alpha * .85, alpha, alpha]);
    this.dim([[x - w, y - drop - soft, z], [x + w, y - drop - soft, z], [x + w, y - drop, z], [x - w, y - drop, z]], [0, 0, alpha * .85, alpha * .85]);
  }
  // 地面の際のくすみと影。奥(z)から手前(z+depth)へ消える。
  contact(x: number, z: number, width: number, depth = .55, alpha = .4, y = .147) {
    const w = width / 2; this.dim([[x - w, y, z + depth], [x + w, y, z + depth], [x + w, y, z], [x - w, y, z]], [0, 0, alpha, alpha]);
  }
  // 正面+Zで作った建物を、通りの左側（正面+X）へ向けて置く。
  place(build: (kit: Kit) => void, x: number, z: number, turn = Math.PI / 2) {
    const child = new Kit(this.dark, this.weather); build(child);
    const matrix = new T.Matrix4().makeRotationY(turn).setPosition(x, 0, z);
    for (const name of SURFACES) child.solid[name].forEach(g => this.solid[name].push(g.applyMatrix4(matrix)));
    child.glow.forEach(g => this.glow.push(g.applyMatrix4(matrix))); child.shade.forEach(g => this.shade.push(g.applyMatrix4(matrix)));
    child.lights.forEach(light => { light.at.applyMatrix4(matrix); this.lights.push(light); });
  }
}

const GLASS = "#A9C4CF", GLASS_NIGHT = "#FFD08A", UNLIT = "#33465C";

function gable(width: number, depth: number, height: number) {
  const w = width / 2, d = depth / 2;
  // 棟は左右方向。軒先が正面を向く。
  const shape = new T.Shape([new T.Vector2(-d, 0), new T.Vector2(d, 0), new T.Vector2(0, height)]);
  const g = new T.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
  g.rotateY(Math.PI / 2); g.translate(-w, 0, 0); return g;
}

const SASH = "#5B5550";
function windowAt(k: Kit, x: number, y: number, z: number, w = 1.3, h = 1.1, on = true) {
  // 枠を壁から出し、ガラスを奥へ引いて上端に影を落とす。
  k.lit(GLASS, on ? GLASS_NIGHT : UNLIT, [x, y, z + .01], [w, h, .03], "glass");
  for (const side of [-1, 1]) k.box(SASH, [x + side * (w / 2 + .025), y, z + .04], [.05, h + .1, .09]);
  k.box(SASH, [x, y + h / 2 + .025, z + .04], [w + .1, .05, .09]); k.box("#D8D5CC", [x, y - h / 2 - .04, z + .07], [w + .2, .06, .16]);
  k.box(SASH, [x, y, z + .035], [.045, h, .04]);
  k.under(x, y + h / 2, z + .06, w, .1, .34);
}

function house(k: Kit, wall: string, roof: string, width: number, lit: boolean, finish: Surface = "siding") {
  const depth = 6.4, w = width - .5;
  k.box(wall, [0, 2.75, -depth / 2], [w, 5.5, depth], finish);
  k.box("#A9A296", [0, .22, -depth / 2], [w + .06, .44, depth + .06], "plaster");
  // 2階の境の幕板・破風・雨どい
  k.box("#EFEBE1", [0, 2.86, .015], [w + .04, .16, .05]);
  k.add(gable(width + .1, depth + 1, 1.8), roof, [0, 5.45, -depth / 2], [1, 1, 1], "roof");
  k.box("#E4DFD3", [0, 5.41, -depth / 2], [width + .06, .1, depth + .94]);
  const gutter = rod(.055, .055, width + .1, 6); gutter.rotateZ(Math.PI / 2); k.add(gutter, "#8A8782", [0, 5.42, .52]);
  k.add(rod(.035, .035, 5.1, 6), "#8A8782", [w / 2 - .08, 2.75, .06]);
  k.under(0, 5.36, .035, w, .72);
  // 玄関ポーチと1階の庇
  const porch = new T.BoxGeometry(width - .3, .1, .95); porch.rotateX(.2); k.add(porch, roof, [0, 3.0, .38], [1, 1, 1], "roof");
  k.under(0, 2.88, .035, w, 1.15, .36);
  windowAt(k, -width * .24, 4.2, 0, 1.6, 1.15, lit); windowAt(k, width * .24, 4.2, 0, 1.2, 1.15, !lit);
  windowAt(k, -width * .22, 1.55, 0, 1.8, 1.3, true);
  k.box("#5F4636", [width * .26, 1.1, .03], [.95, 2.1, .08]); k.box("#8B6A50", [width * .26 - .12, 1.1, .075], [.42, 1.9, .02]);
  k.lit("#C9DADD", GLASS_NIGHT, [width * .26 + .28, 1.2, .075], [.14, 1.5, .02]); k.box("#D6D3CB", [width * .26 - .38, 1.08, .1], [.04, .32, .05]);
  k.box("#BDB7AB", [width * .26, .1, .45], [1.4, .2, .8], "paving");
  // 2階の物干しベランダ。手すりは笠木と縦桟。
  k.box("#EDE8DC", [-width * .24, 3.06, .3], [2.3, .1, .6]); k.box("#8D8A84", [-width * .24, 3.78, .58], [2.34, .06, .07]); k.box("#F3EFE6", [-width * .24, 3.42, .57], [2.3, .62, .03]);
  k.under(-width * .24, 3.01, .04, 2.3, .5, .3);
  const line = rod(.015, .015, 2.2, 4); line.rotateZ(Math.PI / 2); k.add(line, "#D9DCDC", [-width * .24, 4.52, .45]);
  if (k.weather !== "rain") { k.box("#F2F3F2", [-width * .33, 4.15, .46], [.45, .66, .03]); k.box("#7D9FB3", [-width * .24, 4.2, .46], [.4, .56, .03]); k.box("#D9AE98", [-width * .15, 4.18, .46], [.4, .6, .03]); }
  // 室外機
  k.box("#DAD9D3", [width * .42, .5, .3], [.78, .6, .32]); const fan = rod(.22, .22, .02, 14); fan.rotateX(Math.PI / 2); k.add(fan, "#6E7271", [width * .42 - .1, .5, .465]);
  k.contact(0, .03, w, .6, .36);
}

function garden(k: Kit, width: number, gate: number) {
  // ブロック塀と生垣。門の位置だけ空ける。
  const left = gate - .8 + width / 2, right = width / 2 - gate - .8;
  for (const [size, center] of [[left, -width / 2 + left / 2], [right, width / 2 - right / 2]]) if (size > .2) {
    k.box("#B9B5AA", [center, .45, 0], [size, .9, .14], "tile"); k.box("#9F9B91", [center, .93, 0], [size, .06, .2], "plaster");
    k.box("#3F6339", [center, .95, -.4], [size * .9, .8, .36]); k.box("#6F9D59", [center, .98, -.4], [size * .94, .96, .56], "leaves");
    k.contact(center, .07, size, .4, .34);
  }
  for (const x of [gate - .8, gate + .8]) k.box("#A39D91", [x, .62, 0], [.24, 1.24, .24], "tile");
}

function awning(k: Kit, width: number, y: number, a: string, b: string) {
  const count = Math.round(width / .4), step = width / count;
  for (let i = 0; i < count; i++) {
    const g = new T.BoxGeometry(step, .04, 1.35); g.rotateX(.42);
    k.add(g, i % 2 ? a : b, [-width / 2 + step * (i + .5), y, .55]);
    k.add(new T.CylinderGeometry(step / 2, step / 2, .03, 8, 1, false, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2), i % 2 ? a : b, [-width / 2 + step * (i + .5), y - .34, 1.17]);
    k.box(i % 2 ? a : b, [-width / 2 + step * (i + .5), y - .3, 1.17], [step, .1, .03]);
  }
}

function flats(k: Kit, wall: string, size: Vec, surface: Surface) {
  // 陸屋根の外壁と笠木。
  k.box(wall, [0, size[1] / 2, -size[2] / 2], size, surface); k.box("#C6C4BC", [0, size[1] + .06, -size[2] / 2], [size[0] + .12, .14, size[2] + .12]);
  k.contact(0, .02, size[0], .6, .38);
}

function greengrocer(k: Kit) {
  flats(k, "#D9C3A2", [6, 5.8, 6], "plaster");
  k.lit("#FFFFFF", "#FFE2A0", [0, 1.25, .02], [5.2, 2.3, .06], "shop");
  for (const x of [-2.65, 2.65]) k.box("#6B5140", [x, 1.25, .06], [.12, 2.5, .14]);
  k.lit("#2C6B50", "#3FA576", [0, 3.15, .08], [5.6, .62, .12]); k.box("#D9D2BF", [0, 3.49, .09], [5.7, .05, .16]);
  for (const x of [-1.4, -.7, 0, .7, 1.4]) k.lit("#FFF6DC", "#FFFBEA", [x, 3.15, .16], [.34, .34, .03]);
  awning(k, 5.6, 2.62, "#F1ECDD", "#3B8560"); k.under(0, 2.45, .06, 5.2, 1.3, .5);
  windowAt(k, -1.4, 4.65, 0, 1.4, 1); windowAt(k, 1.4, 4.65, 0, 1.4, 1, false);
  // 店先の青果台。箱に丸い青果を積む。
  ["#D9632F", "#E3AF35", "#6B9A3F", "#B83A33"].forEach((color, i) => {
    const x = -1.95 + i * 1.3;
    const crate = new T.BoxGeometry(1.1, .3, .75); crate.rotateX(.18); k.add(crate, "#A98254", [x, .55, .95], [1, 1, 1], "siding"); k.box("#7F6547", [x, .28, .9], [1, .5, .6]);
    for (let n = 0; n < 12; n++) k.add(new T.SphereGeometry(.115, 6, 3), color, [x - .39 + (n % 4) * .26, .77 - Math.floor(n / 4) * .045, .72 + Math.floor(n / 4) * .23]);
  });
  k.contact(0, 1.25, 5.2, .35, .3); k.contact(0, .3, 5.4, 1.1, .3);
}

function barber(k: Kit) {
  flats(k, "#C9BBA6", [5.8, 9, 6], "tile"); k.box("#A2A8A8", [1.4, 9.8, -4], [1.6, 1.4, 1.6], "plaster");
  k.box("#8E4F3B", [0, 1.55, .04], [5.8, 3.1, .1], "tile");
  k.lit("#FFFFFF", "#FFE3AE", [-.9, 1.4, .12], [3.2, 1.8, .05], "glass"); for (const x of [-2.5, -.9, .7]) k.box("#E9E5DA", [x, 1.4, .15], [.06, 1.86, .06]);
  k.box("#4E3A2F", [1.85, 1.15, .12], [.95, 2.2, .06]); k.lit("#FFFFFF", "#FFE3AE", [1.85, 1.35, .16], [.68, 1.5, .02], "glass");
  k.lit("#EFE8D6", "#FFF1CC", [0, 2.75, .14], [4.9, .5, .08]); k.under(0, 2.5, .16, 4.9, .2, .34);
  for (const y of [4.4, 7.2]) for (const x of [-1.8, 0, 1.8]) windowAt(k, x, y, 0, 1.15, 1.35, (x + y) % 2 > .3);
  // 床屋の回転灯
  for (let i = 0; i < 6; i++) k.lit(["#C93F37", "#F8F7F2", "#34609A"][i % 3], ["#FF6A5C", "#FFFFFF", "#5F93E0"][i % 3], [2.62, 1.25 + i * .19, .3], [.2, .19, .2]);
  for (const y of [1.1, 2.36]) k.add(rod(.15, .15, .1, 12), "#C9CDCD", [2.62, y, .3]);
  // 袖看板
  k.box("#6B7378", [2.55, 5.8, .3], [.06, .06, .6]); k.box("#8B8F8E", [2.55, 5.8, .75], [.13, 3, .82]); k.lit("#E0A236", "#FFC34F", [2.55, 5.8, .75], [.16, 2.9, .74]);
  for (const y of [4.95, 5.8, 6.65]) k.lit("#FFF8E6", "#FFFDF3", [2.55, y, .75], [.19, .42, .42]);
}

function store(k: Kit) {
  // 平屋のコンビニ。配色は架空。
  flats(k, "#E3E4DF", [9.6, 3.8, 7], "tile");
  k.lit("#FFFFFF", "#FFF3CF", [0, 1.35, .03], [8.8, 2.3, .06], "shop");
  for (const x of [-4.4, -3.3, -1.1, 1.1, 3.3, 4.4]) k.box("#C9CDCC", [x, 1.35, .08], [.07, 2.3, .07]); k.box("#C9CDCC", [0, 2.5, .08], [8.9, .07, .07]); k.box("#8E9290", [0, .12, .08], [9.4, .24, .12]);
  k.box("#D8DAD6", [0, 2.72, .42], [9.6, .06, .9]); k.under(0, 2.68, .075, 9.2, .95, .4);
  k.lit("#F4F3EC", "#FFFFFF", [0, 3.15, .84], [9.6, .3, .08]); k.lit("#E09C2E", "#FFC34F", [0, 2.86, .84], [9.6, .28, .08]); k.lit("#2C5578", "#4B87B8", [0, 3.42, .84], [9.6, .24, .08]); k.box("#DADBD6", [0, 3.58, .42], [9.6, .06, .92]);
  k.box("#C2573D", [-2.2, .7, .1], [1.7, .35, .02]); k.box("#5A8F7A", [2.2, .7, .1], [1.7, .35, .02]);
}

function noodle(k: Kit) {
  k.box("#9A7C60", [0, 1.7, -3], [5.6, 3.4, 6], "siding"); k.add(gable(6.2, 7.4, 1.7), "#4C555B", [0, 3.3, -3], [1, 1, 1], "roof"); k.box("#5B4433", [0, 3.27, -3], [6.1, .1, 7.3]);
  k.under(0, 3.2, .035, 5.6, 1.0, .46); k.contact(0, .02, 5.6, .6, .38);
  k.lit("#E9D9B4", "#FFDC94", [-.7, 1.25, .03], [3.6, 1.9, .05], "glass");
  for (let i = 0; i < 9; i++) k.box("#5F402B", [-2.4 + i * .42, 1.25, .08], [.05, 1.95, .05]); for (const y of [.3, 2.2]) k.box("#5F402B", [-.7, y, .08], [3.7, .07, .06]);
  k.box("#5C3B28", [1.9, 1.15, .06], [1.1, 2.1, .06]); k.lit("#E9D9B4", "#FFDC94", [1.9, 1.3, .095], [.86, 1.5, .02], "glass"); k.box("#5C3B28", [1.9, 1.3, .11], [.05, 1.5, .02]);
  for (let i = 0; i < 4; i++) { const cloth = new T.CylinderGeometry(.5, .5, .62, 4, 1, true, -.27, .54); k.add(cloth, "#2F4A6E", [1.48 + i * .28, 2.02, -.3]); }
  k.lit("#EADDBE", "#FFEFC5", [-.6, 2.72, .12], [3, .46, .1]);
  // 提灯
  k.glow.push(pin(piece(new T.SphereGeometry(.2, 12, 8), k.dark ? "#FF7A55" : "#CB4230", [2.68, 1.68, .32], [1, 1.35, 1]), [LIT.plain[0], LIT.plain[1]]));
  // 薄い紙の内側から光が透ける。中ほどが明るく、上下と縁は赤く沈む。
  const lantern = k.glow[k.glow.length - 1], { color: paper, position: skin } = lantern.attributes;
  for (let i = 0; i < paper.count; i++) { const t = Math.pow(Math.max(0, 1 - Math.abs(skin.getY(i) - 1.64) / .28), .7), lamp = k.dark ? .55 + .9 * t : .85 + .2 * t; paper.setXYZ(i, Math.min(1, paper.getX(i) * lamp), Math.min(1, paper.getY(i) * lamp * (k.dark ? .6 + t : 1)), paper.getZ(i) * lamp); }
  k.halo([2.68, 1.68, .45], .6, .65, "#FF6B3C", .5);
  for (const y of [1.4, 1.96]) k.add(rod(.11, .11, .05, 10), "#2B2624", [2.68, y, .32]);
  k.add(rod(.22, .17, .35, 12), "#96543A", [.95, .32, .55]); k.bush(.95, .76, .55, .3, "#6B9C58", 4);
}
function apartment(k: Kit) {
  flats(k, "#C79F86", [10, 11.2, 7], "tile"); k.box("#B9BDBB", [-2.8, 12, -4.4], [2, 1.5, 2], "plaster");
  for (let floor = 0; floor < 4; floor++) {
    const y = floor * 2.75;
    for (let room = 0; room < 3; room++) {
      const x = -3.2 + room * 3.2;
      k.lit(GLASS, (floor * 2 + room) % 3 === 1 ? UNLIT : GLASS_NIGHT, [x, y + 1.35, 0], [2.1, 1.85, .06], "glass");
      for (const dx of [-1.07, 0, 1.07]) k.box("#6A625C", [x + dx, y + 1.35, .04], [.05, 1.9, .06]); k.box("#6A625C", [x, y + 2.3, .04], [2.2, .05, .06]);
      if (floor) k.box("#DCDDD8", [x + 1.25, y + .55, .35], [.6, .55, .35]);
    }
    k.under(0, y + 2.7, .075, 9.7, 1.25, .42);
    if (floor) { k.box("#EADCCD", [0, y + .62, .95], [9.7, .95, .09], "plaster"); k.box("#8F8B85", [0, y + 1.12, .95], [9.74, .06, .13]); k.box("#C9B4A2", [0, y + .1, .45], [9.8, .16, 1.1], "plaster"); for (const x of [-1.6, 1.6]) k.box("#D9CBBE", [x, y + 1.3, .45], [.06, 2.4, .95]); }
  }
  if (k.weather !== "rain") { k.box("#93B0BC", [-3.2, 4.0, 1.02], [1.1, .7, .04]); k.box("#EDEBE3", [-1.95, 3.95, 1.02], [.8, .8, .04]); k.box("#D6A654", [3.2, 6.8, 1.02], [1, .75, .04]); }
  k.box("#A29D93", [0, .28, 1.2], [9, .3, .56], "plaster"); for (let i = 0; i < 8; i++) k.bush(-3.9 + i * 1.1, .58, 1.2, .42, i % 2 ? "#6B9C58" : "#5C8F50", i);
}

function street(k: Kit) {
  const mid = TOWN_LENGTH / 2, road = k.dark ? "#5F656B" : "#838687";
  k.solid.asphalt.push(piece(new T.PlaneGeometry(ROAD_EDGE * 2, TOWN_LENGTH).rotateX(-Math.PI / 2), road, [0, .002, mid], [1, 1, 1], "asphalt"));
  for (const side of [-1, 1]) {
    for (const [from, to] of side < 0 ? [[0, 24.7], [31.3, TOWN_LENGTH]] : [[0, TOWN_LENGTH]]) {
      const size = to - from, center = (from + to) / 2;
      k.box("#CFC6B8", [side * (ROAD_EDGE + 1.3), .07, center], [2.3, .14, size], "paving");
      k.box("#C9C7C0", [side * (ROAD_EDGE + .09), .09, center], [.18, .18, size], "plaster");
      k.box("#A9A9A5", [side * (ROAD_EDGE - .13), .006, center], [.26, .01, size], "plaster"); // 側溝のふた
    }
    k.box("#E4E3DC", [side * (ROAD_EDGE - .42), .012, mid], [.1, .008, TOWN_LENGTH], "asphalt");
  }
  // 点字ブロック
  k.box("#CDAA45", [-(ROAD_EDGE + .62), .142, 12], [.3, .008, 24], "tile"); k.box("#CDAA45", [-(ROAD_EDGE + .62), .142, 45.8], [.3, .008, 28.4], "tile");
  for (let z = 1.5; z < TOWN_LENGTH; z += 3) if (z < 23 || z > 33) k.box("#E9E8E1", [0, .012, z], [.11, .008, 1.5], "asphalt");
  // 舗装の補修跡
  for (const [x, z, w, d] of [[1.3, 14.5, 1.3, 4.2], [-1.6, 40, 1.1, 3], [1.7, 52, .7, 5]]) k.box(k.dark ? "#53595F" : "#77797B", [x, .005, z], [w, .006, d], "asphalt");
  // 脇道と横断歩道
  k.box(road, [-18, .004, 28], [30, .008, 5.6], "asphalt");
  for (let i = 0; i < 6; i++) k.box("#EFEEE7", [-2.5 + i, .014, 33.2], [.5, .01, 2.6], "asphalt");
  k.box("#EFEEE7", [ROAD_EDGE / 2, .014, 30.9], [2.6, .01, .35], "asphalt");
  for (const [x, z] of [[-.9, 9], [1, 47]]) { k.add(rod(.36, .36, .01, 18), "#5F6365", [x, .01, z]); k.add(rod(.3, .3, .012, 18), "#7F8486", [x, .012, z], [1, 1, 1], "tile"); }
}

function furniture(k: Kit) {
  const poleX = -(ROAD_EDGE + .45), top = 7.6;
  // 高さhの細い物の影。太陽の反対側（建物側・奥）へ伸ばす。
  const cast = (x: number, z: number, width: number, length: number, alpha = .32) => k.dim([[x, .148, z + width / 2], [x, .148, z - width / 2], [x - length * .82, .148, z - width / 2 - length * .57], [x - length * .82, .148, z + width / 2 - length * .57]], [alpha, alpha, alpha * .6, alpha * .6]);
  for (let i = 0; i < 4; i++) {
    const z = 7.4 + i * 15;
    k.add(rod(.11, .17, 8.4, 12), "#A3A19A", [poleX, 4.2, z], [1, 1, 1], "plaster"); cast(poleX, z, .26, 2.1);
    k.box("#7F827F", [poleX, top, z], [1.7, .1, .1]); k.box("#7F827F", [poleX, top - .7, z], [1.3, .09, .09]);
    for (const dx of [-.75, .75]) k.add(rod(.04, .06, .16, 8), "#E6E4DC", [poleX + dx, top + .1, z]);
    if (i % 2 === 0) { k.add(rod(.24, .24, .75, 14), "#B4BAB9", [poleX - .38, 6, z]); k.add(rod(.26, .26, .05, 14), "#949B9A", [poleX - .38, 6.38, z]); }
    for (let s = 0; s < 4; s++) k.add(rod(.172, .176, .24, 12), s % 2 ? "#33383B" : "#D9B23A", [poleX, .5 + s * .24, z]);
    // 街灯
    const arm = rod(.03, .035, 1.05, 8); arm.rotateZ(-Math.PI / 2 + .12); k.add(arm, "#7F827F", [poleX + .5, 5.3, z]); k.box("#6F7371", [poleX + 1.02, 5.38, z], [.5, .07, .22]); k.lit("#F5F4EA", "#FFF0C0", [poleX + 1.04, 5.33, z], [.4, .05, .17]); k.halo([poleX + 1.04, 5.25, z], .75, .6, "#FFE2AE", .75);
    // たるんだ電線。柱間を4分割し、次の柱へつなぐ。
    for (const [dx, y] of [[-.75, top + .18], [.75, top + .18], [0, top - .6]]) for (let s = 0; s < 4; s++) {
      const at = (t: number) => y - .55 * 4 * t * (1 - t), y0 = at(s / 4), y1 = at((s + 1) / 4);
      const wire = new T.BoxGeometry(.022, .022, 3.76); wire.rotateX(-Math.atan2(y1 - y0, 3.75));
      k.add(wire, "#3F474B", [poleX + dx, (y0 + y1) / 2, z + 3.75 * (s + .5)]);
    }
  }
  // 街路樹・植え込み
  [3, 14.2, 41.8, 49].forEach((z, i) => {
    const x = -(ROAD_EDGE + .7);
    k.box("#8B7A64", [x, .15, z], [.86, .05, .86]); for (const d of [-.46, .46]) { k.box("#BDB9AF", [x + d, .17, z], [.08, .08, 1]); k.box("#BDB9AF", [x, .17, z + d], [1, .08, .08]); }
    k.tree(x, z, 1 + (i % 3) * .07, i);
    k.dim([[x - 2.6, .15, z + .4], [x + .5, .15, z + .4], [x + .5, .15, z - 2.7], [x - 2.6, .15, z - 2.7]], [.5, .5, .5, .5], true);
  });
  [5, 17, 38, 55].forEach((z, n) => { for (const [i, dz] of [-.55, 0, .55].entries()) {
    k.bush(ROAD_EDGE + 1.7, .36, z + dz, .36, i % 2 ? "#79A95F" : "#628F50", n * 3 + i);
    // 花は葉の表面に沿って散らす。
    for (let f = 0; f < 9; f++) { const turn = f * 2.4 + i, rise = .35 + (f * .37 + i * .2) % .6, flat = Math.sqrt(1 - rise * rise) * .4; k.add(new T.SphereGeometry(.028, 5, 3), f % 4 ? n % 2 ? "#EBCB62" : "#E09A94" : "#F6F0DC", [ROAD_EDGE + 1.7 + Math.cos(turn) * flat, .36 + rise * .4, z + dz + Math.sin(turn) * flat], [1, .6, 1]); }
  } });
  // 自動販売機
  ([["#BF3F35", 20.35], ["#E6E8E5", 21.35], ["#2C6394", 43.15]] as const).forEach(([color, z]) => {
    const x = FRONT + .55;
    k.box(color, [x, 1.05, z], [.72, 1.85, .92]); k.lit("#E3EEF0", "#F2FBFF", [x + .37, 1.38, z], [.02, .95, .76]);
    for (const y of [1.13, 1.42, 1.71]) for (let c = 0; c < 6; c++) k.lit(["#D79036", "#55906A", "#AF463C", "#3E6E9E"][(c + Math.round(y * 9)) % 4], ["#FFB55C", "#7FD39B", "#FF7D6C", "#76B2EE"][(c + Math.round(y * 9)) % 4], [x + .385, y, z - .29 + c * .116], [.004, .19, .07]);
    k.box("#26292B", [x + .37, .42, z], [.03, .2, .6]); k.box("#C9CDCC", [x + .372, .8, z + .3], [.02, .16, .1]);
    k.dim([[x + .36, .148, z + .46], [x + .75, .148, z + .46], [x + .75, .148, z - .46], [x + .36, .148, z - .46]], [.4, 0, 0, .4]);
  });
  // 丸い郵便ポスト
  k.add(rod(.23, .23, 1.1, 16), "#B9352A", [FRONT + .9, .72, 23.6]); k.add(rod(.27, .27, .12, 16), "#B9352A", [FRONT + .9, .2, 23.6]); k.add(rod(.28, .28, .05, 16), "#B9352A", [FRONT + .9, 1.28, 23.6]); k.add(new T.SphereGeometry(.26, 16, 5, 0, Math.PI * 2, 0, Math.PI / 2), "#B9352A", [FRONT + .9, 1.3, 23.6], [1, .6, 1]); k.box("#221C1A", [FRONT + 1.12, 1.12, 23.6], [.04, .05, .24]); cast(FRONT + .9, 23.6, .46, .7);
  // カーブミラー
  k.add(rod(.04, .04, 2.9, 8), "#D9792C", [-(ROAD_EDGE + .6), 1.45, 31.9]);
  for (const [r, color, dx] of [[.46, "#D9792C", 0], [.4, "#A9C7D6", .05]] as const) { const g = rod(r, r, .07, 20); g.rotateZ(Math.PI / 2); k.add(g, color, [-(ROAD_EDGE + .5) + dx, 2.9, 31.9]); }
  // 横型の車両信号。進行側は青。
  k.add(rod(.09, .12, 5.5, 10), "#B7BDBC", [-(ROAD_EDGE + .55), 2.75, 35.2]); k.box("#B7BDBC", [-2.4, 5.25, 35.2], [2.6, .08, .08]);
  k.box("#D9DCD8", [-1.6, 5.25, 35.24], [1.35, .46, .16]);
  ["#35B58A", "#7A6B3C", "#6F3834"].forEach((color, i) => { for (const [z, back] of [[35.34, 0], [35.14, 1]]) {
    const lens = rod(.15, .15, .03, 16); lens.rotateX(Math.PI / 2); k.glow.push(pin(piece(lens, k.dark && !i ? "#5CF0BE" : color, [-2 + i * .4, 5.25, z]), [LIT.plain[0], LIT.plain[1]]));
    if (!back) { const hood = new T.CylinderGeometry(.17, .17, .2, 10, 1, true, Math.PI / 2, Math.PI); hood.rotateX(Math.PI / 2); k.add(hood, "#8E9391", [-2 + i * .4, 5.25, z + .1]); }
  } });
  k.halo([-2, 5.25, 35.4], .45, .45, "#5CF0BE", .5);
  // 停めた自転車
  for (const z of [16.4, 46.4]) {
    const x = FRONT + .85;
    for (const dz of [-.5, .5]) { const g = new T.TorusGeometry(.3, .022, 3, 12); g.rotateY(Math.PI / 2); k.add(g, "#2C3235", [x, .46, z + dz]); }
    const tint = z < 20 ? "#42798D" : "#B95A42";
    const bar = (y0: number, z0: number, y1: number, z1: number, r = .02, color = tint) => { const g = rod(r, r, Math.hypot(y1 - y0, z1 - z0), 6); g.rotateX(Math.atan2(z1 - z0, y1 - y0)); k.add(g, color, [x, (y0 + y1) / 2, z + (z0 + z1) / 2]); };
    bar(.46, -.5, .5, -.08); bar(.5, -.08, .84, .36); bar(.5, -.08, .95, -.2); bar(.8, -.17, .86, .36); bar(.46, .5, 1.05, .34, .018, "#A9AEAE"); bar(.46, -.5, .8, -.17, .015);
    k.box("#26292B", [x, .98, z - .22], [.15, .06, .25]); k.box("#2C3235", [x, 1.06, z + .32], [.5, .03, .03]); k.box("#B09A70", [x, .92, z + .55], [.32, .24, .28], "tile"); cast(x, z, 1.1, .5, .2);
  }
}

function backRow(k: Kit) {
  // 後列。窓は帯だけにして、手前の通りより静かにする。
  ([[4, 7.6, 8, "#BFC4C2"], [13.5, 10.5, 7, "#B3BABD"], [21.5, 6.6, 6, "#C9BEAE"], [37, 9.6, 8, "#B7BFC1"], [46.5, 7.4, 7, "#C6BFB3"], [55.5, 11.5, 6, "#AEB8BC"]] as const).forEach(([z, height, width, color], index) => {
    k.box(color, [-23.5, height / 2, z], [7, height, width], "tile"); k.box("#A4ABAB", [-23.5, height + .1, z], [7.2, .2, width + .2]);
    if (index % 2) { k.add(rod(.75, .75, 1.3, 14), "#CFD2CF", [-23.5, height + 1.2, z + 1.2]); }
    for (let y = 2; y < height - 1; y += 2.6) for (let s = -1; s <= 1; s++) k.lit(GLASS, (Math.round(y) + s + index) % 3 ? UNLIT : "#F2C97E", [-19.97, y + .4, z + s * width * .29], [.04, 1.15, width * .19], "glass");
  });
  // 脇道の突き当たり
  k.place(child => house(child, "#DCD2BE", "#5B6468", 6.6, true), -31, 28);
  // 建物の間からのぞく庭木
  for (const [z, size] of [[8.4, 1.5], [26, 1.35], [42.6, 1.6], [50, 1.4]]) k.tree(-15.5, z, size, z, 0);
}

// 傘。8枚の布を骨の間で少したるませ、裾を弓なりにする。clear は透明のビニール傘。
const PANELS = 8, CLEAR = "clear";
function canopy(color: string, inside: boolean) {
  const clear = color === CLEAR, across = 4, down = 5, reach = .56, bend = .98, position: number[] = [], tones: number[] = [], index: number[] = [];
  const base = new T.Color(clear ? "#DDE9EC" : color), stride = across + 1;
  for (let panel = 0; panel < PANELS; panel++) for (let j = 0; j <= down; j++) for (let i = 0; i <= across; i++) {
    const t = Math.max(j / down, .03), u = i / across, sag = 4 * u * (1 - u), turn = (panel + u) / PANELS * Math.PI * 2;
    const r = reach * Math.sin(t * bend) / Math.sin(bend) * (1 - .07 * sag * t);
    position.push(Math.cos(turn) * r, reach * (Math.cos(t * bend) - 1) / Math.sin(bend) + .035 * sag * t * t * t, Math.sin(turn) * r);
    // 骨と裾は布が重なり、少し濃い
    const seam = Math.max(1 - sag * 3, j === down ? 1 : 0, 0), tone = (inside ? .62 : 1) * (1 - (clear ? 0 : .16) * seam);
    tones.push(base.r * tone, base.g * tone, base.b * tone, clear ? .1 + .3 * seam : 1);
    if (i < across && j < down) {
      const a = panel * stride * (down + 1) + j * stride + i, [b, c, d] = [a + 1, a + stride, a + stride + 1];
      index.push(...(inside ? [a, c, b, b, c, d] : [a, b, c, b, d, c]));
    }
  }
  const g = new T.BufferGeometry(); g.setIndex(index); g.setAttribute("position", new T.Float32BufferAttribute(position, 3)); g.setAttribute("color", new T.Float32BufferAttribute(tones, 4));
  g.computeVertexNormals(); const flat = g.toNonIndexed(); g.dispose(); return flat;
}
/** 手(hand)から頂点(top)へ向けて差す。 */
function umbrella(k: Kit, color: string, hand: Vec, top: Vec) {
  const a = new T.Vector3(...hand), b = new T.Vector3(...top), axis = b.clone().sub(a), long = axis.length();
  const pose = new T.Matrix4().compose(b, new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), axis.normalize()), new T.Vector3(1, 1, 1));
  const metal = color === CLEAR ? "#E8ECEC" : "#6A7073", grip = color === CLEAR ? "#F2F3F1" : "#4A3527";
  const add = (g: Geometry, tint: string) => k.solid.plain.push(piece(g, tint).applyMatrix4(pose));
  const bar = (r: number, from: T.Vector3, to: T.Vector3, tint: string, sides = 4) => {
    const d = to.clone().sub(from), g = rod(r, r, d.length(), sides); g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize()));
    const mid = from.clone().add(to).multiplyScalar(.5); g.translate(mid.x, mid.y, mid.z); add(g, tint);
  };
  bar(.009, new T.Vector3(0, -long - .04, 0), new T.Vector3(0, .07, 0), metal, 6);
  const hook = new T.TorusGeometry(.045, .014, 5, 8, Math.PI); hook.rotateZ(Math.PI); hook.translate(.045, -long - .13, 0); add(hook, grip);
  bar(.015, new T.Vector3(0, -long - .13, 0), new T.Vector3(0, -long + .05, 0), grip, 6);
  for (let i = 0; i < PANELS; i++) {
    const turn = i / PANELS * Math.PI * 2, at = (r: number, y: number) => new T.Vector3(Math.cos(turn) * r, y, Math.sin(turn) * r);
    bar(.007, at(.535, -.295), at(.575, -.315), metal); // 露先
    if (color === CLEAR) { bar(.0045, at(.02, -.012), at(.3, -.085), metal, 3); bar(.0045, at(.3, -.085), at(.55, -.305), metal, 3); bar(.0045, at(.01, -.33), at(.3, -.095), metal, 3); }
  }
  for (const inside of [true, false]) k.veil.push(canopy(color, inside).applyMatrix4(pose));
}

function person(k: Kit, x: number, z: number, top: string, bottom: string, hair: string, bag?: string, cover?: string) {
  const limb = (r: number, from: Vec, to: Vec, color: string) => {
    const a = new T.Vector3(...from), b = new T.Vector3(...to), d = b.clone().sub(a), g = new T.CapsuleGeometry(r, d.length(), 1, 6);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize())); a.add(b).multiplyScalar(.5); k.add(g, color, [x + a.x, a.y, z + a.z]);
  };
  limb(.075, [-.09, .84, 0], [-.09, .24, .2], bottom); limb(.075, [.09, .84, 0], [.09, .24, -.2], bottom);
  k.box("#3B3532", [x - .09, .18, z + .26], [.1, .08, .25]); k.box("#3B3532", [x + .09, .18, z - .14], [.1, .08, .25]);
  k.add(new T.CapsuleGeometry(.17, .34, 2, 8), top, [x, 1.13, z], [1.15, 1, .75]);
  if (!cover) limb(.05, [-.22, 1.34, 0], [-.27, .95, -.14], top); limb(.05, [.22, 1.34, 0], [.27, .95, .14], top);
  k.add(rod(.05, .05, .1, 8), "#DDB192", [x, 1.45, z]); k.add(new T.SphereGeometry(.115, 9, 6), "#DDB192", [x, 1.58, z], [.9, 1.1, 1]); k.add(new T.SphereGeometry(.128, 9, 6), hair, [x, 1.625, z - .025], [.95, .95, 1]);
  if (bag) k.box(bag, [x + .33, .78, z + .14], [.1, .3, .28]);
  if (cover) {
    limb(.05, [-.22, 1.34, 0], [-.25, 1.1, .06], top); limb(.045, [-.25, 1.1, .06], [-.17, 1.19, .22], top);
    k.add(new T.SphereGeometry(.05, 7, 5), "#DDB192", [x - .16, 1.21, z + .25]);
    umbrella(k, cover, [x - .16, 1.21, z + .26], [x - .05, 2.2, z + .13]);
  }
}

function strip(dark: boolean, weather: Weather) {
  const k = new Kit(dark, weather);
  street(k);
  k.place(c => house(c, "#E6DCC8", "#4D5A63", 6.6, true), FRONT - 1.2, 3.5); k.place(c => garden(c, 6.6, 1.7), FRONT, 3.5);
  k.place(greengrocer, FRONT, 10.2);
  k.place(barber, FRONT, 16.8);
  k.place(c => house(c, "#C3CDC6", "#6E4C40", 4.6, false, "plaster"), FRONT - 1.4, 22.2);
  k.place(store, FRONT - .8, 37);
  k.place(noodle, FRONT, 45.6);
  k.place(apartment, FRONT - 1.2, 54.3);
  furniture(k); backRow(k);
  return k;
}

function walkers(dark: boolean, wet: boolean) {
  const k = new Kit(dark), cover = (color: string) => wet ? color : undefined, x = -(ROAD_EDGE + 1.55);
  person(k, x, 6, "#B9543E", "#3C4A5C", "#33261F", "#DCCDA6", cover("#E0B33C")); person(k, x + .1, 25.5, "#E9E6DB", "#59654F", "#4E392C", undefined, cover(CLEAR)); if (!wet) person(k, x - .45, 26, "#CF9E3B", "#424F60", "#2A2220"); person(k, x, 44, "#466F88", "#34383F", "#7E7A72", "#7C5238", cover("#B4503F"));
  return { body: visibleFromRoad(join(k.solid.plain)), veil: k.veil.length ? visibleFromRoad(join(k.veil)) : null };
}

function ridge(dark: boolean, sky: string) {
  // 遠くの低い山並み。空の色へ寄せ、ふもとほどかすませる。霧の対象にしない。
  const haze = new T.Color(sky), position: number[] = [], color: number[] = [];
  for (const [radius, tint, blend, base, seed] of [[98, dark ? "#0C1626" : "#55808F", .4, 11, 1.7], [88, dark ? "#0A1320" : "#4A7568", .58, 6.5, 4.2]] as const) {
    const peak = haze.clone().lerp(new T.Color(tint), blend), foot = haze.clone().lerp(new T.Color(tint), blend * .35);
    const at = (i: number) => { const b = -.45 + i * .036, h = base + 3.4 * Math.sin(b * 5.1 + seed) + 1.7 * Math.sin(b * 11.3 + seed * 2) + .7 * Math.sin(b * 27 + seed * 3) + .3 * Math.sin(b * 61 + seed); return [-Math.sin(b) * radius, h, -Math.cos(b) * radius]; };
    for (let i = 0; i < 62; i++) {
      const [a, b] = [at(i), at(i + 1)], low = (p: number[]) => [p[0], -2, p[2]];
      for (const [p, c] of [[low(a), foot], [low(b), foot], [b, peak], [low(a), foot], [b, peak], [a, peak]] as const) { position.push(...p); color.push(c.r, c.g, c.b); }
    }
  }
  const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(position, 3)); g.setAttribute("color", new T.Float32BufferAttribute(color, 3)); return g;
}

// 空。地平線は霧の色に一致させる。カメラの遠景側だけを覆う。
export function createSky([horizon, zenith, cloud]: readonly string[]) {
  const g = new T.CylinderGeometry(120, 120, 74, 32, 1, true); g.translate(0, 35, 0);
  const mesh = new T.Mesh(g, new T.MeshBasicMaterial({ map: skyTexture(horizon, zenith, cloud), side: T.BackSide, fog: false, toneMapped: false, depthWrite: false }));
  mesh.name = "sky"; mesh.renderOrder = -1; mesh.rotation.y = 1.1; return mesh;
}

export function surfaceMaterial(surface: Surface) {
  const material = new T.MeshLambertMaterial({ vertexColors: true });
  if (surface !== "plain") material.map = surfaceTexture(surface);
  if (surface === "leaves" || surface === "sprig") material.alphaTest = .45;
  return material;
}
const litMaterial = () => new T.MeshBasicMaterial({ vertexColors: true, map: litTexture() });
const shadeMaterial = () => new T.MeshBasicMaterial({ vertexColors: true, map: shadeTexture(), transparent: true, depthWrite: false, toneMapped: false });

// 稼働中のカメラ位置（create-scene.ts）。通りはZ方向にだけ流れるため、
// 通過中のどこでもカメラへ表を向けない面は一度も映らない。最初から持たない。
export const DRIVE_EYE = [6.55, 2.6, 7.3] as const;
function visibleFromRoad(geometry: T.BufferGeometry) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry, { position } = flat.attributes, keep: number[] = [];
  const a = new T.Vector3(), b = new T.Vector3(), n = new T.Vector3();
  for (let i = 0; i < position.count; i += 3) {
    a.fromBufferAttribute(position, i); n.fromBufferAttribute(position, i + 1).sub(a); b.fromBufferAttribute(position, i + 2).sub(a); n.cross(b).normalize();
    const side = n.x * (DRIVE_EYE[0] - a.x) + n.y * (DRIVE_EYE[1] - a.y);
    if (Math.max(side, side + n.z * 90) > -.05) keep.push(i, i + 1, i + 2);
  }
  const result = new T.BufferGeometry();
  for (const [name, { array: source, itemSize }] of Object.entries(flat.attributes)) {
    const data = new Float32Array(keep.length * itemSize);
    keep.forEach((from, to) => { for (let c = 0; c < itemSize; c++) data[to * itemSize + c] = source[from * itemSize + c]; });
    result.setAttribute(name, new T.BufferAttribute(data, itemSize));
  }
  geometry.dispose(); if (flat !== geometry) flat.dispose(); return result;
}

const wrap = (value: number) => ((value % TOWN_LENGTH) + TOWN_LENGTH) % TOWN_LENGTH;

export function createTown(look: Look, weather: Weather, glow: T.Texture) {
  const group = new T.Group(); group.name = "town";
  const dark = look.night, wet = look.wet, k = strip(dark, weather);
  const solid = SURFACES.map(name => visibleFromRoad(join(k.solid[name]))), shining = visibleFromRoad(join(k.glow));
  const light = createStreetLight(look, { solid, glow: shining }), plain = light.apply(surfaceMaterial("plain"), "plain");
  const flow = (name: string, geometry: Geometry, material: T.Material) => {
    const mesh = new T.InstancedMesh(geometry, material, 2); mesh.name = name; mesh.frustumCulled = false; group.add(mesh); return mesh;
  };
  const role: Partial<Record<Surface, Reflect>> = { asphalt: "road", paving: "paving", plaster: "wall", siding: "wall", tile: "wall", leaves: "leaf", sprig: "leaf" };
  const street = SURFACES.map((name, i) => {
    const material = name === "plain" ? plain : light.apply(surfaceMaterial(name), role[name] ?? "plain");
    if (wet && (name === "asphalt" || name === "paving" || name === "roof")) material.color.setScalar(name === "asphalt" ? .5 : .66); // 濡れた面は暗く沈む
    return flow(`town-${name}`, solid[i], material);
  });
  street.push(flow("town-glow", shining, litMaterial()), flow("town-shade", join(k.shade), shadeMaterial()));
  if (k.lights.length) {
    const halos = new Halos(), damp = wet ? 1.35 : 1;
    for (const { at, width, height, tint, strength } of k.lights) {
      if (at.x > -4) halos.spot(at.x, at.y, at.z, width, height, tint, strength * damp); else halos.wall(at.x + .45, at.y, at.z, width, height, tint, strength * damp);
    }
    // 街灯の下の光の筋。雨の夜にだけはっきり見える。
    for (let i = 0; i < 4; i++) { const z = STREET.lampZ + i * STREET.lampGap; halos.beam([STREET.lampX, STREET.lampY - .05, z], [STREET.lampX + .1, .1, z], .16, 1.9, "#FFDCA0", wet ? .2 : .08, [STREET.lampX + 8, 2, z + 8]); }
    street.push(flow("town-halo", halos.build(), haloMaterial(glow))); street[street.length - 1].renderOrder = 4;
  }
  const people = walkers(dark, wet), walking = [flow("town-walkers", people.body, plain)];
  if (people.veil) {
    // 地面の影(0)より後、灯りのにじみ(4)より前に重ねる。
    const cloth = light.apply(new T.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false }), "cloth");
    walking.push(flow("town-umbrellas", people.veil, cloth)); walking[1].renderOrder = 3;
  }
  const hills = new T.Mesh(ridge(dark, look.sky[0]), new T.MeshBasicMaterial({ vertexColors: true, fog: false, toneMapped: false })); hills.name = "town-hills"; group.add(hills);
  const matrix = new T.Matrix4();
  const slide = (mesh: T.InstancedMesh, distance: number, y = 0) => {
    // 画角の手前(+14)から霧の奥まで、常に2周分のどちらかが覆う。
    const start = 14 - wrap(distance);
    for (let i = 0; i < 2; i++) mesh.setMatrixAt(i, matrix.makeTranslation(0, y, start - i * TOWN_LENGTH));
    mesh.instanceMatrix.needsUpdate = true;
  };
  return {
    group, light,
    update(distance: number, elapsed: number, other?: T.Vector3) {
      light.update(14 - wrap(distance), other);
      street.forEach(mesh => slide(mesh, distance));
      // 歩行者は車と同じ向きへ歩く。停止中(elapsedが進まない)は一緒に止まる。
      walking.forEach(mesh => slide(mesh, distance - elapsed * WALK_SPEED, .025 * Math.abs(Math.sin(elapsed * 6))));
    },
  };
}

// 制作用キット（scripts/export-mobile-scenery.mjs）へ、建物を1棟ずつ原点で渡す。質感画像と影は含めない。
export function townPrefabs() {
  const builders: Record<string, (k: Kit) => void> = {
    house: k => { house(k, "#E6DCC8", "#4D5A63", 6.6, true); }, greengrocer, barber, "convenience-store": store, "noodle-shop": noodle, apartment,
    walker: k => person(k, 0, 0, "#466F88", "#34383F", "#33261F", "#7C5238"),
  };
  return Object.entries(builders).map(([name, build]) => { const k = new Kit(false); build(k); return { name, geometry: join([...SURFACES.flatMap(s => k.solid[s]), ...k.glow]) }; });
}

// 休みの公園の奥に見える家並み。
export function createParkTown(dark: boolean, weather: Weather = "clear", glow?: T.Texture) {
  const k = new Kit(dark, weather);
  ([["#E6DCC8", "#4D5A63", -21], ["#C3CDC6", "#6E4C40", -14.2], ["#D9C3AE", "#5B6468", -7.4], ["#E2DCCE", "#5F5148", -.6], ["#CBD1D2", "#4D5A63", 6.2]] as const).forEach(([wall, roof, x], i) => k.place(c => house(c, wall, roof, 6.4, i % 2 === 0, i % 2 ? "plaster" : "siding"), x, -17, 0));
  ([["#DDD0B8", "#6E4C40", -12], ["#CDD4CE", "#4D5A63", -5.2], ["#E6DCC8", "#5F5148", 1.6]] as const).forEach(([wall, roof, z], i) => k.place(c => house(c, wall, roof, 6.4, i % 2 === 1), -18, z));
  // 公園の生垣・柵・外灯
  for (const [p, s] of [[[-3, .5, -10.5], [26, 1, .7]], [[-12, .5, -3], [.7, 1, 15]]] as [Vec, Vec][]) { k.box("#3F6339", p, [s[0] - .16, s[1] - .1, s[2] - .16]); k.box("#6F9D59", p, s, "leaves"); }
  for (let i = 0; i < 20; i++) k.add(rod(.035, .035, 1, 6), "#E3DFD3", [-15 + i * 1.3, .5, -9.9]);
  for (const y of [.45, .85]) k.box("#E3DFD3", [-3, y, -9.9], [25, .05, .05]);
  k.add(rod(.045, .07, 3.4, 10), "#4B5A5E", [-3.1, 1.7, -3.4]); k.add(rod(.2, .12, .1, 12), "#4B5A5E", [-3.1, 3.32, -3.4]);
  k.glow.push(pin(piece(new T.IcosahedronGeometry(.22, 2), dark ? "#FFEFC0" : "#FBF8EA", [-3.1, 3.52, -3.4]), [LIT.plain[0], LIT.plain[1]]));
  for (const [x, z, r, a] of [[-2.65, .8, 1.5, .42], [2.65, -3.8, 1.5, .42], [-3.5, -9, 1.5, .42]]) k.dim([[x - r - .7, .006, z + r - .5], [x + r - .7, .006, z + r - .5], [x + r - .7, .006, z - r - .5], [x - r - .7, .006, z - r - .5]], [a, a, a, a], true);
  k.dim([[-1.1, .007, .5], [1, .007, .35], [.8, .007, -.75], [-1.4, .007, -.5]], [.34, .34, .12, .12]);
  const group = new T.Group(); group.name = "park-town";
  for (const name of SURFACES) if (k.solid[name].length) group.add(new T.Mesh(join(k.solid[name]), surfaceMaterial(name)));
  group.add(new T.Mesh(join(k.glow), litMaterial()), new T.Mesh(join(k.shade), shadeMaterial()));
  // 夜は公園灯が芝と道を照らす。明かりは1つだけ。
  if (glow) {
    const lamp = new T.PointLight("#FFDFA6", 34, 16, 1.6); lamp.position.set(-3.1, 3.5, -3.3); group.add(lamp);
    const halos = new Halos(); halos.spot(-3.1, 3.52, -3.2, .95, .95, "#FFE2AE", weather === "rain" ? .6 : .45);
    const halo = new T.Mesh(halos.build(), haloMaterial(glow)); halo.renderOrder = 4; group.add(halo);
  }
  return group;
}
