import { describe, expect, it } from "vitest";
import { isNight, lightsOn, sceneMoves } from "../ui-preview/scene/conditions";
import { canDrawPlate, composePlate } from "../ui-preview/scene/vehicle-plate";
import { VEHICLE_MODEL_IDS, vehicleModel } from "../ui-preview/scene/vehicle-models";

const at = (value: string) => isNight(new Date(`${value}:00+09:00`));
const plate = { number_prefix: "京都", number_class: "480", number_hiragana: "れ", number_numeric: "12-34" };
describe("天気と時刻", () => {
  // 京都の日の出・日の入り: 冬至ごろ 7:01 / 16:48、夏至ごろ 4:43 / 19:14
  it("季節で変わる日の入りを使う", () => {
    expect([at("2026-12-22T06:50"), at("2026-12-22T07:10"), at("2026-12-22T16:40"), at("2026-12-22T17:00")]).toEqual([true, false, false, true]);
    expect([at("2026-06-21T04:33"), at("2026-06-21T04:53"), at("2026-06-21T19:05"), at("2026-06-21T19:25")]).toEqual([true, false, false, true]);
  });
  it("灯火は走行中の夜と雨だけ", () => {
    expect([lightsOn("working", false, "clear"), lightsOn("working", true, "clear"), lightsOn("moving", false, "rain"), lightsOn("idle", true, "rain"), lightsOn("off", true, "rain")]).toEqual([false, true, true, false, false]);
    expect([sceneMoves("idle", "rain"), sceneMoves("off", "clear"), sceneMoves("off", "rain")]).toEqual([false, false, true]);
  });
});
describe("ナンバーの組み立て", () => {
  it("番号が違えば画像も違い、同じなら一致する", () => {
    expect(composePlate(plate)).toEqual(composePlate({ ...plate }));
    expect(composePlate(plate)).not.toEqual(composePlate({ ...plate, number_numeric: "56-78" }));
  });
  it("ひらがなの地名も3文字のまま組み立てる", () => {
    for (const number_prefix of ["神戸", "なにわ", "和泉", "堺", "姫路", "和歌山", "飛鳥", "三重", "四日市", "鈴鹿", "伊勢志摩", "福井", "徳島", "鳥取"]) { expect(canDrawPlate({ ...plate, number_prefix }), number_prefix).toBe(true); expect(composePlate({ ...plate, number_prefix })).not.toEqual(composePlate(plate)); }
  });
  it("分類番号は0から9まで揃っている", () => {
    for (const digit of "0123456789") expect(canDrawPlate({ ...plate, number_class: `48${digit}` }), digit).toBe(true);
  });
  it("業務用と貸渡のかなを描き分ける", () => {
    const drawn = [..."あいうえかきくけこりれわを"].map(number_hiragana => { expect(canDrawPlate({ ...plate, number_hiragana }), number_hiragana).toBe(true); return Buffer.from(composePlate({ ...plate, number_hiragana })).toString("base64"); });
    expect(new Set(drawn).size).toBe(13);
  });
  it("字形の無い地名や欠けた番号を、別の番号で埋めない", () => {
    for (const change of [{ number_prefix: "品川" }, { number_numeric: "" }, { number_hiragana: null }, { number_hiragana: "さ" }, { number_class: "4x0" }]) expect(canDrawPlate({ ...plate, ...change })).toBe(false);
    expect(composePlate({ ...plate, number_prefix: "品川" })).toEqual(composePlate({}));
  });
  it("登録の色を守り、未設定は黒ナンバーにする", () => {
    const ground = (color?: string) => [...composePlate({ ...plate, plate_color: color }).subarray((128 * 512 + 20) * 4, (128 * 512 + 20) * 4 + 3)];
    expect([ground(), ground("black"), ground("yellow")]).toEqual([[0, 0, 0], [0, 0, 0], [242, 197, 15]]);
  });
});
it("全車種に灯火の位置と、2本のワイパーの動きがある", () => {
  for (const id of VEHICLE_MODEL_IDS) {
    const { lamps, wipers, van } = vehicleModel(id);
    expect(lamps.head[2], id).toBeGreaterThan(1.4); expect(lamps.tail[2], id).toBeLessThan(-1.4);
    expect(wipers.map(w => w.length), id).toEqual([9, 9]); expect(wipers.flat().every(q => Math.abs(Math.hypot(...q) - 1) < .001), id).toBe(true);
    expect(van.groups.filter(g => g.name.startsWith("wiper-")).length, id).toBe(2);
  }
});
