import { expect, it } from "vitest";
import { PARKING_NOTICE_DEFAULTS, parkingDueAt, parkingReminderTimes } from "./parkingNotice";

const jst = (iso: string) => new Date(iso).toLocaleString("sv-SE", { timeZone: "Asia/Tokyo" }).slice(5, 16);
const run = (works: [string | null, string | null][], patch = {}, start = "2026-12-28T08:00:00+09:00") =>
  parkingReminderTimes({ ...PARKING_NOTICE_DEFAULTS, ...patch }, start, works.map(([startTime, endTime]) => ({ date: "2026-12-28", startTime, endTime }))).map(jst);

it("終了予定から設定した時間のあとに知らせる", () => {
  expect(run([["08:00:00", "18:00:00"]])).toEqual(["12-28 19:00"]);
  expect(run([["08:00", "18:00"]], { parkingReminderMinutes: 0 })).toEqual(["12-28 18:00"]);
});
it("予定が複数ある日は、一番遅い終了予定を使う", () => expect(run([["08:00", "12:00"], ["13:00", "20:00"], ["09:00", null]])).toEqual(["12-28 21:00"]));
it("終了予定がない日は、稼働開始から数える", () => {
  expect(run([])).toEqual(["12-28 18:00"]);
  expect(run([["08:00", null]], { parkingReminderWorkHours: 12 })).toEqual(["12-28 20:00"]);
});
it("日をまたぐ予定は翌日の終了として扱う", () => expect(run([["22:00", "05:00"]], {}, "2026-12-28T21:50:00+09:00")).toEqual(["12-29 06:00"]));
it("終了予定のあとに始めた稼働は、稼働開始から数える", () => expect(run([["08:00", "18:00"]], {}, "2026-12-28T18:30:00+09:00")).toEqual(["12-29 04:30"]));
it("くり返しは3回まで。オフなら鳴らさない", () => {
  expect(run([["08:00", "18:00"]], { parkingReminderRepeatMinutes: 30 })).toEqual(["12-28 19:00", "12-28 19:30", "12-28 20:00", "12-28 20:30"]);
  expect(run([["08:00", "18:00"]], { parkingReminderEnabled: false })).toEqual([]);
});
it("日付が変わる前に始めた便も、遅れて始めた前日の夜の便も、その便の終了予定で決める", () => {
  const due = (startedAt: string, works: { date: string; startTime: string; endTime: string }[]) => new Date(parkingDueAt(`${startedAt}+09:00`, works, 60, 10)).toISOString();
  const next = { date: "2026-12-30", startTime: "00:30", endTime: "09:00" }, night = { date: "2026-12-29", startTime: "22:00", endTime: "05:00" };
  expect(due("2026-12-29T23:40:00", [next])).toBe("2026-12-30T01:00:00.000Z");
  expect(due("2026-12-29T23:40:00", [{ ...next, startTime: "08:00" }])).toBe("2026-12-30T00:40:00.000Z");
  expect(due("2026-12-30T00:10:00", [night, { ...night, date: "2026-12-30" }])).toBe("2026-12-29T21:00:00.000Z");
});
