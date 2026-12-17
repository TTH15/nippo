import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const root = path.resolve(__dirname, "../..");

// 選択欄の矢印と右枠の間は必ず空ける（AGENTS.md「UIの共通ルール」）。
it("標準の選択欄の矢印は、全画面で右枠から離す", () => {
  const css = readFileSync(path.join(root, "app/globals.css"), "utf8");
  const rule = css.match(/select:not\(\[multiple\]\):not\(\[size\]\):not\(\.appearance-none\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
  expect(rule).toContain("background-position: right 0.75rem center");
  expect(rule).toContain("padding-right: 2rem");
});

it("矢印を自前で描く選択欄は、右に余白を取る", () => {
  const found = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter(file => /\.tsx$/.test(file) && !/\.test\.tsx$/.test(file))
    .flatMap(file => [...readFileSync(path.join(root, file), "utf8").matchAll(/<select\b[\s\S]*?<option/g)]
      .filter(([tag]) => tag.includes("appearance-none") && !/\bpr-(?:8|9|10|12)\b/.test(tag)).map(() => file));
  expect(found).toEqual([]);
});
