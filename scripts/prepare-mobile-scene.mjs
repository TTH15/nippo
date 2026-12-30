// 車種ごとのGLB（scripts/build-mobile-vehicle.pyの出力）を、材質/車輪ごとに結合してアプリ用の派生資産にする。
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
// UUIDを固定し、同じ入力から同じ出力を得る（このビルドスクリプト内だけ）。
let seed = 170923; const reseed = () => { seed = 170923; }; Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
// NodeにはFileReaderがない。画像を持たないGLBのbinary出力だけを実装。
globalThis.FileReader = class { readAsArrayBuffer(blob) { blob.arrayBuffer().then(buffer => { this.result = buffer; this.onloadend?.(); }); } };
const dir = 'apps/mobile/ui-preview/scene', out = `${dir}/assets`;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const GROUPS = ['body', 'wheel-left-front', 'wheel-right-front', 'wheel-left-rear', 'wheel-right-rear'];

// 形状は 0.1mm / 法線0.001 の整数にし、差分を上位・下位バイトに分けて圧縮する。展開は apps/mobile/ui-preview/scene/packed-model.ts。
function planes(values) {
  const out = Buffer.alloc(values.length * 2); let last = 0;
  for (let i = 0; i < values.length; i++) { const d = (values[i] - last) & 0xffff; last = values[i]; out[i] = d & 255; out[values.length + i] = d >> 8; }
  return out;
}
function pack(root) {
  const materials = [], chunks = [], seen = new Map(), place = group => ({ name: group.name, position: group.position.toArray().map(v => Number(v.toFixed(5))) }), groups = root.children.map((group, at) => {
    // 前後の車輪は同じ形なので、2つ目からは番号だけを残す。
    const key = group.children.map(m => `${m.material.name}:${sha(Buffer.from(m.geometry.attributes.position.array.buffer))}:${sha(Buffer.from(m.geometry.index.array.buffer))}`).join();
    if (seen.has(key)) return { ...place(group), same: seen.get(key), meshes: [] }; seen.set(key, at);
    return { ...place(group), meshes: group.children.map(mesh => {
    const { position, normal } = mesh.geometry.attributes, index = mesh.geometry.index;
    if (position.count > 65535) throw new Error(`${mesh.name}: 頂点が多すぎる`);
    for (const [a, step] of [[position, 1e4], [normal, 1e3]]) for (let axis = 0; axis < 3; axis++) chunks.push(planes(Array.from({ length: a.count }, (_, i) => {
      const v = Math.round(a.array[i * 3 + axis] * step); if (Math.abs(v) > 32767) throw new Error(`${mesh.name}: 範囲外`); return v; })));
    chunks.push(planes(Array.from(index.array)));
    const m = mesh.material; let material = materials.findIndex(x => x.name === m.name);
    if (material < 0) material = materials.push({ name: m.name, color: m.color.getHex(), roughness: Number(m.roughness.toFixed(3)), metalness: Number(m.metalness.toFixed(3)), emissive: m.emissive.getHex(), opacity: Number(m.opacity.toFixed(3)), transparent: m.transparent, side: m.side }) - 1;
    return { material, vertices: position.count, indices: index.count };
  }) }; });
  return { name: root.name, materials, groups, data: deflateSync(Buffer.concat(chunks), { level: 9 }).toString('base64') };
}

// 前のワイパー2本を車体から分け、払う動きの姿勢をガラス面に沿わせて求める。後ろのワイパーは車体に残す。
const SWEEP_STEPS = 8, BLADE_GAP = .003;
function splitWipers(scene) {
  const nodes = []; scene.traverse(node => { if (node.isMesh && /wipers$/.test(node.name)) nodes.push(node); });
  if (!nodes.length) return null; // 対向車用は省いてある
  const node = nodes[0], world = (node.geometry.index ? node.geometry.toNonIndexed() : node.geometry.clone()).applyMatrix4(node.matrixWorld), at = world.attributes.position;
  const ids = new Map(), parent = [], corner = [];
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (let i = 0; i < at.count; i++) { const key = [at.getX(i), at.getY(i), at.getZ(i)].map(v => Math.round(v * 1e4)).join(); if (!ids.has(key)) { ids.set(key, parent.length); parent.push(parent.length); } corner.push(ids.get(key)); }
  for (let i = 0; i < at.count; i += 3) { parent[find(corner[i])] = find(corner[i + 1]); parent[find(corner[i + 1])] = find(corner[i + 2]); }
  const parts = new Map(); for (let i = 0; i < at.count; i += 3) { const key = find(corner[i]); parts.set(key, [...(parts.get(key) ?? []), i, i + 1, i + 2]); }
  const pick = keep => { const g = new T.BufferGeometry(); for (const key of ['position', 'normal']) g.setAttribute(key, new T.Float32BufferAttribute(keep.flatMap(i => [0, 1, 2].map(c => world.attributes[key].array[i * 3 + c])), 3)); return g; };
  const all = [...parts.values()], front = all.filter(keep => at.getZ(keep[0]) > 0);
  if (front.length !== 2) throw new Error(`前のワイパーが2本ではない (${front.length})`);
  const rear = all.filter(keep => at.getZ(keep[0]) < 0).flat();
  // 前から見た面の位置を4mmの格子へ写し、ガラスまでの距離を引く。
  const STEP = .004, X0 = -.8, Y0 = .95, NX = 400, NY = 250, depth = new Float32Array(NX * NY).fill(-Infinity), glassy = new Uint8Array(NX * NY);
  scene.traverse(n => {
    if (!n.isMesh || !/(window_glass|window_rubber|body|trim)$/.test(n.name)) return;
    const g = (n.geometry.index ? n.geometry.toNonIndexed() : n.geometry.clone()).applyMatrix4(n.matrixWorld), p = g.attributes.position, glass = /window_glass$/.test(n.name) ? 1 : 0;
    for (let i = 0; i < p.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map(k => [(p.getX(i + k) - X0) / STEP, (p.getY(i + k) - Y0) / STEP, p.getZ(i + k)]), area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (Math.abs(area) < 1e-9 || Math.max(a[2], b[2], c[2]) < 0) continue;
      for (let y = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]))); y <= Math.min(NY - 1, Math.max(a[1], b[1], c[1])); y++) for (let x = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]))); x <= Math.min(NX - 1, Math.max(a[0], b[0], c[0])); x++) {
        const v = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / area, w = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / area;
        if (v < -1e-6 || w < -1e-6 || v + w > 1 + 1e-6) continue;
        const z = a[2] + v * (b[2] - a[2]) + w * (c[2] - a[2]), at = y * NX + x; if (z > depth[at]) { depth[at] = z; glassy[at] = glass; }
      }
    }
  });
  const hit = (x, y) => { const cx = Math.round((x - X0) / STEP), cy = Math.round((y - Y0) / STEP); if (cx < 0 || cy < 0 || cx >= NX || cy >= NY) return null; const at = cy * NX + cx; return depth[at] > 0 ? { z: depth[at], glass: !!glassy[at] } : null; };
  const wipers = front.map(keep => {
    const geometry = pick(keep), p = geometry.attributes.position, points = Array.from({ length: p.count }, (_, i) => new T.Vector3().fromBufferAttribute(p, i));
    // 軸は腕のいちばん低い端。車種により左右どちらにもある。
    const low = Math.min(...points.map(v => v.y)), foot = new T.Box3().setFromPoints(points.filter(v => v.y < low + .012)), pivot = foot.getCenter(new T.Vector3());
    const tip = points.reduce((a, b) => b.distanceTo(pivot) > a.distanceTo(pivot) ? b : a);
    const side = Math.sign(pivot.x - tip.x); if (Math.abs(pivot.x - tip.x) < .3) throw new Error('ワイパーの軸が見つからない');
    return { geometry, pivot, side, blade: points.map(v => v.clone().sub(pivot)).filter(v => v.length() > .12), direction: tip.clone().sub(pivot).normalize() };
  }).sort((a, b) => b.pivot.x - a.pivot.x);
  const swing = (w, angle) => {
    const nx = w.pivot.x - .2 * w.side, ny = w.pivot.y + .3, d = .06, normal = new T.Vector3((hit(nx - d, ny).z - hit(nx + d, ny).z) / (2 * d), (hit(nx, ny - d).z - hit(nx, ny + d).z) / (2 * d), 1).normalize();
    const base = new T.Quaternion().setFromAxisAngle(normal, -angle * w.side), hinge = w.direction.clone().applyQuaternion(base).cross(normal).normalize();
    const pose = tilt => new T.Quaternion().setFromAxisAngle(hinge, tilt).multiply(base);
    const measure = q => { let gap = Infinity, glass = true; for (const v of w.blade) { const o = v.clone().applyQuaternion(q).add(w.pivot), s = hit(o.x, o.y); if (!s) { glass = false; continue; } if (!s.glass) glass = false; gap = Math.min(gap, o.z - s.z); } return { gap, glass }; };
    // 傾きは二分探索。面に触れず、いちばん近い所が BLADE_GAP になる姿勢。
    let lift = -.3, sink = .3; if (measure(pose(lift)).gap < measure(pose(sink)).gap) [lift, sink] = [sink, lift];
    for (let i = 0; i < 14; i++) { const mid = (lift + sink) / 2; if (measure(pose(mid)).gap > BLADE_GAP) lift = mid; else sink = mid; }
    return { q: pose(lift), ...measure(pose(lift)) };
  };
  let degrees = 30; while (degrees < 94 && wipers.every(w => swing(w, T.MathUtils.degToRad(degrees + 2)).glass)) degrees += 2;
  const result = wipers.map((w, index) => {
    const poses = [[0, 0, 0, 1]]; for (let i = 1; i <= SWEEP_STEPS; i++) poses.push(swing(w, T.MathUtils.degToRad(degrees * i / SWEEP_STEPS)).q.toArray().map(v => Number(v.toFixed(4))));
    return { name: ['wiper-left', 'wiper-right'][index], geometry: w.geometry, pivot: w.pivot, poses };
  });
  return { node, material: node.material, rear: rear.length ? pick(rear) : null, wipers: result, degrees };
}
// 灯火の中心（左側）。右は左右対称。
function lampAt(scene, part, front) {
  const box = new T.Box3(), v = new T.Vector3();
  scene.traverse(node => { if (!node.isMesh || !node.name.endsWith(part)) return; const p = node.geometry.attributes.position; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(node.matrixWorld); if (v.x > .3 && (!front || v.y > .6)) box.expandByPoint(v); } });
  if (box.isEmpty()) throw new Error(`${part} がない`);
  const c = box.getCenter(new T.Vector3()); return [c.x, c.y, front ? box.max.z : box.min.z].map(n => Number(n.toFixed(4)));
}

async function convert(source, name) {
  const bytes = await readFile(source);
  const gltf = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  gltf.scene.updateMatrixWorld(true);
  const bounds = new T.Box3().setFromObject(gltf.scene);
  if (Math.abs(bounds.min.y) > .005) throw new Error(`${name}: 接地面がY=0ではない (${bounds.min.y})`);
  const root = new T.Group(); root.name = name; let sourceTriangles = 0, triangles = 0, meshes = 0;
  const count = geometry => (geometry.index?.count ?? geometry.attributes.position.count) / 3;
  const pivots = {}, split = splitWipers(gltf.scene);
  for (const id of GROUPS) {
    const from = gltf.scene.getObjectByName(id); if (!from) throw new Error(`${name}: ${id} がない`);
    const group = new T.Group(); group.name = id; from.getWorldPosition(group.position); root.add(group); pivots[id] = group.position.toArray();
    const inverse = from.matrixWorld.clone().invert(), batches = new Map();
    from.traverse(node => {
      if (!node.isMesh) return;
      sourceTriangles += count(node.geometry);
      if (split && node === split.node && !split.rear) return;
      const geometry = split && node === split.node ? split.rear.clone().applyMatrix4(node.matrixWorld.clone().invert()) : node.geometry.index ? node.geometry.toNonIndexed() : node.geometry.clone();
      geometry.applyMatrix4(new T.Matrix4().multiplyMatrices(inverse, node.matrixWorld));
      for (const key of Object.keys(geometry.attributes)) if (!['position', 'normal'].includes(key)) geometry.deleteAttribute(key);
      const batch = batches.get(node.material.name) ?? { material: node.material, geometries: [] };
      batch.geometries.push(geometry); batches.set(node.material.name, batch);
    });
    for (const { material, geometries } of batches.values()) {
      const geometry = mergeVertices(mergeGeometries(geometries), 1e-5);
      // 0.1mm / 法線0.001へ丸め、JSONの桁数だけを減らす。
      for (const [key, step] of [['position', 1e4], ['normal', 1e3]]) { const a = geometry.attributes[key].array; for (let i = 0; i < a.length; i++) a[i] = Math.round(a[i] * step) / step; }
      const mesh = new T.Mesh(geometry, material.clone()); mesh.name = `${id}:${material.name}`; group.add(mesh); triangles += count(geometry); meshes++;
    }
  }
  for (const wiper of split?.wipers ?? []) {
    const group = new T.Group(); group.name = wiper.name; group.position.copy(wiper.pivot); root.add(group);
    const geometry = mergeVertices(wiper.geometry.translate(-wiper.pivot.x, -wiper.pivot.y, -wiper.pivot.z), 1e-5), mesh = new T.Mesh(geometry, split.material.clone());
    mesh.name = `${wiper.name}:${split.material.name}`; group.add(mesh); triangles += count(geometry); meshes++;
  }
  if (triangles !== sourceTriangles) throw new Error(`${name}: 三角形数が変わった`);
  const packed = pack(root);
  const lamps = { head: lampAt(gltf.scene, 'lamp_reflector', true), tail: lampAt(gltf.scene, 'tail_red', false) };
  return { root, packed, pivots, lamps, wipers: split && { degrees: split.degrees, poses: split.wipers.map(w => w.poses) }, info: { source, sourceSha256: sha(bytes), triangles, meshes, packedBytes: Buffer.byteLength(packed.data), dimensions: bounds.getSize(new T.Vector3()).toArray() } };
}

await mkdir(out, { recursive: true });
const models = {}, profiles = {};
for (const file of (await readdir(`${dir}/source`)).filter(name => name.endsWith('.placement.json')).sort()) {
  const spec = JSON.parse(await readFile(`${dir}/source/${file}`, 'utf8')); reseed();
  const van = await convert(`${dir}/source/${spec.source}.glb`, `${spec.id}-mobile`), traffic = await convert(`${dir}/source/${spec.source}-traffic.glb`, `${spec.id}-traffic`);
  const binary = Buffer.from(await new GLTFExporter().parseAsync(van.root, { binary: true }));
  await writeFile(`${out}/${spec.id}.glb`, binary);
  await writeFile(`${out}/${spec.id}.vehicle.json`, JSON.stringify({ van: van.packed, traffic: traffic.packed }) + '\n');
  // 文字を重ねる位置は、ナンバー面から3.5mm手前。CADの前(-Y)はアプリの+Z。
  const [front, rear] = [spec.plates.front, spec.plates.rear].map(([x, y, z]) => [x / 1000, z / 1000, Number((-y / 1000 + Math.sign(-y) * .0035).toFixed(5))]);
  profiles[spec.id] = { label: spec.label, wheelRadius: spec.tire.radius / 1000, plates: { front, rear }, lamps: van.lamps, wipers: van.wipers.poses };
  models[spec.id] = { model: spec.model, glbSha256: sha(binary), glbBytes: binary.length, van: van.info, traffic: traffic.info, wheels: GROUPS.slice(1).map(name => ({ name, pivot: van.pivots[name], axle: 'X' })) };
  console.log(spec.id, van.info.triangles, traffic.info.triangles, `ワイパー${van.wipers.degrees}度`);
}
await writeFile(`${out}/vehicle-profiles.json`, JSON.stringify(profiles, null, 2).replace(/\[[^\[\]{}]*\]/g, list => list.replace(/\s+/g, ' ')) + '\n');
// 選んだ車種だけを読むよう、requireを関数の中に置く。
const ids = Object.keys(profiles).sort((a, b) => profiles[a].label.localeCompare(profiles[b].label, 'ja'));
await writeFile(`${dir}/vehicle-files.ts`, `// scripts/prepare-mobile-scene.mjs が書き出す。手で編集しない。
import type { PackedVehicle } from "./packed-model";

export const vehicleFiles = {
${ids.map(id => `  "${id}": () => require("./assets/${id}.vehicle.json") as PackedVehicle,`).join('\n')}
};
`);
await writeFile(`${out}/manifest.json`, JSON.stringify({ version: 4, transform: { axis: 'Y-up, front +Z, left +X', unit: 'm', ground: 'Y=0' }, models,
  notes: ['Plates are blank; runtime adds lettering from the shared fictitious preview vehicle.', 'Seats and steering are omitted because the app paints the glass opaque.'] }, null, 2) + '\n');
