import * as T from "three";
import { unzlibSync } from "three/examples/jsm/libs/fflate.module.js";
import type { VehiclePlateData } from "@repo/core/types";
import layout from "../../src/components/plate-assets/layout.json";
import atlas from "./assets/plate-glyphs.json";

// 車両データの番号から、前後のナンバーの画像を組み立てる。字形と配置はWebと同じ（scripts/prepare-mobile-plate-textures.mjs）。
// 実行時のDOM・通信・画像の事前生成は不要。
export type Plate = Pick<VehiclePlateData, "number_prefix" | "number_class" | "number_hiragana" | "number_numeric" | "plate_color">;
type Glyph = { width: number; height: number; offset: number };
const WIDTH = 512, HEIGHT = 256, px = (value: number) => value * WIDTH / layout.referenceWidth;
const glyphs = atlas.glyphs as Record<"kanji" | "classification" | "hiragana" | "serial", Record<string, Glyph>>;
// 地・文字・縁。色の値は VehiclePlate.tsx と同じ。
const SCHEMES: Record<string, [number, number, number]> = { black: [0x000000, 0xe8d44d, 0xb8a038], yellow: [0xf2c50f, 0x151515, 0xa8880a], white: [0xf4f5f1, 0x17603e, 0x9aa0a6], green: [0x0a5a40, 0xffffff, 0xd5d9de] };
let ink: Uint8Array | undefined;
function inkData() {
  if (!ink) { const text = atob(atlas.zlib), bytes = new Uint8Array(text.length); for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i); ink = unzlibSync(bytes); }
  return ink;
}
const widest = (set: Record<string, Glyph>) => Math.max(...[..."0123456789"].map(c => set[c]?.width ?? 0));

/** 上の行と下の行の字の位置。字形が無い・番号が欠けているときは null（別の番号を出さない）。 */
function place(plate: Plate) {
  const region = [...(plate.number_prefix ?? "").trim()], classification = [...(plate.number_class ?? "").trim()], kana = (plate.number_hiragana ?? "").trim();
  const digits = (plate.number_numeric ?? "").replace(/\D/g, "").slice(0, 4);
  if (!region.length || !classification.length || !digits) return null;
  const { top, bottom } = layout, out: { glyph: Glyph; left: number; top: number }[] = [];
  const put = (glyph: Glyph, left: number, y: number) => out.push({ glyph, left: Math.round(left), top: Math.round(y) });
  const names = region.map(c => glyphs.kanji[`${region.join("")}_${c}`] ?? glyphs.kanji[c]), kanaGlyph = glyphs.hiragana[kana];
  const small = classification.map(c => glyphs.classification[c]);
  if (names.some(g => !g) || small.some(g => !g) || !kanaGlyph) return null;
  const slot = widest(glyphs.classification), nameWidth = names.reduce((sum, g) => sum + g.width, 0) + px(top.regionGap) * (names.length - 1), classWidth = slot * small.length + px(top.classificationGap) * (small.length - 1);
  const start = (WIDTH - nameWidth - px(top.groupGap) - classWidth) / 2; let left = start;
  for (const glyph of names) { put(glyph, left, px(top.top)); left += glyph.width + px(top.regionGap); }
  left = start + nameWidth + px(top.groupGap);
  for (const glyph of small) { put(glyph, left + (slot - glyph.width) / 2, px(top.top)); left += slot + px(top.classificationGap); }
  const serial = digits.padStart(4, "・"), row = [serial[0], serial[1], digits.length === 4 ? "-" : null, serial[2], serial[3]], digitSlot = widest(glyphs.serial);
  const slots = row.map((_, i) => i === 2 ? glyphs.serial["-"].width : digitSlot), high = px(bottom.serialHeight), y = HEIGHT - px(bottom.bottom) - high;
  left = Math.round((WIDTH - kanaGlyph.width - px(bottom.kanaGap) - slots.reduce((a, b) => a + b, 0) - px(bottom.serialGap) * 4) / 2);
  put(kanaGlyph, left, y + (high - kanaGlyph.height) / 2); left += kanaGlyph.width + px(bottom.kanaGap);
  row.forEach((c, i) => { if (c) { const g = glyphs.serial[c]; put(g, left + (slots[i] - g.width) / 2, y + (high - g.height) / 2); } left += slots[i] + px(bottom.serialGap); });
  return out;
}
export const canDrawPlate = (plate: Plate) => place(plate) !== null;

/** 512×256のRGBA（上から下）。描けない番号は文字の無い面にする。 */
export function composePlate(plate: Plate) {
  const [ground, text, frame] = (SCHEMES[plate.plate_color ?? "black"] ?? SCHEMES.black).map(c => [c >> 16, (c >> 8) & 255, c & 255]);
  const out = new Uint8Array(WIDTH * HEIGHT * 4), data = inkData();
  const mix = (i: number, color: number[], k: number) => { for (let c = 0; c < 3; c++) out[i + c] = Math.round(out[i + c] + (color[c] - out[i + c]) * k); };
  const inside = (x: number, y: number, inset: number, radius: number) => { const dx = Math.max(Math.abs(x - WIDTH / 2) - (WIDTH / 2 - inset - radius), 0), dy = Math.max(Math.abs(y - HEIGHT / 2) - (HEIGHT / 2 - inset - radius), 0); return T.MathUtils.clamp(radius - Math.hypot(dx, dy) + .5, 0, 1); };
  const edge = px(layout.borderWidth), line = px(layout.insetWidth) / 2, round = px(layout.cornerRadius), inner = px(layout.cornerRadius - layout.borderWidth / 2), bolt = px(layout.bolt.innerDiameter / 2);
  const shade = ground.map(c => c < 128 ? c + 26 : c - 26), hole = ground.map(c => c < 128 ? c + 40 : c - 40);
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
    const i = (y * WIDTH + x) * 4, cx = x + .5, cy = y + .5; out[i + 3] = 255;
    mix(i, frame, inside(cx, cy, 0, round)); mix(i, shade, inside(cx, cy, edge - line, inner + line)); mix(i, ground, inside(cx, cy, edge + line, inner - line));
    for (const bx of [px(layout.bolt.centerX), WIDTH - px(layout.bolt.centerX)]) mix(i, hole, T.MathUtils.clamp(bolt - Math.hypot(cx - bx, cy - px(layout.bolt.centerY)) + .5, 0, 1));
  }
  for (const { glyph, left, top } of place(plate) ?? []) {
    for (let y = 0; y < glyph.height; y++) for (let x = 0; x < glyph.width; x++) {
      const tx = left + x, ty = top + y; if (tx < 0 || tx >= WIDTH || ty < 0 || ty >= HEIGHT) continue;
      mix((ty * WIDTH + tx) * 4, text, data[glyph.offset + y * glyph.width + x] / 255);
    }
  }
  return out;
}

export function createPlateTexture(plate: Plate) {
  const image = composePlate(plate), row = WIDTH * 4, pixels = new Uint8Array(image.length);
  for (let y = 0; y < HEIGHT; y++) pixels.set(image.subarray(y * row, (y + 1) * row), (HEIGHT - 1 - y) * row);
  const texture = new T.DataTexture(pixels, WIDTH, HEIGHT, T.RGBAFormat);
  texture.colorSpace = T.SRGBColorSpace; texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter; texture.generateMipmaps = true; texture.needsUpdate = true;
  texture.name = [plate.number_prefix, plate.number_class, plate.number_hiragana, plate.number_numeric].filter(Boolean).join(" ");
  return texture;
}

/** 前後のナンバーを付け、番号だけを差し替える関数を返す。 */
export function addVehiclePlates(parent: T.Object3D, plate: Plate, at: Record<"front" | "rear", number[]>) {
  const material = new T.MeshBasicMaterial({ map: createPlateTexture(plate), toneMapped: false });
  material.name = "Plate Lettering";
  // 原本の前後プレートに重ねる。車体groupへ付けてサスペンションの動きに追従。
  for (const [side, angle] of [["front", 0], ["rear", Math.PI]] as const) {
    const [x, y, z] = at[side];
    const mesh = new T.Mesh(new T.PlaneGeometry(.33, .165), material);
    mesh.name = `plate-${side}`; mesh.position.set(x, y, z); mesh.rotation.y = angle; parent.add(mesh);
  }
  return (next: Plate) => { material.map?.dispose(); material.map = createPlateTexture(next); };
}
