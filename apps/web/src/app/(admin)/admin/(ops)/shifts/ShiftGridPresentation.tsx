import type { CSSProperties } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCar, faUser } from "@fortawesome/free-solid-svg-icons";
import { isJapanPublicHolidayYmd } from "@/lib/japanHolidays";
import { formatVehicleBalance } from "@/lib/shiftVehicleBalance";

/** 日ヘッダーの「人 N ／ 車 ±N」。人はアイコン＋人数、車は余りを +N（緑）・不足を −N（赤）・ちょうどを 0（灰）で示す。
 *  色だけに頼らず符号も付け、読み上げ・hover には全文を渡す。 */
export function DayHeadcount({ count, balance, size = "sm", onOpenVehicles }: { count: number; balance?: { surplus: number }; size?: "sm" | "md"; onOpenVehicles?: () => void }) {
  const surplus = balance?.surplus ?? 0;
  const balanceLabel = balance ? formatVehicleBalance(balance) : "";
  // 日付が主役。人・車は日付と同じ太さ（medium）・一回り小さい文字で、色は不足の赤だけを強く出す
  const tone = surplus < 0 ? "text-red-600" : surplus > 0 ? "text-emerald-600" : "text-slate-400";
  const text = size === "md" ? "text-[12px]" : "text-[10.5px]";
  const icon = size === "md" ? "h-3 w-3 opacity-70" : "h-2.5 w-2.5 opacity-70";
  const vehicles = <>
    <FontAwesomeIcon icon={faCar} className={icon} aria-hidden />
    {surplus > 0 ? `+${surplus}` : surplus < 0 ? `−${-surplus}` : "0"}
  </>;
  // 車は押せるが、人数と同じ並びなので枠は付けない（片方だけ枠があると別物に見える）。押せる範囲は余白で確保する
  return (
    <span className={`flex items-center justify-center ${onOpenVehicles ? "gap-1" : "gap-2.5"} leading-none mt-1.5 ${text} font-medium tabular-nums`} aria-label={`稼働 ${count} 人${balance ? `、${balanceLabel}` : ""}`}>
      <span className={`inline-flex items-center gap-1 ${count > 0 ? "text-slate-500" : "text-slate-300"}`} title={`稼働 ${count} 人`}>
        <FontAwesomeIcon icon={faUser} className={icon} aria-hidden />
        {count}
      </span>
      {balance && (onOpenVehicles ? (
        <button type="button" onClick={onOpenVehicles} aria-label={`${balanceLabel}。車の一覧を開く`} data-vehicle-balance={surplus}
          className={`inline-flex items-center gap-1 rounded-md transition-colors hover:bg-slate-900/5 active:bg-slate-900/10 ${size === "md" ? "-mr-2 h-9 px-2" : "-mr-1.5 h-6 px-1.5"} ${tone}`}>
          {vehicles}
        </button>
      ) : (
        <span className={`inline-flex items-center gap-1 ${tone}`} title={balanceLabel} data-vehicle-balance={surplus}>{vehicles}</span>
      ))}
    </span>
  );
}

export function NoVehiclePlate() {
  return (
    <span className="relative flex aspect-[2/1] w-full items-center justify-center rounded-lg border-2 border-slate-300 bg-slate-100 text-xs font-semibold text-slate-600">
      <span aria-hidden className="absolute left-[12%] top-[12%] size-1 rounded-full bg-slate-300" />
      <span aria-hidden className="absolute right-[12%] top-[12%] size-1 rounded-full bg-slate-300" />
      車両なし
    </span>
  );
}

function hexToRgba(hex: string, alpha: number): string {
  const raw = hex.replace("#", "").trim();
  if (raw.length !== 6 || !/^[0-9a-fA-F]+$/.test(raw)) {
    return `rgba(148, 163, 184, ${alpha})`;
  }
  const r = parseInt(raw.slice(0, 2), 16);
  const g = parseInt(raw.slice(2, 4), 16);
  const b = parseInt(raw.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** コース色：背景＋内側フレームで色をはっきり示す */
export function courseCellSurface(hex: string): Pick<CSSProperties, "background" | "boxShadow"> {
  return {
    background: hexToRgba(hex, 0.44),
    boxShadow: `inset 0 0 0 2px ${hexToRgba(hex, 0.72)}`,
  };
}

/** 祝日・日曜＝赤系、土曜＝青系（祝日は土曜より優先） */
export function shiftDayTone(dateStr: string, todayStr?: string): { header: string; body: string } {
  // 「今日」は曜日・祝日より優先してやんわり強調（PC/モバイル共通）。
  if (todayStr && dateStr.trim() === todayStr) {
    return {
      header: "text-amber-900 bg-amber-100/90 font-semibold",
      body: "bg-amber-50/60",
    };
  }
  if (isJapanPublicHolidayYmd(dateStr)) {
    return {
      header: "text-red-700 bg-red-50/90",
      body: "bg-red-50/[0.14]",
    };
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return { header: "text-slate-600", body: "" };
  const local = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
  const w = local.getDay();
  if (w === 0) {
    return {
      header: "text-red-700 bg-red-50/90",
      body: "bg-red-50/[0.14]",
    };
  }
  if (w === 6) {
    return {
      header: "text-blue-800 bg-blue-50/90",
      body: "bg-blue-50/30",
    };
  }
  return { header: "text-slate-600", body: "" };
}
