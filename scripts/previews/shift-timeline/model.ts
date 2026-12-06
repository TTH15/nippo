import { eachDayOfInterval, parseISO, subDays } from "date-fns";
import { dateKey } from "./calendar";
import { computeVehicleBalance } from "@/lib/shiftVehicleBalance";

export const driverGroups = [
  { label: "月額リース", drivers: ["佐藤", "田中", "鈴木"] },
  { label: "日額リース", drivers: ["山本", "井上", "小林", "山口"] },
];
export const drivers = driverGroups.flatMap(group => group.drivers);
// 架空の全休申請。空きセルや車両未割当とは区別する。
export type DriverDay = { driver: string; day: string };
export const initialDaysOff: DriverDay[] = [
  ...["2026-11-07", "2026-11-17", "2026-11-21", "2026-12-03"].map(day => ({ driver: "小林", day })),
  ...["2026-11-08", "2026-11-18", "2026-11-22", "2026-12-04"].map(day => ({ driver: "山口", day })),
];
export type LeaveRequest = DriverDay & { requestedAt: string; releasedAt?: string; releasedBy?: string };
export function seedLeaveRequests(): LeaveRequest[] {
  return initialDaysOff.map(request => ({
    ...request,
    requestedAt: dateKey(subDays(parseISO(request.day), 7)) + "T09:00:00+09:00",
  }));
}
export function requestedOff(requests: DriverDay[], driver: string, day: string) {
  return requests.some(request => request.driver === driver && request.day === day);
}
export const courseHours: Record<string, [number, number]> = {
  "豊中 C1": [480, 720], "豊中 C2": [780, 1020], "吹田集配": [480, 750], "午後集荷": [780, 1080],
};
export const courses = Object.keys(courseHours);
export type Vehicle = { id: string; company: string; number: string };
export const fleet: Vehicle[] = [
  { id: "a", company: "", number: "京都 481 り 39-67" },
  { id: "b", company: "", number: "大阪 480 れ 65-20" },
  { id: "c", company: "見本運送", number: "京都 481 り 12-34" },
  { id: "d", company: "サンプル物流", number: "なにわ 480 れ 56-78" },
  { id: "e", company: "", number: "大阪 481 り 20-68" },
];
export type Kind = "shift" | "loan";
export type Event = { id: string; day: string; driver: string; kind: Kind; value: string; start: number; end: number };

/** 半月表用。貸出は開始順。同じ車だけの日は、貸出枠が分かれていても1枚にまとめる。 */
export function vehicleRuns(loans: Event[]) {
  if (loans.every(loan => loan.value === loans[0].value)) return loans.slice(0, 1);
  const runs: Event[] = [];
  for (const loan of loans) {
    const last = runs.at(-1);
    if (last?.value === loan.value && last.end === loan.start) {
      runs[runs.length - 1] = { ...last, end: loan.end };
    } else {
      runs.push(loan);
    }
  }
  return runs;
}

export function dayStaffing(events: Event[], cars: Vehicle[]) {
  const count = new Set(events.filter(e => e.kind === "shift").map(e => e.driver)).size;
  const ownFleet = cars.filter(car => !car.company);
  let surplus = ownFleet.length;
  // 各開始・終了時点で貸出中の車と車両未割当の稼働を照合し、最も余裕が少ない時間帯を採用。
  for (const minute of new Set(events.flatMap(e => [e.start, e.end]))) {
    const active = events.filter(e => e.start <= minute && minute < e.end);
    const loans = new Map(active.filter(e => e.kind === "loan").map(e => [e.driver, e.value]));
    const balance = computeVehicleBalance({
      fleet: ownFleet,
      workingDriverIds: new Set(active.map(e => e.driver)),
      vehicleOf: driver => ownFleet.find(car => car.id === loans.get(driver))?.id,
      isExternal: driver => cars.some(car => car.id === loans.get(driver) && !!car.company),
    });
    surplus = Math.min(surplus, balance.surplus);
  }
  return { count, balance: { surplus } };
}
export function clock(minutes: number) {
  return [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, "0")).join(":");
}
export function duration(e: Event) {
  return e.start === 0 && e.end === 1440 ? "終日" : `${clock(e.start)}〜${clock(e.end)}`;
}
export function seed(): Event[] {
  const events: Event[] = [];
  const dates = eachDayOfInterval({ start: parseISO("2026-11-01"), end: parseISO("2026-12-31") });
  for (const date of dates) {
    if (date.getDay() === 0) continue;
    const day = dateKey(date);
    const add = (driver: string, kind: Kind, value: string, start: number, end: number) =>
      events.push({ id: `${day}-${driver}-${kind}-${start}`, day, driver, kind, value, start, end });
    for (const driver of drivers.slice(0, 2)) {
      add(driver, "shift", "豊中 C1", 480, 720);
      add(driver, "shift", "豊中 C2", 780, 1020);
    }
    add("佐藤", "loan", "b", 0, 1440);
    add("田中", "loan", "a", 450, 750);
    add("田中", "loan", "c", 750, 1050);
    add("鈴木", "shift", "午後集荷", 780, 1080);
    add("鈴木", "loan", "a", 750, 1110);
    add("山本", "shift", "吹田集配", 480, 750);
    add("山本", "loan", "e", 450, 750);
    add("井上", "shift", "午後集荷", 780, 1050);
    add("井上", "loan", "e", 780, 1080);
    if (date.getDate() % 2 === 0) {
      add("小林", "shift", "吹田集配", 540, 960);
      add("小林", "loan", "d", 0, 1440);
    } else {
      add("山口", "shift", "豊中 C1", 480, 720);
    }
  }
  return events;
}
export function conflict(draft: Event, events: Event[], daysOff: DriverDay[]) {
  if (draft.kind === "shift" && requestedOff(daysOff, draft.driver, draft.day)) return "この日は希望休です。";
  if (!draft.value || !Number.isFinite(draft.start) || !Number.isFinite(draft.end) ||
      draft.start < 0 || draft.end > 1440 || draft.start >= draft.end) return "開始と終了の時刻を確認してください。";
  const hit = events.find(e => e.day === draft.day && e.kind === draft.kind && e.id !== draft.id &&
    e.start < draft.end && draft.start < e.end && (e.driver === draft.driver || (draft.kind === "loan" && e.value === draft.value)));
  if (!hit) return "";
  if (hit.driver !== draft.driver) return `${hit.driver}さんが ${duration(hit)} にこの車を使用します。`;
  return `${hit.driver}さんの${draft.kind === "loan" ? "車両の使用時間" : "シフト"}（${duration(hit)}）と重なっています。`;
}
