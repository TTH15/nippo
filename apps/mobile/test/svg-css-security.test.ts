import { createRequire } from "node:module";
import { expect, it } from "vitest";
// react-native-svgのCommonJS経路と同じエンジンで、修正版パーサーとの互換性を確認する。
const require = createRequire(import.meta.url);
const parser = require("css-what") as typeof import("css-what");
const select = require("css-select") as typeof import("css-select");
const { Element } = require("domhandler") as typeof import("domhandler");

it("SVGのタグ・クラス・属性・疑似クラスを既存のCSSエンジンで選択できる", () => {
  const rect = new Element("rect", { class: "accent", "data-kind": "parcel" });
  const circle = new Element("circle", { class: "accent" });
  const root = new Element("svg", { id: "root" }, [rect, circle]);
  rect.parent = root;
  circle.parent = root;
  for (const selector of ["svg > rect.accent", "[data-kind='parcel']", ".accent:not(circle)", "svg :is(rect)"]) {
    expect(select.selectAll(selector, [root], { xmlMode: true })).toEqual([rect]);
  }
  expect(select.selectAll(".accent", [root], { xmlMode: true })).toEqual([rect, circle]);
});
it("CSSの構造記号をセレクター名へ混ぜてもルール境界として再出力しない", () => {
  expect(parser.stringify(parser.parse(String.raw`.scope\{\} body`))).toBe(String.raw`.scope\{\} body`);
  expect(() => parser.parse(".scope }body{color:red}x")).toThrow();
});
it("深い疑似クラスの解析・再出力でコールスタックを使い切らない", () => {
  const selector = ":not(".repeat(10_000) + "rect" + ")".repeat(10_000);
  expect(parser.stringify(parser.parse(selector))).toBe(selector);
});
