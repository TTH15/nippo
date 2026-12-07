type RGB = readonly [number, number, number];
const INK: RGB = [15, 23, 42];
const FALLBACK: RGB = [100, 116, 139];

function parseColor(value?: string | null): RGB {
  const hex = value?.trim().replace(/^#/, "");
  if (!hex || !/^(?:[\da-f]{3}|[\da-f]{6})$/i.test(hex)) return FALLBACK;
  const full = hex.length === 3 ? [...hex].map(c => c + c).join("") : hex;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}
const mix = (color: RGB, base: RGB, ratio: number): RGB => {
  const channel = (i: number) => Math.round(color[i] * ratio + base[i] * (1 - ratio));
  return [channel(0), channel(1), channel(2)];
};
const hex = (color: RGB) => "#" + color.map(channel => channel.toString(16).padStart(2, "0")).join("");
const luminance = (color: RGB) => color.reduce((sum, channel, i) => {
  const value = channel / 255;
  return sum + [0.2126, 0.7152, 0.0722][i] * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
}, 0);

/** コース色の淡い背景と濃い文字。小さい名称でもコントラスト比7以上を保つ。 */
export function courseLabelColors(value?: string | null): { backgroundColor: string; color: string } {
  const source = parseColor(value);
  // 暗い登録色ほど白を多く混ぜ、背景だけが重くならないようにする。
  const background = mix(source, [255, 255, 255], 0.1 + 0.14 * luminance(source));
  const ink = mix(source, INK, 0.2);
  const contrast = (luminance(background) + 0.05) / (luminance(ink) + 0.05);
  return { backgroundColor: hex(background), color: hex(contrast >= 7 ? ink : INK) };
}
