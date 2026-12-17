import { describe, expect, it } from "vitest";
import { coversDate, daysBetween, periodLabel, unavailablePeriods } from "./vehicleUnavailability";

const row = (vehicle_id: string, loan_date: string, note: string | null = null) => ({ vehicle_id, loan_date, note });

describe("使えない期間", () => {
  it("続く日を1つの期間にまとめ、理由か日が途切れたら分ける。終わった期間は出さない", () => {
    const loans = [row("a", "2026-12-31", "故障"), row("a", "2027-01-01", "故障"), row("a", "2027-01-02"), row("a", "2027-01-04"),
      row("b", "2026-12-01"), row("b", "2027-01-05", "整備")];
    expect(unavailablePeriods(loans, [], "2026-12-31")).toEqual([
      { vehicleId: "a", reason: "故障", start: "2026-12-31", end: "2027-01-01" },
      { vehicleId: "a", reason: "貸出", start: "2027-01-02", end: "2027-01-02" },
      { vehicleId: "a", reason: "貸出", start: "2027-01-04", end: "2027-01-04" },
      { vehicleId: "b", reason: "整備", start: "2027-01-05", end: "2027-01-05" },
    ]);
  });
  it("終わり未定は車両の使用不可から作り、廃車は出さない", () => {
    const periods = unavailablePeriods([], [{ id: "a", is_unavailable: true, unavailable_reason: "修理中" }, { id: "b", is_unavailable: true, is_disposed: true }], "2026-12-17");
    expect(periods).toEqual([{ vehicleId: "a", reason: "修理中", start: null, end: null }]);
    expect(coversDate(periods[0], "2030-01-01")).toBe(true);
    expect(periodLabel(periods[0])).toBe("終わり未定");
  });
  it("年をまたぐ日付を数える", () => {
    expect(daysBetween("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(periodLabel({ start: "2026-12-18", end: "2026-12-25" })).toBe("12/18〜12/25");
  });
});
