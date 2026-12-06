import { describe, expect, it } from "vitest";
import { externalPlateData } from "./externalPlate";

describe("他社車両のプレート", () => {
  it.each(["京都 481 り 12-34", "京都４８１り１２－３４"])("地域と分類とかなを含む %s", raw => {
    expect(externalPlateData(raw)).toMatchObject({ number_prefix: "京都", number_class: "481", number_hiragana: "り", number_numeric: "12-34" });
  });
  it.each(["12-34", "0123", "・７"])("数字だけの %s に地域・かなを補わない", raw => {
    const plate = externalPlateData(raw);
    expect(plate?.number_numeric).toBeTruthy();
    expect(plate?.number_prefix).toBeUndefined();
    expect(plate?.number_class).toBeUndefined();
    expect(plate?.number_hiragana).toBeUndefined();
  });
  it.each(["X-001", "12345", ""])("社内番号など %s の一部を切り取らない", raw => {
    expect(externalPlateData(raw)).toBeNull();
  });
});
