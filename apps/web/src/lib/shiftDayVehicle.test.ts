import { describe, expect, it } from "vitest";
import { resolveShiftDayVehicles } from "@repo/core/logic/shiftDayVehicle";

const row = (driver_id: string | null, shift_date: string, vehicle_id: string | null) => ({ driver_id, shift_date, vehicle_id });
describe("1日の配車の引き継ぎ", () => {
  it("先頭コースが未設定でも同日の唯一の車両を全コースで使い、保存行を変更しない", () => {
    const rows = [row("a", "2026-12-07", null), row("a", "2026-12-07", "6290")];
    expect(resolveShiftDayVehicles(rows).map(r => r.vehicle_id)).toEqual(["6290", "6290"]);
    expect(rows[0].vehicle_id).toBeNull();
  });
  it("明示された乗り替えを維持し、3つ目の未設定には推測で埋めない", () => {
    const rows = [row("a", "2026-12-07", "6290"), row("a", "2026-12-07", "6813"), row("a", "2026-12-07", null)];
    expect(resolveShiftDayVehicles(rows)).toEqual(rows);
  });
  it("別の日・別の人・担当なしの枠から車両を引き継がない", () => {
    const rows = [row("a", "2026-12-07", null), row("b", "2026-12-07", "6290"), row("a", "2026-12-08", "6813"), row(null, "2026-12-07", "other")];
    expect(resolveShiftDayVehicles(rows)).toEqual(rows);
  });
  it("他社の会社・番号も引き継ぎ、自社車両との明示的な切替は保持する", () => {
    const external = { ...row("a", "2026-12-07", null), uses_external_vehicle: true, external_vehicle_company: "見本運送", external_vehicle_number: "12-34" };
    expect(resolveShiftDayVehicles([row("a", "2026-12-07", null), external])[0]).toMatchObject(external);
    const rows = [row("a", "2026-12-07", "6290"), external, row("a", "2026-12-07", null)];
    expect(resolveShiftDayVehicles(rows)).toEqual(rows);
  });
});
