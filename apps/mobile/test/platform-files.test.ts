import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Metro は拡張子ごと（ts → tsx）に探す。X.ts があると X.ios.tsx は選ばれず、端末では空の実体が動く。
const roots = [path.join(__dirname, "../src"), path.join(__dirname, "../ui-preview"), path.join(__dirname, "../../base/src")];
const files = roots.filter(existsSync).flatMap(root => readdirSync(root, { recursive: true, encoding: "utf8" }).map(file => path.join(root, file)));

describe("端末別のファイル", () => {
  it("共通ファイルが端末別の実体を隠さない", () => {
    const variants = files.filter(file => /\.(ios|android|native)\.tsx$/.test(file));
    expect(variants.length).toBeGreaterThan(0);
    expect(variants.filter(file => existsSync(file.replace(/\.(ios|android|native)\.tsx$/, ".ts")))).toEqual([]);
  });
});
