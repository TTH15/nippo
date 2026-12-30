import { expect, it } from "vitest";
import { lateCheckIns, missingParking, OPERATOR_ALERT_DEFAULTS, type AlertSession, type AlertWork } from "./operatorAlert";

const at = (iso: string) => Date.parse(`${iso}+09:00`);
const on = { ...OPERATOR_ALERT_DEFAULTS, alertCheckInEnabled: true, alertParkingEnabled: true };
const work = (patch: Partial<AlertWork> = {}): AlertWork => ({ driverId: "a", label: "A", date: "2026-12-30", startTime: "08:00:00", endTime: "17:00:00", ...patch });
const session = (startedAt: string, open: boolean, driverId = "a"): AlertSession => ({ id: `s-${startedAt}`, driverId, startedAt: new Date(at(startedAt)).toISOString(), open });
const late = (now: string, works = [work()], sessions: AlertSession[] = []) => lateCheckIns(on, works, sessions, at(now)).map(s => s.driverId);

it("集合時刻から決めた時間がたつまでは知らせず、古い分もまとめて送らない", () => {
  expect(late("2026-12-30T08:14:59")).toEqual([]);
  expect(late("2026-12-30T08:15:00")).toEqual(["a"]);
  expect(late("2026-12-30T11:14:59")).toEqual(["a"]);
  expect(late("2026-12-30T11:15:00")).toEqual([]);
  expect(lateCheckIns(OPERATOR_ALERT_DEFAULTS, [work()], [], at("2026-12-30T09:00:00"))).toEqual([]);
});
it("出勤した人・稼働中の人は除き、前日に終えた稼働は今日の出勤に数えない", () => {
  const now = "2026-12-30T08:20:00";
  expect(late(now, [work()], [session("2026-12-30T07:40:00", false)])).toEqual([]);
  expect(late(now, [work()], [session("2026-12-29T07:40:00", true)])).toEqual([]);
  expect(late(now, [work()], [session("2026-12-29T07:40:00", false)])).toEqual(["a"]);
  expect(late(now, [work()], [session("2026-12-30T07:40:00", false, "b")])).toEqual(["a"]);
});
it("1日に複数の便があれば最初の集合だけを見て、集合時刻がない予定は数えない", () => {
  expect(late("2026-12-30T13:20:00", [work(), work({ startTime: "13:00" })])).toEqual([]);
  expect(late("2026-12-30T08:20:00", [work({ startTime: null })])).toEqual([]);
});
it("日付をまたいでも前日の予定を見る", () => {
  expect(late("2026-12-31T00:10:00", [work({ startTime: "23:50" })])).toEqual(["a"]);
});
it("駐車の記録は、終了予定から決めた時間がたった稼働中の人だけ", () => {
  const parked = (now: string, works: AlertWork[], sessions: AlertSession[]) => missingParking(on, works, sessions, at(now)).length;
  const open = [session("2026-12-30T07:40:00", true)];
  expect(parked("2026-12-30T18:59:00", [work()], open)).toBe(0);
  expect(parked("2026-12-30T19:00:00", [work()], open)).toBe(1);
  expect(parked("2026-12-30T19:00:00", [work()], [session("2026-12-30T07:40:00", false)])).toBe(0);
  expect(parked("2026-12-30T19:39:00", [], open)).toBe(0);
  expect(parked("2026-12-30T19:40:00", [work({ driverId: "b" })], open)).toBe(1);
  expect(parked("2027-01-05T08:00:00", [work()], open)).toBe(0);
});
