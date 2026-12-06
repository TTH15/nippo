import { describe, expect, it } from "vitest";
import { groupShiftExportCourses } from "./groupCourses";

const entry = (courseId: string, cycleNo: number, label = "久御山Amazon") => ({
  courseId, cycleNo, label, vehicle: { kind: "none" as const }, color: "#f59e0b", activeCycleNos: [1, 2], cycleBadge: `C${cycleNo}`,
});

describe("groupShiftExportCourses", () => {
  it("全便の割当はコースを1枚にまとめ、別コースは別札にする", () => {
    expect(groupShiftExportCourses([entry("a", 1), entry("a", 2), entry("b", 1, "豊中Amazon")]))
      .toMatchObject([{ label: "久御山Amazon" }, { label: "豊中Amazon C1" }]);
  });

  it("片便と重複枠は便名を明示して1枚にする", () => {
    expect(groupShiftExportCourses([entry("a", 2), entry("a", 2)]))
      .toMatchObject([{ label: "久御山Amazon C2" }]);
  });
  it("便ごとに車両や他社の番号が違えば便名を残す", () => {
    const external = { kind: "external" as const, company: "見本運送", number: "12-34" };
    for (const first of [{ kind: "none" as const }, { ...external, number: "56-78" }]) {
      expect(groupShiftExportCourses([{ ...entry("a", 1), vehicle: first }, { ...entry("a", 2), vehicle: external }]))
        .toMatchObject([{ label: "久御山Amazon C1", vehicle: first }, { label: "久御山Amazon C2", vehicle: external }]);
    }
  });
});
