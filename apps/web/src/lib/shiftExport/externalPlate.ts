import type { VehiclePlateData } from "@repo/core/types";

/** 登録文字列はそのまま保存し、プレートとして読める値だけを分解する。 */
export function externalPlateData(raw: string): VehiclePlateData | null {
  const text = raw.normalize("NFKC").trim().replace(/[‐‑−]/g, "-");
  const full = /^([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々ー]+)\s*([0-9A-Z]{1,3})\s*([ぁ-ゖA-Z])\s*(.+)$/iu.exec(text);
  const serial = (full?.[4] ?? text).replace(/[・.\s]/g, "");
  if (!/^(?:\d{1,4}|\d{2}-\d{2})$/.test(serial)) return null;
  return {
    id: "", plate_color: "black",
    number_prefix: full?.[1], number_class: full?.[2], number_hiragana: full?.[3],
    number_numeric: serial,
  };
}
