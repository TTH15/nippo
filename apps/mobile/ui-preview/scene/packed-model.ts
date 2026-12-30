import * as T from "three";
import { unzlibSync } from "three/examples/jsm/libs/fflate.module.js";

// scripts/prepare-mobile-scene.mjs の pack() と対になる形式。通信やファイル読み込みを使わず、ExpoとブラウザのどちらでもJSONから組み立てる。
type PackedMaterial = { name: string; color: number; roughness: number; metalness: number; emissive: number; opacity: number; transparent: boolean; side: number };
export type PackedModel = { name: string; materials: PackedMaterial[]; groups: { name: string; position: number[]; same?: number; meshes: { material: number; vertices: number; indices: number }[] }[]; data: string };
export type PackedVehicle = { van: PackedModel; traffic: PackedModel };

export function unpackModel(model: PackedModel) {
  const text = atob(model.data), zipped = new Uint8Array(text.length);
  for (let i = 0; i < zipped.length; i++) zipped[i] = text.charCodeAt(i);
  const bytes = unzlibSync(zipped); let offset = 0;
  const read = (count: number, each: (value: number, i: number) => void) => {
    let last = 0;
    for (let i = 0; i < count; i++) { last = (last + bytes[offset + i] + bytes[offset + count + i] * 256) & 0xffff; each(last, i); }
    offset += count * 2;
  };
  const vectors = (count: number, step: number) => {
    const out = new Float32Array(count * 3);
    for (let axis = 0; axis < 3; axis++) read(count, (v, i) => { out[i * 3 + axis] = (v > 32767 ? v - 65536 : v) / step; });
    return new T.BufferAttribute(out, 3);
  };
  const root = new T.Group(); root.name = model.name;
  for (const part of model.groups) {
    const group = new T.Group(); group.name = part.name; group.position.fromArray(part.position); root.add(group);
    if (part.same !== undefined) for (const mesh of root.children[part.same].children as T.Mesh[]) { const copy = new T.Mesh(mesh.geometry, (mesh.material as T.Material).clone()); copy.name = `${part.name}:${copy.material.name}`; group.add(copy); }
    for (const { material, vertices, indices } of part.meshes) {
      const geometry = new T.BufferGeometry(), index = new Uint16Array(indices), { side, ...rest } = model.materials[material];
      geometry.setAttribute("position", vectors(vertices, 1e4)); geometry.setAttribute("normal", vectors(vertices, 1e3));
      read(indices, (v, i) => { index[i] = v; }); geometry.setIndex(new T.BufferAttribute(index, 1));
      const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({ ...rest, side: side as T.Side })); mesh.name = `${part.name}:${rest.name}`; group.add(mesh);
    }
  }
  return root;
}
