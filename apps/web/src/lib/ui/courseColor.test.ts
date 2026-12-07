import { expect, it } from "vitest";
import { courseLabelColors } from "./courseColor";

// sRGBの相対輝度で、出力された文字と背景のコントラストを検査する。
const luminance = (hex: string) => [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255)
  .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);

it("白・黒・高彩度と中間色でも小さい文字のコントラスト比7以上を保つ", () => {
  for (const r of [0, 51, 102, 153, 204, 255]) for (const g of [0, 51, 102, 153, 204, 255]) for (const b of [0, 51, 102, 153, 204, 255]) {
    const source = "#" + [r, g, b].map(c => c.toString(16).padStart(2, "0")).join("");
    const { backgroundColor, color } = courseLabelColors(source);
    const backgroundLuminance = luminance(backgroundColor);
    expect(backgroundLuminance).toBeGreaterThan(0.75);
    expect((backgroundLuminance + 0.05) / (luminance(color) + 0.05)).toBeGreaterThanOrEqual(7);
  }
});

it("短縮色にも対応し、不正・未設定の色は共通の落ち着いた色へ戻す", () => {
  expect(courseLabelColors("#Ff0")).toEqual(courseLabelColors("#FFFF00"));
  for (const value of [null, undefined, "", "transparent", "#12", "var(--missing)"]) {
    expect(courseLabelColors(value)).toEqual(courseLabelColors("#64748b"));
  }
  expect(courseLabelColors("#f59e0b")).not.toEqual(courseLabelColors("#2563eb"));
});
