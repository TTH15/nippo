// すべて架空の人・車両・電話番号。
import { addDays } from "../../apps/base/src/model/date";
import type { Damage, Handoff, Operator, Person, Photo, Snapshot, Vehicle } from "../../apps/base/src/model/types";

export const TODAY = "2026-12-26";
export const START = Date.parse(`${TODAY}T08:12:00+09:00`);
export const operators: Operator[] = [{ id: "op1", name: "森 彩花", orgId: "org1" }, { id: "op2", name: "藤井 健", orgId: "org1" }, { id: "op3", name: "別会社 進", orgId: "org2" }];
const at = (days: number, time: string) => new Date(`${addDays(TODAY, days)}T${time}:00+09:00`).toISOString();

const people: Person[] = ([
  ["p1", "中村 翔", true], ["p2", "山本 大輔", true], ["p3", "小林 直樹", false], ["p4", "木村 遥", true], ["p5", "清水 亮", true], ["p6", "長谷川 健太郎", false], ["p7", "石田 舞", true],
] as const).map(([id, name, photoRequired]) => ({ id, name, photoRequired }));

const vehicle = (id: string, region: string, cls: string, kana: string, number: string, model: string, extra: Partial<Vehicle> = {}): Vehicle => ({
  id, model, plate: { id, number_prefix: region, number_class: cls, number_hiragana: kana, number_numeric: number, plate_color: "black" },
  condition: "ok", borrowed: null, monthly: false, workingPersonId: null, parked: null, keys: [{ id: `${id}-main`, label: "本鍵" }, { id: `${id}-spare`, label: "スペア" }], ...extra,
});
const vehicles = [
  vehicle("v1", "京都", "480", "り", "1024", "スズキ エブリイ"),
  vehicle("v2", "京都", "480", "れ", "2358", "ダイハツ ハイゼット", { parked: { placeId: "g1", slotId: "A3", at: at(-1, "21:30") } }),
  vehicle("v3", "大阪", "480", "り", "3071", "スズキ エブリイ", { workingPersonId: "p2" }),
  vehicle("v4", "京都", "480", "り", "4416", "日産 クリッパー"),
  vehicle("v5", "神戸", "480", "れ", "5280", "ホンダ N-VAN", { borrowed: { company: "架空運輸", until: addDays(TODAY, 3) } }),
  vehicle("v6", "京都", "480", "り", "6139", "スズキ エブリイ", { condition: "broken", conditionReason: "エンジン不調" }),
  vehicle("v7", "滋賀", "480", "り", "7702", "ダイハツ ハイゼット", { monthly: true }),
  vehicle("v8", "京都", "480", "れ", "815", "三菱 ミニキャブ"),
  vehicle("v9", "大阪", "480", "れ", "9047", "マツダ スクラム", { workingPersonId: "p4" }),
];

export function snapshot(scenario: string, photo: (angle: Photo["angle"]) => string): Snapshot {
  if (scenario === "empty") return { vehicles: [], people: [], places: [], assignments: [], handoffs: [] };
  const four = (): Photo[] => (["front", "right", "rear", "left"] as const).map(angle => ({ angle, uri: photo(angle), path: `saved/${angle}` }));
  let n = 0;
  const row = (vehicleId: string, days: number, time: string, from: string | null, to: string | null, extra: Partial<Handoff> = {}): Handoff => ({
    id: `h${++n}`, vehicleId, from, to, vehicleMoved: true, keyIds: [`${vehicleId}-main`], handedAt: at(days, time), receivedAt: at(days, time), operatorName: "藤井 健",
    placeId: to ? null : "g1", slotId: null, dueBackOn: null, acknowledged: true, note: "", photos: four(), correctsId: null, correctionReason: "", cancelled: false, ...extra,
  });
  const both = (id: string) => [`${id}-main`, `${id}-spare`];
  return {
    vehicles, people,
    places: [{ id: "g1", name: "伏見車庫", slots: ["A1", "A2", "A3", "A4", "B1", "B2", "B3"].map(label => ({ id: label, label })) }, { id: "g2", name: "南インター車庫", slots: [] }],
    assignments: [
      { vehicleId: "v1", personId: "p1", startsAt: "08:30", untilOn: addDays(TODAY, 2) },
      { vehicleId: "v5", personId: "p3", startsAt: "09:00", untilOn: addDays(TODAY, 5) },
      { vehicleId: "v2", personId: "p5", startsAt: "09:30", untilOn: TODAY },
      { vehicleId: "v4", personId: "p6", startsAt: "10:00", untilOn: TODAY }, { vehicleId: "v4", personId: "p7", startsAt: "17:00", untilOn: TODAY },
    ],
    handoffs: [
      row("v1", -9, "18:20", "p4", null, { keyIds: both("v1"), slotId: "A1" }), row("v1", -4, "08:05", null, "p2", { dueBackOn: addDays(TODAY, -2) }), row("v1", -2, "19:10", "p2", null, { slotId: "A2", note: "左後ろのドアにすり傷" }),
      row("v2", -5, "07:50", null, "p4", { dueBackOn: addDays(TODAY, -2) }),
      row("v3", -1, "08:00", null, "p2", { dueBackOn: TODAY, keyIds: both("v3") }),
      row("v4", -3, "08:10", null, "p1", { dueBackOn: addDays(TODAY, -1), keyIds: both("v4") }), row("v4", -1, "19:40", "p1", null, { slotId: "A4" }),
      row("v5", -6, "18:00", "p5", null, { keyIds: both("v5"), slotId: "B1" }),
      row("v6", -2, "20:15", "p7", null, { keyIds: both("v6"), slotId: "B3", note: "エンジンがかからない" }),
      row("v7", -40, "09:00", null, "p6", { keyIds: both("v7") }),
    ],
  };
}

/** 台帳に登録済みの傷。左後ろのすり傷は、山本さんに渡してから戻るまでに見つかったもの。 */
export const damages = (photo: (angle: Photo["angle"]) => string): (Damage & { vehicleId: string })[] => [
  { id: "d1", vehicleId: "v1", angle: "left", x: 0.72, y: 0.6, uri: photo("extra"), viewPath: "saved/left", viewUri: photo("left"), isNew: true, note: "左後ろのドアにすり傷", foundAt: at(-2, "19:10"), operatorName: "藤井 健", since: at(-4, "08:05"), holders: [{ id: "p2", name: "山本 大輔" }] },
  { id: "d2", vehicleId: "v1", angle: "front", x: 0.3, y: 0.72, uri: photo("extra"), viewPath: "saved/front", viewUri: photo("front"), isNew: false, note: "", foundAt: at(-9, "18:20"), operatorName: "藤井 健", since: null, holders: [] },
];
