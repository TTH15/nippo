import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

// カードや行の端の色の帯は全画面で禁止（AGENTS.md「UIの共通ルール」）。色はチップの背景・枠で示す。
const STRIPE = /\bborder-[lr]-(?:4|8|\[\d+px\])|\bborder(?:Left|Right)(?:Color|Width)\b|\bborder-l-2 border-(?!slate|white|transparent)|\b(?:left|right)-0 (?:[\w-]+ )*w-(?:0\.5|1|1\.5)\b|\bw-(?:0\.5|1|1\.5)\b.*backgroundColor/;

it("カードや行の端に色の帯を付けない", () => {
  const root = path.resolve(__dirname, "../..");
  const found = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter(file => /\.tsx$/.test(file) && !/\.test\.tsx$/.test(file))
    .flatMap(file => readFileSync(path.join(root, file), "utf8").split("\n").flatMap((line, index) => {
      // 矢印を描く三角形と、範囲選択を囲む四角い枠は帯ではない
      const hit = /border-y-(?:transparent|2)\b/.test(line) ? null : line.match(STRIPE);
      return hit ? [`${file}:${index + 1} ${hit[0]}`] : [];
    }));
  expect(found).toEqual([]);
});
