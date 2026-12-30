import * as T from "three";
import { unzlibSync } from "three/examples/jsm/libs/fflate.module.js";
import data from "./assets/town-textures.json";

// 質感画像はscripts/prepare-mobile-town-textures.mjsの手続き生成。読み込み・通信・DOMを使わず、
// Expo GLとブラウザで同じDataTextureにする。
type Name = keyof typeof data.images;
type Raw = { width: number; height: number; channels: number; pixels: Uint8Array };
const decoded = new Map<Name, Raw>();
function raw(name: Name): Raw {
  const hit = decoded.get(name); if (hit) return hit;
  const { width, height, channels, zlib } = data.images[name], text = atob(zlib), bytes = new Uint8Array(text.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i);
  const result = { width, height, channels, pixels: unzlibSync(bytes) }; decoded.set(name, result); return result;
}

function texture(pixels: Uint8Array, width: number, height: number, color = false) {
  const t = new T.DataTexture(pixels as Uint8Array<ArrayBuffer>, width, height, T.RGBAFormat);
  t.wrapS = t.wrapT = T.RepeatWrapping; t.magFilter = T.LinearFilter; t.minFilter = T.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; if (color) t.colorSpace = T.SRGBColorSpace; t.needsUpdate = true; return t;
}

// 明暗だけの画像。頂点色に掛けて使う。
export function surfaceTexture(name: Name) {
  const { width, height, channels, pixels } = raw(name), out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) { out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = pixels[i * channels]; out[i * 4 + 3] = channels === 2 ? pixels[i * 2 + 1] : 255; }
  return texture(out, width, height);
}

// 影。色は頂点側、濃さだけを画像で持つ。
export function shadeTexture() {
  const { width, height, pixels } = raw("dapple"), out = new Uint8Array(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i++) out[i * 4 + 3] = pixels[i];
  return texture(out, width, height);
}

// 下半分=店内、左上=窓、右上=無地。灯る面を1回で描く。
export const LIT = { shop: [.01, .01, .98, .48], glass: [.01, .51, .48, .48], plain: [.75, .75, 0, 0] } as const;
export function litTexture() {
  const size = 256, out = new Uint8Array(size * size * 4).fill(255), shop = raw("shop"), glass = raw("glass");
  for (let y = 0; y < 128; y++) for (let x = 0; x < size; x++) {
    for (let c = 0; c < 3; c++) out[(y * size + x) * 4 + c] = shop.pixels[(y * size + x) * 3 + c];
    if (x < 128) for (let c = 0; c < 3; c++) out[((y + 128) * size + x) * 4 + c] = glass.pixels[y * 128 + x];
  }
  return texture(out, size, size, true);
}

// 地平線の色は霧と同じにし、上へ行くほど濃くする。
export function skyTexture(horizon: string, zenith: string, cloud: string) {
  const { width, height, pixels } = raw("clouds"), out = new Uint8Array(width * height * 4);
  const [low, high, white] = [horizon, zenith, cloud].map(c => { const v = parseInt(c.slice(1), 16); return [v >> 16, (v >> 8) & 255, v & 255]; });
  for (let y = 0; y < height; y++) {
    const rise = Math.pow(y / (height - 1), .75);
    for (let x = 0; x < width; x++) {
      const i = y * width + x, veil = pixels[i] / 255 * .85;
      for (let c = 0; c < 3; c++) { const base = low[c] + (high[c] - low[c]) * rise; out[i * 4 + c] = base + (white[c] - base) * veil; }
      out[i * 4 + 3] = 255;
    }
  }
  const t = texture(out, width, height, true); t.wrapT = T.ClampToEdgeWrapping; return t;
}
