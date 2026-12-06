import { isJapanPublicHolidayYmd } from "@/lib/japanHolidays";
import type { VehiclePlateData } from "@/lib/components/VehiclePlate";
import type { ShiftLeaseMode } from "@/lib/shiftLease";

// ============================================================
// シフト表エクスポートの素データ。画面の描画と画像化で同じものを使う。
//   旧 shiftPdf.ts は座標を手で置いていたためプレートが文字列だった。
//   ここでは車両を VehiclePlateData のまま持ち、実物のプレートを描けるようにする。
//   ★枚数では分けない。横長・縦長になっても1枚に収める（2026-09-19 ユーザー指定）。
// ============================================================

export type ShiftExportVehicle =
  | { kind: "fleet"; plate: VehiclePlateData }
  | { kind: "external"; company?: string | null; number?: string | null }
  | { kind: "none" };

export function exportVehicleKey(vehicle: ShiftExportVehicle) {
  if (vehicle.kind === "fleet") return vehicle.plate.id;
  if (vehicle.kind === "external") return JSON.stringify(["external", vehicle.company ?? "", vehicle.number ?? ""]);
  return "none";
}

export type ShiftExportCourse = { label: string; color: string; slotLabel?: string; vehicle: ShiftExportVehicle };
export type ShiftExportCell =
  | { kind: "timeline"; labels: { label: string; color: string }[]; runs: { vehicle: ShiftExportVehicle; time?: string }[]; requestedOff: boolean }
  | { kind: "off" } // 希望休
  | { kind: "rest" } // 非稼働
  | { kind: "spot"; names: string[]; requestedOff?: boolean }
  | { kind: "courses"; courses: ShiftExportCourse[]; requestedOff?: boolean };

export type ShiftExportDay = {
  iso: string;
  label: string; // "9/3（水）"
  headBg: string;
  headColor: string;
  cellBg?: string;
  workingCount: number;
  surplus: number;
  freePlates: string[];
};

export type ShiftExportRow = {
  driverId: string;
  name: string;
  /** 契約区分（月額リース/日額リース/リースなし）。期間の初日で判定した値 */
  leaseMode: ShiftLeaseMode | null;
  cells: ShiftExportCell[];
};

export type ShiftExportData = {
  title: string;
  subtitle: string;
  days: ShiftExportDay[];
  rows: ShiftExportRow[];
  /** 日付ごとの未割当ドライバー名。空文字なら全員に予定がある */
  unassigned: string[];
};

export function exportDayChrome(dateStr: string): { headBg: string; headColor: string; cellBg?: string } {
  if (isJapanPublicHolidayYmd(dateStr)) {
    return {
      headBg: "#fef2f2",
      headColor: "#b91c1c",
      cellBg: "rgba(254, 242, 242, 0.35)",
    };
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return { headBg: "#f9fafb", headColor: "#6b7280" };
  const local = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
  const w = local.getDay();
  if (w === 0) {
    return { headBg: "#fef2f2", headColor: "#b91c1c", cellBg: "rgba(254, 242, 242, 0.35)" };
  }
  if (w === 6) {
    return { headBg: "#eff6ff", headColor: "#1e40af", cellBg: "rgba(239, 246, 255, 0.45)" };
  }
  return { headBg: "#f9fafb", headColor: "#6b7280" };
}
