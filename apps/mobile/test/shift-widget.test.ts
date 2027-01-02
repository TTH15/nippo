import { beforeEach, expect, it, vi } from "vitest";
import type { MeShift } from "@repo/core/types";
const mock = vi.hoisted(() => ({ token: "a" as string | null, set: vi.fn(), fetch: vi.fn() }));
vi.mock("@repo/core/api", () => ({ apiFetch: mock.fetch }));
vi.mock("@repo/core/auth", () => ({ getToken: () => mock.token }));
vi.mock("../src/widgets/ShiftWidget", () => ({ setShiftWidget: mock.set }));
import { orNull, shiftTimeline, widgetPlate, withoutNull } from "../src/widgets/shiftDays";
import { clearShiftWidget, refreshShiftWidget } from "../src/widgets/shiftWidgetSync";
const now = Date.parse("2026-12-30T22:10:00Z"); // 日本時間 12/31 7:10
const shift = (date: string, more: Partial<MeShift> = {}): MeShift => ({ shift_date: date, course_name: "中央", course_color: "#fde68a", slot: 1, vehicle: null, meeting_time: "07:30:00", ...more });
beforeEach(() => { mock.token = "a"; mock.set.mockReset(); mock.fetch.mockReset(); });

it("日本時間の0時で次の日へ切り替え、期間を過ぎたら予定を出さない", () => {
  const entries = shiftTimeline([shift("2026-12-31"), shift("2027-01-01", { course_name: "西" })], now);
  expect(entries).toHaveLength(8);
  expect(entries[0]).toMatchObject({ date: new Date(now), props: { day: { label: "12月31日（木）", asOf: "12/31 7:10", shifts: [{ course: "中央", time: "7:30" }] } } });
  expect(entries[1].date.toISOString()).toBe("2026-12-31T15:00:00.000Z");
  expect(entries[1].props.day).toMatchObject({ label: "1月1日（金）", shifts: [{ course: "西" }] });
  expect(entries[2].props).toMatchObject({ shown: true, day: { shifts: [] } });
  expect(entries[7]).toEqual({ date: new Date("2027-01-06T15:00:00Z"), props: { shown: false, day: null } });
});
it("集合が早い順に2件まで出し、残りは件数にする", () => {
  const day = shiftTimeline([shift("2026-12-31", { course_name: "夜", meeting_time: null }), shift("2026-12-31", { course_name: "夕", meeting_time: "17:00" }), shift("2026-12-31")], now)[0].props.day!;
  expect(day.shifts.map(s => s.course)).toEqual(["中央", "夕"]); expect(day.more).toBe(1);
});
it("登録色の上で読める文字色にする", () => {
  const colors = ["#fde68a", "#15181c", null].map(course_color => shiftTimeline([shift("2026-12-31", { course_color })], now)[0].props.day!.shifts[0]);
  expect(colors.map(c => c.courseFg)).toEqual(["#15181c", "#ffffff", "#15181c"]);
});
it("ナンバーは登録された色で出し、未登録なら番号を作らない", () => {
  const plate = { id: "v", number_prefix: "京都", number_class: "480", number_hiragana: "れ", number_numeric: "1234" };
  expect(widgetPlate(plate)).toEqual({ top: "京都 480", kana: "れ", serial: "12-34", bg: "#000000", fg: "#e8d44d" });
  expect(widgetPlate({ ...plate, number_numeric: "7", plate_color: "yellow" })).toMatchObject({ serial: "・・・7", bg: "#f2c50f" });
  expect(widgetPlate({ id: "v" })).toBeNull();
});
it("名前・電話・売上など、渡すと決めた項目のほかは出さない", () => {
  const day = shiftTimeline([{ ...shift("2026-12-31"), driver_name: "山田", phone: "090", reward: 9000 } as MeShift], now)[0].props.day!;
  expect(Object.keys(day.shifts[0]).sort()).toEqual(["course", "courseBg", "courseFg", "place", "plate", "time"]);
});
it("表示の部品を作れなくても、アプリを止めない", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(orNull(() => { throw new Error("native"); })).toBeNull(); expect(orNull(() => 1)).toBe(1);
  warn.mockRestore();
});
it("iOSへ渡す前に、値のない項目を取り除く", () => {
  const entries = shiftTimeline([shift("2026-12-31")], now).map(e => withoutNull(e.props));
  expect(JSON.stringify(entries)).not.toContain("null");
  expect(entries[0].day!.shifts[0]).not.toHaveProperty("plate"); expect(entries[7]).toEqual({ shown: false });
});
it("7日分を取り、待つ間に別の人へ替わったら書かない", async () => {
  mock.fetch.mockResolvedValue({ shifts: [] }); await refreshShiftWidget(now);
  expect(mock.fetch).toHaveBeenCalledWith("/api/me/shifts?start=2026-12-31&end=2027-01-06"); expect(mock.set).toHaveBeenCalledOnce();
  mock.fetch.mockImplementation(async () => { mock.token = "b"; return { shifts: [] }; }); await refreshShiftWidget(now);
  expect(mock.set).toHaveBeenCalledOnce();
});
it("読めなければ前の内容を残し、ログアウトでは消す", async () => {
  mock.fetch.mockRejectedValue(new Error("offline")); await expect(refreshShiftWidget(now)).rejects.toThrow(); expect(mock.set).not.toHaveBeenCalled();
  clearShiftWidget(); expect(mock.set.mock.calls[0][0]).toMatchObject([{ props: { shown: false, day: null } }]);
  mock.set.mockImplementation(() => { throw new Error("native"); }); expect(clearShiftWidget).not.toThrow();
});
