"use client";

import { Fragment, useContext, useEffect, useLayoutEffect, useState, useMemo, useCallback, useRef } from "react";
import type { ReactNode } from "react";
import { forecastOilChangesByVehicle, type OilForecast } from "@/lib/oil/oilForecast";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faCar,
  faChevronLeft,
  faChevronRight,
  faFileImport,
  faGear,
  faOilCan,
  faPlus,
  faRotateRight,
  faUser,
} from "@fortawesome/free-solid-svg-icons";
import { DayVehiclesModal } from "./DayVehiclesModal";
import { loanReason } from "@/lib/vehicleUnavailability";
import { DayHeadcount, courseCellSurface, shiftDayTone } from "./ShiftGridPresentation";
import { reportDateDefaultJST, todayJST } from "@/lib/date";
import { ShiftWorkspaceContext, useShiftPeriod, useMemoNavigationGuard } from "@/lib/shiftMemo/workspace";
import { AdminLayout } from "@/lib/components/AdminLayout";
import { CustomSelect } from "@/lib/components/CustomSelect";
import { MonthYearPicker } from "@/lib/components/MonthYearPicker";
import { Skeleton } from "@/lib/components/Skeleton";
import { ConfirmDialog } from "@/lib/components/ConfirmDialog";
import { ErrorDialog } from "@/lib/components/ErrorDialog";
import { apiFetch, getStoredDriver } from "@/lib/api";
import { AutoSaveTextInput } from "@/lib/components/AutoSaveTextInput";
import { useCellCursors, type CellPeer } from "@/lib/realtime/cellCursors";
import { useApi } from "@/lib/useApi";
import { useMediaQuery } from "@/lib/hooks/useMediaQuery";
import { scheduleIdlePrefetch } from "@/lib/idlePrefetch";
import { preload, mutate } from "swr";
import { swrFetcher } from "@/lib/swr";
import { getDisplayName } from "@/lib/displayName";
import { hasCapability } from "@/lib/capabilities";
import { slotDisplayLabel } from "@/lib/timeSlot";
import {
  formatPlateOneLine,
  VehiclePlate,
  type VehiclePlateData,
} from "@/lib/components/VehiclePlate";
import { dailyFleetAvailability, duplicateVehicleIds } from "@/lib/shiftVehicleBalance";
import { summarizeHistory, type ShiftLog } from "@/server/shiftRequests/diff";
import { cn } from "@/lib/ui/utils";
import { TimePicker } from "@/lib/ui/time-picker";
import { ChevronDown } from "lucide-react";
import { DatePicker } from "@/lib/components/DatePicker";
import { ShiftPeriodControl } from "@/lib/components/ShiftPeriodControl";
import { ShiftDisplayPanel } from "@/lib/components/ShiftDisplayPanel";
import { ShiftDisplayOptions } from "@/lib/components/ShiftDisplayOptions";
import { ShiftLeaseFilters, ShiftLeaseBadge } from "@/lib/components/ShiftLeaseFilters";
import { indexShiftLeases, shiftLeaseMode, shiftLeaseGroups, SHIFT_LEASE_NAMES, type ShiftLease, type ShiftLeaseFilter } from "@/lib/shiftLease";
import { activeCourseCycleNos, displayCourseCycleNos } from "@/lib/shiftDisplayCycles";
import { DEFAULT_SHIFT_DISPLAY, SHIFT_DISPLAY_KEY, readShiftDisplay, type ShiftDisplay } from "@/lib/shiftDisplay";
import { ImageExportDialog } from "@/lib/components/ImageExportDialog";
import { ShiftDriverOrderDialog, type ShiftDriverOrderItem } from "@/lib/components/ShiftDriverOrderDialog";
import { captureDispatchImage } from "@/lib/captureDispatchImage";
import ShiftSubmitSettingsModal from "./ShiftSubmitSettingsModal";
import { UsualCountModal } from "./UsualCountModal";
import PendingChangesBar, { PENDING_CHANGES_KEY } from "./PendingChangesBar";
import ShiftReadinessPanel, { SHIFT_READINESS_KEY } from "./ShiftReadinessPanel";
import ShiftImportModal, { isImportableShiftFile, mergeImportFiles } from "./ShiftImportModal";
import PersonalShiftMemoBoard from "./PersonalShiftMemoBoard";
import { ExternalVehiclePlate } from "./ExternalVehiclePlate";
import { resolveShiftDayVehicles } from "@repo/core/logic/shiftDayVehicle";
import { ExternalVehicleEditor, externalVehicleLabel, type ExternalVehicleFields } from "./ExternalVehicleEditor";
import { ShiftDateControl } from "./ShiftDateControl";
import { ShiftRangePages, SHIFT_PAGE_DAYS } from "./ShiftRangePages";
import { adjacentPeriod, visibleDays, periodTitle, type Period as RangePeriod } from "@/lib/shiftCalendar";
import { ShiftExportMenu } from "./ShiftExportMenu";
import { ShiftExportDialog } from "./ShiftExportDialog";
import { ShiftCorrectionDialog, ShiftCorrectionHistory } from "./ShiftCorrectionDialog";
import { shiftCorrectionState } from "@/lib/shiftCorrectionPolicy";
import { exportDayChrome, exportVehicleKey, type ShiftExportCell, type ShiftExportCourse, type ShiftExportData, type ShiftExportVehicle } from "@/lib/shiftExport/data";
import { groupShiftExportCourses } from "@/lib/shiftExport/groupCourses";
import type { MemberCandidate, SpotJob, SpotJobSavePayload, SpotJobsResponse } from "../spot-jobs/types";
import { SpotJobModal } from "../spot-jobs/SpotJobModal";
import { shouldShowCycleBadgesForSelection } from "@repo/core/logic/courseCycle";
import { formatDateSlashWeekdayJP } from "@repo/core/logic/calendar";

type Course = {
  id: string;
  name: string;
  color: string;
  sort_order: number;
  max_drivers?: number | null;
  counterparty_invoice_address_id?: string | null;
  /** コース編集画面の「略記」。未設定時はコース名を表示 */
  summary_title?: string | null;
  slot_id?: string | null;
  /** A2 時間モデル: コース標準の集合場所・集合/着車/終業時刻（NULL=未設定） */
  meeting_place?: string | null;
  meeting_time?: string | null;
  arrival_time?: string | null;
  end_time?: string | null;
  uses_cycles?: boolean | null;
  course_cycles?: {
    id: string;
    cycle_no: number;
    label?: string | null;
    meeting_place?: string | null;
    meeting_time?: string | null;
    arrival_time?: string | null;
    end_time?: string | null;
    max_drivers?: number | null;
    active?: boolean | null;
  }[] | null;
};

/** DB の time 値（"HH:MM:SS"）を input type=time 用の "HH:MM" へ。 */
function toTimeInputValue(v: string | null | undefined): string {
  return v ? v.slice(0, 5) : "";
}

const COURSE_OPTION_CLASS = "inline-flex h-11 max-w-full items-center gap-1 rounded-lg px-2.5";

/** シフト・エクスポートで見せる文言（略記優先・なければ正式名） */
function courseShiftLabel(course: Course): string {
  const t = course.summary_title?.trim();
  return t ? t : course.name;
}

function courseCycleLabel(course: Course, cycleNo: number): string {
  if (!cycleNo) return courseShiftLabel(course);
  return `${courseShiftLabel(course)} ${courseCycleBadge(course, cycleNo)}`;
}

function courseCycleBadge(course: Course, cycleNo: number): string {
  const cycle = course.course_cycles?.find((item) => item.cycle_no === cycleNo);
  return cycle?.label?.trim() || `C${cycleNo}`;
}

/** 同日×同ドライバーの車両上書き用（ISO日付 と UUID はどちらもハイフンを含むため区切りに | を使う） */
function driverDayVehicleKey(date: string, driverId: string): string {
  return `${date}|${driverId}`;
}

/** 同一車両を2人以上に割り当てたナンバーを赤枠で囲う */
function DuplicateVehicleFrame({ active, title, children }: { active: boolean; title: string; children: React.ReactNode }) {
  if (!active) return <>{children}</>;
  return (
    <span className="block w-full min-w-0 rounded-md ring-2 ring-red-500 ring-offset-1 ring-offset-white" title={title} data-duplicate-vehicle="true">
      {children}
    </span>
  );
}

function courseAbbrevTooltip(course: Course): string {
  const abbr = courseShiftLabel(course);
  const base = abbr !== course.name ? `${abbr}（${course.name}）` : abbr;
  const times = [
    course.meeting_time ? `集合 ${toTimeInputValue(course.meeting_time)}` : null,
    course.arrival_time ? `着車 ${toTimeInputValue(course.arrival_time)}` : null,
    course.end_time ? `終業 ${toTimeInputValue(course.end_time)}` : null,
    course.meeting_place ? `集合場所 ${course.meeting_place}` : null,
  ].filter(Boolean);
  return times.length ? `${base}\n${times.join("・")}` : base;
}

/**
 * シフトセル編集ポップオーバー内の「車両選択」インライン一覧。
 * 入れ子ポップオーバーを避けるため、車両なし／他社車両／紐づけ／その他を
 * その場のボタン列として表示する（選択しても親の編集ポップオーバーは閉じない）。
 */
function VehicleOptionList({
  valueId,
  isExternal,
  mixed,
  linkedPlates,
  otherPlates,
  takenBy,
  unavailableReasons,
  onChange,
  onSelectExternal,
  disabled,
}: {
  valueId: string | null;
  /** 他社車両を利用フラグ */
  isExternal?: boolean;
  mixed?: boolean;
  linkedPlates: VehiclePlateData[];
  otherPlates: VehiclePlateData[];
  /** その日すでに他ドライバーが使用中の車両 id → 使用者名 */
  takenBy?: Map<string, string>;
  /** その日使えない車両 id → 理由（紐付け不可） */
  unavailableReasons?: Map<string, string>;
  onChange: (id: string | null) => void;
  onSelectExternal?: () => void;
  disabled?: boolean;
}) {
  const row = (v: VehiclePlateData) => {
    const selected = !mixed && valueId === v.id;
    const unavailableReason = unavailableReasons?.get(v.id);
    const blocked = !!unavailableReason && !selected;
    const takenByName = !selected ? takenBy?.get(v.id) : undefined;
    // 他ドライバー使用中はクリック可（確認後に重複割り当て）。
    // 使えない期間の車は新規選択できない（既に選択中なら表示は維持する）。
    return (
      <button
        key={v.id}
        type="button"
        disabled={disabled || blocked}
        aria-pressed={selected}
        title={
          unavailableReason
            ? unavailableReason
            : takenByName
              ? `${takenByName} さんが使用中（クリックで重複割り当ての確認）`
              : undefined
        }
        className={cn(
          "relative flex w-full min-w-0 flex-col items-center self-start rounded-lg border-2 p-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-sky-700",
          selected ? "border-slate-900 bg-slate-100" : "border-transparent hover:bg-slate-50",
          blocked && "cursor-not-allowed",
        )}
        onClick={() => {
          if (blocked) return;
          onChange(v.id);
        }}
      >
        {/* プレートは pointer-events-none（親がクリックを持つ）ため、長押しの対象は囲いに置く */}
        <span className="sr-only">{formatPlateOneLine(v)}</span>
        <div aria-hidden="true" className={cn("relative w-full", (unavailableReason || takenByName) && "grayscale opacity-45")} data-vehicle-plate-id={v.id}>
          <VehiclePlate vehicle={{ ...v, is_unavailable: false }} compact className="!max-w-[12rem] w-full min-w-0 pointer-events-none mx-auto" />
        </div>
        {(unavailableReason || takenByName) && (
          <span className="mt-1 w-full break-words px-0.5 text-center text-[10px] font-semibold leading-tight text-slate-600">
            {unavailableReason ?? `${takenByName} さん使用中`}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex gap-1">
        <button
          type="button"
          disabled={disabled}
          className={cn(
            "flex-1 text-center text-[11px] py-1.5 px-2 rounded-md border transition-colors",
            // 選択中＝濃色（同ファイルの軸/密度トグルと同じ語彙）
            !mixed && !valueId && !isExternal
              ? "bg-slate-800 border-slate-800 font-medium text-white"
              : "border-slate-200 text-slate-600 hover:bg-slate-50",
          )}
          onClick={() => onChange(null)}
        >
          車両なし
        </button>
        {onSelectExternal && (
          <button
            type="button"
            disabled={disabled}
            className={cn(
              "flex-1 text-center text-[11px] py-1.5 px-2 rounded-md border transition-colors",
              !mixed && isExternal
                ? "bg-amber-500 border-amber-500 font-medium text-white"
                : "border-slate-200 text-slate-600 hover:bg-slate-50",
            )}
            onClick={() => onSelectExternal()}
          >
            他社車両
          </button>
        )}
      </div>
      {linkedPlates.length > 0 && (
        <div className="flex flex-col gap-0.5">
          <p className="px-1 text-[10px] font-medium text-slate-500">紐づけ車両</p>
          <div className="grid grid-cols-2 gap-1 p-0.5">{linkedPlates.map((v) => row(v))}</div>
        </div>
      )}
      {otherPlates.length > 0 && (
        <div className="border-t border-slate-200/80 pt-1.5">
          <p className="px-1 pb-1 text-[10px] font-semibold text-slate-600">その他の車両</p>
          <div className="grid max-h-52 grid-cols-2 gap-1 overflow-y-auto p-0.5">{otherPlates.map((v) => row(v))}</div>
        </div>
      )}
    </div>
  );
}

/**
 * 折りたたみ可能なセクション（閲覧＝サマリのみ／開く＝中身）。
 * 二次情報（凡例・車両貸出表など）を既定で畳んで画面の情報密度を下げる。
 */
function CollapsibleSection({
  title,
  hint,
  defaultOpen = false,
  children,
}: {
  title: string;
  hint?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      open={defaultOpen}
      className="group rounded-lg border border-slate-200/95 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] [&_summary::-webkit-details-marker]:hidden"
    >
      <summary className="flex cursor-pointer list-none select-none items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <span className="text-sm font-medium text-slate-700">{title}</span>
          {hint ? <span className="ml-2 text-[11px] text-slate-400">{hint}</span> : null}
        </div>
        <ChevronDown
          className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      <div className="border-t border-slate-200/80 p-4">{children}</div>
    </details>
  );
}

/** シフト一覧の「日」列・セルの共通幅（コース名・ナンバーが省略されにくいよう少し広め） */
const SHIFT_COL_WIDTH_CLASS =
  "w-[7.25rem] min-w-[7.25rem] max-w-[7.25rem] box-border";

/**
 * 「今日」の列を罫線で強調するための inset 影。
 * border-collapse の影響を受けず左右に太い縦罫を引く（用途別に上端・下端も付与）。
 */
const TODAY_RULE_SIDES = "shadow-[inset_3px_0_0_#f59e0b,inset_-3px_0_0_#f59e0b]";
const TODAY_RULE_TOP = "shadow-[inset_3px_0_0_#f59e0b,inset_-3px_0_0_#f59e0b,inset_0_3px_0_#f59e0b]";
const TODAY_RULE_BOTTOM = "shadow-[inset_3px_0_0_#f59e0b,inset_-3px_0_0_#f59e0b,inset_0_-3px_0_#f59e0b]";

type Driver = {
  id: string;
  name: string;
  display_name?: string | null;
  /** 名簿用のNo.。シフト表の表示順はshift_sort_orderを優先する */
  list_no?: number | null;
  /** シフト表専用の手動順。未設定時は名簿No.へフォールバックする */
  shift_sort_order?: number | null;
  driver_code?: string | null;
  driver_identities?: { driver_courses: { course_id: string }[] }[];
  driver_courses?: { course_id: string }[];
};

function getDriverCourseIds(d: Driver): string[] {
  const ids = new Set<string>();
  if (d.driver_identities?.length) {
    for (const idn of d.driver_identities) {
      for (const dc of idn.driver_courses ?? []) {
        ids.add(dc.course_id);
      }
    }
  }
  for (const dc of d.driver_courses ?? []) {
    ids.add(dc.course_id);
  }
  return Array.from(ids);
}
type Shift = ExternalVehicleFields & {
  id: string;
  shift_date: string;
  course_id: string;
  cycle_no?: number;
  slot: number;
  driver_id: string | null;
  drivers: { id: string; name: string; display_name?: string | null } | null;
  vehicle_id?: string | null;
  uses_external_vehicle?: boolean;
  /** FK vehicle_id のネスト（0〜1台） */
  vehicles?: VehiclePlateData | VehiclePlateData[] | null;
  /** A2 時間モデル: 個別上書き（NULL=コース標準） */
  meeting_place?: string | null;
  meeting_time?: string | null;
  arrival_time?: string | null;
  end_time?: string | null;
};

function normalizeShiftVehiclesEmbed(s: Shift): Shift & { vehicles?: VehiclePlateData | null } {
  const raw = s.vehicles;
  const one = Array.isArray(raw) ? raw[0] ?? null : raw ?? null;
  return { ...s, vehicles: one };
}
type ShiftRequest = {
  id: string;
  driver_id: string;
  request_date: string;
  request_type: string;
  slot_id: string | null; // 便（時間帯）。NULL=全休。
};

type RequestSlot = { id: string; name: string; startTime: string | null; endTime: string | null };

/** 指定月の前半（1日〜15日）の日付リスト */
function getFirstHalfDates(year: number, month: number): string[] {
  const dates: string[] = [];
  const endDay = Math.min(15, new Date(year, month, 0).getDate());
  for (let day = 1; day <= endDay; day++) {
    dates.push(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
  }
  return dates;
}

/** 指定月の後半（16日〜月末）の日付リスト */
function getSecondHalfDates(year: number, month: number): string[] {
  const dates: string[] = [];
  const lastDay = new Date(year, month, 0).getDate();
  for (let day = 16; day <= lastDay; day++) {
    dates.push(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
  }
  return dates;
}

function currentYearMonth(): { year: number; month: number } {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  const days = ["日", "月", "火", "水", "木", "金", "土"];
  return `${d.getMonth() + 1}/${d.getDate()}(${days[d.getDay()]})`;
}

type Period = "first" | "second";

/** 前後の半月（期間）。月またぎ込み（8月後半 +1 → 9月前半、1月前半 -1 → 前年12月後半） */
function adjacentHalf(
  year: number,
  month: number,
  period: Period,
  dir: 1 | -1,
): { year: number; month: number; period: Period } {
  if (dir === 1) {
    if (period === "first") return { year, month, period: "second" };
    return month === 12
      ? { year: year + 1, month: 1, period: "first" }
      : { year, month: month + 1, period: "first" };
  }
  if (period === "second") return { year, month, period: "first" };
  return month === 1
    ? { year: year - 1, month: 12, period: "second" }
    : { year, month: month - 1, period: "second" };
}

/** 「7月後半」のような期間の表示名。年が変わるときだけ「2027年1月前半」と年を付ける */
function halfLabel(
  t: { year: number; month: number; period: Period },
  currentYear: number,
): string {
  const name = `${t.month}月${t.period === "first" ? "前半" : "後半"}`;
  return t.year !== currentYear ? `${t.year}年${name}` : name;
}

/** 期間の日付列から API キー（start〜end）を組む */
function halfDates(t: { year: number; month: number; period: Period }): string[] {
  return t.period === "first"
    ? getFirstHalfDates(t.year, t.month)
    : getSecondHalfDates(t.year, t.month);
}

// 同時編集カーソル: セル右上に「そのセルを触っている人」の色付きバッジを重ねる。
function CellPeersBadge({ peers }: { peers?: CellPeer[] }) {
  if (!peers || peers.length === 0) return null;
  return (
    <span className="pointer-events-none absolute -top-1.5 right-0.5 z-20 flex gap-1">
      {peers.map((p) => (
        <span
          key={p.id}
          className="flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-bold leading-none text-white shadow"
          style={{ backgroundColor: p.color }}
        >
          {p.name}
        </span>
      ))}
    </span>
  );
}

export default function ShiftsPage() {
  const workspaceView = useContext(ShiftWorkspaceContext);
  const isMobile = useMediaQuery("(max-width: 767px)");
  const [memoMode, setMemoMode] = useState<"personal" | "shared">("personal");
  const [canEditSharedMemo, setCanEditSharedMemo] = useState(false);
  const [sharedMemoPending, setSharedMemoPending] = useState(false);
  const canLeaveSharedMemo = () => memoMode !== "shared" || !sharedMemoPending
    || window.confirm("共有メモに保存前の変更があります。破棄して切り替えますか？");
  useMemoNavigationGuard(workspaceView === "memo" && memoMode === "shared" && sharedMemoPending);
  const [canWrite, setCanWrite] = useState(false);
  // 配車（車両割当）はシフト編集と独立の can_dispatch でゲート（A1）。
  const [canDispatch, setCanDispatch] = useState(false);
  // 貸出は車両管理（can_manage_vehicles）でも操作できる（配車 or 車両管理のどちらか）。
  const [canManageVehicles, setCanManageVehicles] = useState(false);
  const canLoan = canDispatch || canManageVehicles;
  // 「いつもの人数」（courses.max_drivers）の更新はコース管理権限が必要
  const [canManageCourses, setCanManageCourses] = useState(false);
  // いつもの人数を超える割当の確認モーダル（この日だけ増やす/既定を更新/キャンセル）
  const [overCapacityPrompt, setOverCapacityPrompt] = useState<{
    date: string;
    driverId: string;
    courseId: string;
    cycleNo: number;
    nextSlot: number;
    remainingCycleNos?: number[];
  } | null>(null);
  const [usualCountCourseId, setUsualCountCourseId] = useState<string | null>(null);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  // 同時編集カーソル（誰がどのセルを触っているか）。表示中は自動接続・未設定なら黙って無効。
  const [presenceName] = useState(() => getStoredDriver()?.name ?? "運営");
  const [remoteShiftNotice, setRemoteShiftNotice] = useState(0);
  const cursors = useCellCursors({ scope: "shifts", selfName: presenceName,
    onRevision: () => setRemoteShiftNotice((value) => value + 1) });
  // シフト表（PDF/画像）の AI 取り込み。専用ボタンは置かず、画面へのドラッグ&ドロップを入口にする。
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importFiles, setImportFiles] = useState<File[]>([]);
  // ドラッグ中だけ全画面のドロップフィールドを被せる（多重 dragenter に備えて深さを数える）
  const [dropActive, setDropActive] = useState(false);
  const dragDepthRef = useRef(0);
  useEffect(() => {
    if (!canWrite || workspaceView !== "shift") return;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setDropActive(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDropActive(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      // ブラウザ既定（ファイルをそのまま開く）を常に抑止した上で、対応形式だけ受け取る
      e.preventDefault();
      dragDepthRef.current = 0;
      setDropActive(false);
      const dropped = Array.from(e.dataTransfer?.files ?? []).filter(isImportableShiftFile);
      if (dropped.length === 0) return;
      setImportFiles((prev) => mergeImportFiles(prev, dropped));
      setImportModalOpen(true);
    };
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [canWrite, workspaceView]);
  const { yearMonth, setYearMonth, period, setPeriod } = useShiftPeriod(currentYearMonth(), new Date().getDate() >= 16 ? "second" : "first");
  const [courses, setCourses] = useState<Course[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [requests, setRequests] = useState<ShiftRequest[]>([]);
  const [slots, setSlots] = useState<RequestSlot[]>([]);
  const [autoSaving, setAutoSaving] = useState(0);
  const cellEditVersion = useRef(0);
  const needsCellRecovery = useRef(false);
  const [cellRecoveryVersion, setCellRecoveryVersion] = useState(0);
  // 再取得の競合ガード用ミラー（setTimeout のクロージャから最新値を読むため）
  const autoSavingRef = useRef(0);
  useEffect(() => {
    autoSavingRef.current = autoSaving;
  }, [autoSaving]);

  const [localShifts, setLocalShifts] = useState<Map<string, string | null>>(new Map());
  const [localVehicleByDriverDay, setLocalVehicleByDriverDay] = useState<Map<string, string | null>>(
    new Map(),
  );
  // 他社車両フラグの即時反映用ローカル上書き（driver×day → boolean）。
  const [localExternalByDriverDay, setLocalExternalByDriverDay] = useState<Map<string, boolean>>(new Map());
  // 車両の日毎の貸出中（{vehicle_id, loan_date}）。
  const [vehicleLoans, setVehicleLoans] = useState<{ vehicle_id: string; loan_date: string; note?: string | null }[]>([]);
  /** 車の一覧（空き・使えない・配車中）を開いている日 */
  const [vehiclesDate, setVehiclesDate] = useState<string | null>(null);
  const [fleetVehicles, setFleetVehicles] = useState<VehiclePlateData[]>([]);

  // オイル交換の予測: 「この予定どおりに走ると、この日に交換の距離へ届く」。
  // 既存のプレート右上の丸は「いま残りが少ない」という事実、こちらは見込みなので、
  // 塗りつぶしではなく破線の印を、届く日のセルに1回だけ出す（2026-09-10 ユーザー合意）。
  const [oilHistory, setOilHistory] = useState<{
    courseKmPerDay: Record<string, number>;
    vehicleKmPerDay: Record<string, number>;
    fleetKmPerDay: number;
  } | null>(null);
  useEffect(() => {
    let alive = true;
    apiFetch<{ courseKmPerDay: Record<string, number>; vehicleKmPerDay: Record<string, number>; fleetKmPerDay: number }>(
      "/api/admin/oil-forecast",
    )
      .then((res) => {
        if (alive) setOilHistory(res);
      })
      // 実績が取れなくてもシフト表は動かす（予測が出ないだけ）
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const [vehicleLinks, setVehicleLinks] = useState<{ driver_id: string; vehicle_id: string }[]>([]);

  const fleetById = useMemo(() => {
    const m = new Map<string, VehiclePlateData>();
    for (const v of fleetVehicles) {
      m.set(v.id, v);
    }
    return m;
  }, [fleetVehicles]);

  const driversWithCourses = useMemo(
    () => {
      // 稼働終了時には担当コースを解除する。過去の割当がある人は表・出力に残す。
      // 実績コースを現在の担当コースへ足さない（割当可否と表示を分ける）。
      const assigned = new Set(shifts.map(s => s.driver_id));
      return drivers.filter(d => getDriverCourseIds(d).length > 0 || assigned.has(d.id));
    },
    [drivers, shifts],
  );

  const [confirmState, setConfirmState] = useState<{
    message: string;
    onConfirm: () => void;
  } | null>(null);
  const [errorState, setErrorState] = useState<{
    title: string;
    message: string;
    detail?: string;
  } | null>(null);
  const [shiftExportOpen, setShiftExportOpen] = useState(false);
  // 編集中のセル（date×driverId）。null＝全セル閲覧モード。
  // クリックで開いた1セルだけが編集UI（ポップオーバー）を表示する。
  const [editingCell, setEditingCell] = useState<{ date: string; driverId: string; enterExternal?: boolean } | null>(null);
  // 未割当セルのポップオーバーを開いている日付（null＝閉）。
  const [unassignedOpenDate, setUnassignedOpenDate] = useState<string | null>(null);
  // 表示軸（A3）: driver=行がドライバー（既定）/ course=行がコースで埋まり具合を俯瞰。
  const [viewAxis, setViewAxis] = useState<"driver" | "course">("driver");
  const [display, setDisplay] = useState<ShiftDisplay>(DEFAULT_SHIFT_DISPLAY);
  const [leaseFilter, setLeaseFilter] = useState<ShiftLeaseFilter>("all");
  const [groupByLease, setGroupByLease] = useState(true);
  const showContract = display.contract ?? display.vehicle;
  useEffect(() => { try { setDisplay(readShiftDisplay(localStorage)); } catch { /* 端末がストレージを禁止している場合は既定表示。 */ } }, []);
  const changeDisplay = (value: ShiftDisplay) => {
    setDisplay(value);
    try { localStorage.setItem(SHIFT_DISPLAY_KEY, JSON.stringify(value)); } catch { /* 保存不可でも画面操作は継続する。 */ }
  };
  // 手動リフレッシュ（A3）: 他の管理者の変更を取り込む。自動再検証は楽観更新と衝突するため手動のみ。
  const [refreshing, setRefreshing] = useState(false);
  // スマホの日別ビュー（B）: 表示中の1日。null=期間内の今日 or 先頭日にフォールバック。
  const [mobileDate, setMobileDate] = useState<string | null>(null);
  const [imageExportOpen, setImageExportOpen] = useState(false);
  const [driverOrderOpen, setDriverOrderOpen] = useState(false);
  const imageExportListRef = useRef<HTMLDivElement>(null);
  // 日別ビューの左右スワイプ（ページめくり）。指の動きに追従させるため、
  // 再描画を挟まず track の transform を直接書き換える。
  const swipeRef = useRef<{ x: number; y: number; axis: "?" | "x" | "y"; dx: number } | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const pendingDirRef = useRef<0 | 1 | -1>(0);
  /** 中央パネル基準の transform を設定（px=null で既定位置へ戻す） */
  const setTrackOffset = (px: number | null, animate: boolean) => {
    const el = trackRef.current;
    if (!el) return;
    el.style.transition = animate ? "transform 220ms cubic-bezier(0.22,1,0.36,1)" : "none";
    el.style.transform = px === null ? "translateX(-100%)" : `translateX(calc(-100% + ${px}px))`;
  };
  // 表示日が変わったら（スワイプ確定・ボタン操作とも）中央へ戻す
  useLayoutEffect(() => {
    setTrackOffset(null, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mobileDate, period, yearMonth.year, yearMonth.month]);
  // 日別ビューの絞り込みタブ。全員=在籍全員 / 稼働=割当あり / 未割当=割当なし（希望休を含む）。
  const [mobileFilter, setMobileFilter] = useState<"all" | "working" | "unassigned">("working");
  // コース軸ビューのセル（コース×日）モーダル。担当可能ドライバーの追加・解除を行う。
  const [courseCellModal, setCourseCellModal] = useState<{ courseId: string; date: string } | null>(
    null,
  );
  // 希望休セルをクリックして開く「日単位の管理モーダル」（driver×date）。
  const [offModal, setOffModal] = useState<{ driverId: string; date: string } | null>(null);
  const [offHistory, setOffHistory] = useState<ShiftLog[] | null>(null);
  const [offHistoryLoading, setOffHistoryLoading] = useState(false);

  const [rangeMode, setRangeMode] = useState<RangePeriod>("half");
  const [rangeAnchor, setRangeAnchor] = useState<string | null>(null);
  const [customEnd, setCustomEnd] = useState<string | null>(null);
  const [rangePage, setRangePage] = useState(0);
  const halfStart = `${yearMonth.year}-${String(yearMonth.month).padStart(2, "0")}-${period === "first" ? "01" : "16"}`;
  const rangeDays = useMemo(() => visibleDays(rangeAnchor ?? halfStart, rangeMode, customEnd ?? rangeAnchor ?? halfStart),
    [rangeAnchor, halfStart, rangeMode, customEnd]);
  const changeRange = (anchor: string, mode: RangePeriod = rangeMode, end?: string) => {
    if (!canLeaveSharedMemo()) return;
    setRangeAnchor(anchor);
    setRangeMode(mode);
    setCustomEnd(end ?? anchor);
    setRangePage(0);
    setYearMonth({ year: Number(anchor.slice(0, 4)), month: Number(anchor.slice(5, 7)) });
    setPeriod(Number(anchor.slice(8, 10)) <= 15 ? "first" : "second");
  };
  const periodDates = useMemo(
    () =>
      workspaceView === "shift" ? rangeDays.slice(rangePage * SHIFT_PAGE_DAYS, (rangePage + 1) * SHIFT_PAGE_DAYS) :
      period === "first"
        ? getFirstHalfDates(yearMonth.year, yearMonth.month)
        : getSecondHalfDates(yearMonth.year, yearMonth.month),
    [yearMonth.year, yearMonth.month, period, workspaceView, rangeDays, rangePage],
  );

  // 一覧で「今日」をやんわり強調するための基準日（JST）。
  const today = todayJST();

  // スマホ日別ビューで表示する日。期間を切り替えたら今日（無ければ先頭日）へ寄せる。
  const activeMobileDate =
    mobileDate && periodDates.includes(mobileDate)
      ? mobileDate
      : periodDates.includes(today)
        ? today
        : periodDates[0] ?? "";

  // スマホは当日だけ取得・集計。期間出力を開く時だけ元の範囲を読む。
  const displayDates = useMemo(() => isMobile && workspaceView === "shift" && !shiftExportOpen
    ? [activeMobileDate].filter(Boolean) : periodDates,
    [isMobile, workspaceView, shiftExportOpen, activeMobileDate, periodDates]);

  // 「＋コース」チップの並び順用: 表示期間より前35日の割当実績（API から受領）。
  const [recentAssignments, setRecentAssignments] = useState<
    { driver_id: string; course_id: string; shift_date: string }[]
  >([]);

  // SWR で取得をキャッシュし、画面遷移をまたいで保持する（再訪時の点滅をなくす）。
  // キーは期間（start〜end）依存。displayDates が未確定の間は取得しない。
  const shiftsKey = useMemo(() => {
    if (isMobile === null || displayDates.length === 0) return null;
    const start = displayDates[0];
    const end = displayDates[displayDates.length - 1];
    return `/api/admin/shifts?start=${start}&end=${end}`;
  }, [displayDates, isMobile]);

  const {
    data: shiftsData,
    isInitialLoading,
    error: shiftsError,
    mutate: mutateShifts,
  } = useApi<{
    courses: Course[];
    drivers: Driver[];
    shifts: Shift[];
    requests: ShiftRequest[];
    slots?: { id: string; name: string; start_time: string | null; end_time: string | null }[];
    vehicles?: VehiclePlateData[];
    vehicle_driver_links?: { driver_id: string; vehicle_id: string }[];
    vehicle_loans?: { vehicle_id: string; loan_date: string }[];
    recent_assignments?: { driver_id: string; course_id: string; shift_date: string }[];
    driver_leases?: ShiftLease[] | null;
  }>(shiftsKey, {
    // 日付グリッドで前期間のデータが新しい列に重なって見えるのを防ぐため、
    // この画面では keepPreviousData を無効化（未訪問の期間切替時のみスケルトン）。
    keepPreviousData: false,
    // Realtime が接続できない場合も、他の運営者の保存を次の操作まで見失わない。
    refreshInterval: workspaceView === "shift" && !cursors.connected ? 15000 : 0,
    // 編集中のフォーカス復帰で楽観更新（localShifts 等）が消えるのを防ぐため無効化。
    revalidateOnFocus: false,
  });

  const correctionKey = shiftsKey?.replace("/api/admin/shifts?", "/api/admin/shifts/corrections?") ?? null;
  const { data: correctionData, error: correctionError, mutate: mutateCorrections } = useApi<{
    sessions: { id: string; driver_id: string; shift_date: string }[];
    finalized: { driver_id: string; report_date: string }[];
  }>(correctionKey, { keepPreviousData: false, revalidateOnFocus: true, refreshInterval: workspaceView === "shift" ? 15000 : 0 });
  const correctionStateFor = (date: string, driverId: string) => {
    if (correctionError || !correctionData || !Array.isArray(correctionData.finalized) || !Array.isArray(correctionData.sessions)) return "unavailable" as const;
    return shiftCorrectionState({ date, today: todayJST(), hasFinalizedReport: correctionData.finalized.some(report => report.driver_id === driverId && report.report_date === date), correctionOpen: correctionData.sessions.some(session => session.driver_id === driverId && session.shift_date === date) });
  };

  // 初回（キャッシュ未取得）のみスケルトン。再訪・キャッシュ済み期間切替では点滅しない。
  const [appliedShiftsKey, setAppliedShiftsKey] = useState<string | null>(null);
  const loading = isMobile === null || isInitialLoading || appliedShiftsKey !== shiftsKey;
  const leaseIndex = useMemo(() => indexShiftLeases(shiftsData?.driver_leases), [shiftsData?.driver_leases]);

  // 単発案件（同じ期間）。継続（コース）と同格の「仕事」としてグリッド・日別ビューに出す
  // （work-model §4,§8）。migration 129 未適用などで取得に失敗しても、この画面は通常どおり動く。
  const spotJobsKey = useMemo(() => {
    if (isMobile === null || displayDates.length === 0) return null;
    return `/api/admin/spot-jobs?start=${displayDates[0]}&end=${displayDates[displayDates.length - 1]}`;
  }, [displayDates, isMobile]);
  const { data: spotJobsData, mutate: mutateSpotJobs } = useApi<SpotJobsResponse>(spotJobsKey, {
    revalidateOnFocus: false,
  });
  // 中止した案件は稼働ではないので、シフト表には出さない（単発案件の一覧には残る）
  const spotJobs = useMemo(() => (spotJobsData?.jobs ?? []).filter(job => job.status !== "cancelled"), [spotJobsData]);
  const [spotModal, setSpotModal] = useState<{ job?: SpotJob; date: string; driverId?: string } | null>(null);
  const spotJobsByDate = useMemo(() => {
    const map = new Map<string, SpotJob[]>();
    for (const job of spotJobs) {
      const list = map.get(job.jobDate) ?? [];
      list.push(job);
      map.set(job.jobDate, list);
    }
    return map;
  }, [spotJobs]);
  // `${date}:${driverId}` → 参加している単発案件（ドライバー軸セル・編集モーダル用）
  const spotJobsByDriverDate = useMemo(() => {
    const map = new Map<string, SpotJob[]>();
    for (const job of spotJobs) {
      for (const m of job.members) {
        if (!m.driverId) continue;
        const key = `${job.jobDate}:${m.driverId}`;
        const list = map.get(key) ?? [];
        list.push(job);
        map.set(key, list);
      }
    }
    return map;
  }, [spotJobs]);

  const saveSpotJob = async (payload: SpotJobSavePayload) => {
    const id = spotModal?.job?.id;
    await apiFetch(id ? `/api/admin/spot-jobs/${id}` : "/api/admin/spot-jobs", { method: id ? "PATCH" : "POST", body: JSON.stringify(payload) });
    setSpotModal(null);
    void mutateSpotJobs();
  };
  const deleteSpotJob = async () => {
    await apiFetch(`/api/admin/spot-jobs/${spotModal!.job!.id}`, { method: "DELETE" });
    setSpotModal(null);
    void mutateSpotJobs();
  };
  const createSpotGuest = async (name: string): Promise<MemberCandidate> => {
    const { driver } = await apiFetch<{ driver: MemberCandidate }>("/api/admin/spot-jobs/guests", { method: "POST", body: JSON.stringify({ name }) });
    void mutateSpotJobs();
    return driver;
  };
  const spotVehicles = (date: string, driverId: string) => (spotJobsByDriverDate.get(`${date}:${driverId}`) ?? [])
    .flatMap(job => job.members.filter(m => m.driverId === driverId && m.vehicleId).map(m => m.vehicleId!));

  // SWR が取得した生データを既存の state に同期する。
  // 楽観更新（localShifts 等）のオーバーレイはここでクリアし、サーバ最新で置き換える。
  useEffect(() => {
    if (!shiftsData) return;
    setAppliedShiftsKey(shiftsKey);
    setCourses(shiftsData.courses);
    setDrivers(shiftsData.drivers);
    setShifts((shiftsData.shifts ?? []).map((s) => normalizeShiftVehiclesEmbed(s)));
    setRequests(shiftsData.requests);
    setSlots(
      (shiftsData.slots ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        startTime: s.start_time ?? null,
        endTime: s.end_time ?? null,
      })),
    );
    setFleetVehicles(Array.isArray(shiftsData.vehicles) ? shiftsData.vehicles : []);
    setVehicleLinks(shiftsData.vehicle_driver_links ?? []);
    setVehicleLoans(shiftsData.vehicle_loans ?? []);
    setRecentAssignments(shiftsData.recent_assignments ?? []);
    // 保存が通信中のときは楽観更新を消さない（消すと保存前のサーバー状態に一瞬巻き戻る）。
    // 保存完了後の scheduleRevalidate で再取得されたタイミングでクリアされる。
    if (autoSavingRef.current === 0) {
      setLocalShifts(new Map());
      setLocalVehicleByDriverDay(new Map());
      setLocalExternalByDriverDay(new Map());
    }
  }, [shiftsData, shiftsKey, cellRecoveryVersion]);

  // 書き込み後などに最新化したいときに呼ぶ（旧 load の代替）。引数(silent)は互換のため受けるが無視。
  const load = useCallback(
    (_opts?: { silent?: boolean }) => mutateShifts(),
    [mutateShifts],
  );

  // 書き込み成功後のキャッシュ確定。この画面は D&D コピーなど連続操作が多いため、
  // 1操作ごとに再取得すると通信が増え、取得結果で楽観更新が上書きされてちらつく。
  // 操作が途切れてからまとめて1回だけ再取得する。
  const revalidateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleRevalidate = useCallback((broadcast = true) => {
    if (broadcast) cursors.announceRevision(Date.now());
    if (revalidateTimer.current) clearTimeout(revalidateTimer.current);
    revalidateTimer.current = setTimeout(() => {
      revalidateTimer.current = null;
      // 別の保存がまだ通信中なら再取得を延期する。ここで取得すると「保存前のサーバー状態」で
      // 楽観更新が上書きされ、直後の変更が一瞬巻き戻って見える（挙動が不安定になる報告の原因）
      if (autoSavingRef.current > 0) {
        scheduleRevalidate(false);
        return;
      }
      const version = cellEditVersion.current;
      void mutateShifts().then(() => {
        // 失敗前と再取得結果が同一でも、SWRの比較で楽観表示だけが残らないようにする。
        if (needsCellRecovery.current && version === cellEditVersion.current && autoSavingRef.current === 0) {
          needsCellRecovery.current = false;
          setCellRecoveryVersion(n => n + 1);
        }
      });
      // 「通知済みの予定が変わったか」も同じタイミングで見直す。
      // 操作の一つひとつではなく、手が止まってからまとめて評価する
      void mutate(PENDING_CHANGES_KEY);
      // 未解決一覧も同じタイミングで取り直す（不足を直したらその場で消える）
      void mutate(SHIFT_READINESS_KEY);
    }, 500);
  }, [mutateShifts, cursors.announceRevision]);

  useEffect(() => {
    if (remoteShiftNotice === 0 || workspaceView !== "shift") return;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      if (autoSavingRef.current > 0) { timer = setTimeout(refresh, 100); return; }
      void mutateShifts();
    };
    timer = setTimeout(refresh, 250);
    return () => clearTimeout(timer);
  }, [remoteShiftNotice, workspaceView, mutateShifts]);

  useEffect(
    () => () => {
      if (revalidateTimer.current) clearTimeout(revalidateTimer.current);
    },
    [],
  );

  // 保存中にタブを閉じられると、送信中の fetch がブラウザに打ち切られる可能性がある。
  // この画面は保存ボタンが無い（即時保存）ぶん、失われたことに気づけないので警告する。
  useEffect(() => {
    if (autoSaving === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [autoSaving]);

  useEffect(() => {
    setCanWrite(hasCapability("can_manage_shifts"));
    setCanEditSharedMemo(hasCapability("can_edit_shift_memos"));
    setCanDispatch(hasCapability("can_dispatch"));
    setCanManageVehicles(hasCapability("can_manage_vehicles"));
    setCanManageCourses(hasCapability("can_manage_courses"));
  }, []);

  // 表示期間に今日が含まれるとき、表を開いたら今日の列へ横スクロールして視界に入れる。
  const gridScrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (loading) return;
    if (!displayDates.includes(today)) return;
    const raf = requestAnimationFrame(() => {
      gridScrollRef.current
        ?.querySelector("th[data-today]")
        ?.scrollIntoView({ inline: "center", block: "nearest" });
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, displayDates, viewAxis]);

  // 共有メモは短い入力待ちや通信中だけ未保存確認を行う。
  const handleYearMonthChange = (value: { year: number; month: number }) => {
    if (!canLeaveSharedMemo()) return;
    setYearMonth(value);
  };

  const switchPeriod = (p: Period) => {
    if (!canLeaveSharedMemo()) return;
    setPeriod(p);
  };

  /** 隣の暦日（YYYY-MM-DD）。期間の境界越えの行き先計算に使う */
  const adjacentDate = (date: string, dir: 1 | -1): string => {
    const d = new Date(`${date}T12:00:00`);
    d.setDate(d.getDate() + dir);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };

  /** 前後の期間（半月）へ1ステップ移動。月またぎも自動（8月後半→9月前半 等） */
  const stepPeriod = (dir: 1 | -1, focusDate?: string) => {
    if (!canLeaveSharedMemo()) return;
    if (workspaceView === "shift") {
      const next = adjacentPeriod(rangeDays, rangeMode, dir);
      const length = rangeDays.length;
      changeRange(next);
      if (rangeMode === "custom") {
        const end = new Date(next + "T12:00:00");
        end.setDate(end.getDate() + length - 1);
        setCustomEnd(`${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, "0")}-${String(end.getDate()).padStart(2, "0")}`);
      }
      setMobileDate(focusDate ?? null);
      return;
    }
    const t = adjacentHalf(yearMonth.year, yearMonth.month, period, dir);
    setYearMonth({ year: t.year, month: t.month });
    setPeriod(t.period);
    // スマホの日別ビュー: 指定があればその日へ（スワイプの連続性）。無ければ期間の既定へ
    setMobileDate(focusDate ?? null);
  };

  // ステッパー・スワイプ予告に出す行き先の名前（「7月後半」等。年またぎは年付き）
  const prevHalfLabel = halfLabel(
    adjacentHalf(yearMonth.year, yearMonth.month, period, -1),
    yearMonth.year,
  );
  const nextHalfLabel = halfLabel(
    adjacentHalf(yearMonth.year, yearMonth.month, period, 1),
    yearMonth.year,
  );

  // 本文が出てから先読み。スマホでは前後1日だけ、PCは従来の隣の半月。
  const prefetchedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!shiftsData || loading || shiftExportOpen || isMobile === null) return;
    if (!isMobile && workspaceView === "shift" && rangeMode !== "half") return;
    return scheduleIdlePrefetch(() => {
      for (const dir of [1, -1] as const) {
        const dates = isMobile && workspaceView === "shift"
          ? [adjacentDate(activeMobileDate, dir)]
          : halfDates(adjacentHalf(yearMonth.year, yearMonth.month, period, dir));
        const range = `start=${dates[0]}&end=${dates[dates.length - 1]}`;
        for (const key of [`/api/admin/shifts?${range}`, `/api/admin/spot-jobs?${range}`]) {
          if (prefetchedRef.current.has(key)) continue;
          prefetchedRef.current.add(key);
          void Promise.resolve(preload(key, swrFetcher)).catch(() => { prefetchedRef.current.delete(key); });
        }
      }
    });
  }, [shiftsData, loading, shiftExportOpen, isMobile, activeMobileDate, yearMonth.year, yearMonth.month, period, workspaceView, rangeMode]);

  const getCellKey = (date: string, courseId: string, slot: number, cycleNo = 0) => `${date}:${courseId}:${slot}:${cycleNo}`;

  const getCurrentDriverId = (date: string, courseId: string, slot: number, cycleNo = 0): string | null => {
    const key = getCellKey(date, courseId, slot, cycleNo);
    if (localShifts.has(key)) {
      return localShifts.get(key) ?? null;
    }
    const shift = shifts.find((s) => s.shift_date === date && s.course_id === courseId && (s.cycle_no ?? 0) === cycleNo && s.slot === slot);
    return shift?.driver_id ?? null;
  };

  // コース×日ごとに「実際に人が入っている最大 slot」（サーバー行にローカル編集を重ねた実効値）。
  // max_drivers は 2026-08-15 から上限ではなく「いつもの人数（既定枠数）」で、
  // 日単位の増員で slot が既定を超えられる。盤面の枠数は必ず slotCountFor() を使うこと
  //（既定だけを見ると増員日の割当が表示・集計から消える）。
  const effectiveMaxSlotByCourseDate = useMemo(() => {
    const eff = new Map<string, string | null>();
    for (const s of shifts) eff.set(getCellKey(s.shift_date, s.course_id, s.slot, s.cycle_no ?? 0), s.driver_id);
    for (const [k, v] of localShifts) eff.set(k, v);
    const m = new Map<string, number>();
    for (const [k, driverId] of eff) {
      if (!driverId) continue;
      // key = date:courseId:slot（date はハイフン区切り・courseId は uuid なので ":" 分割で安全）
      const [date, courseId, slotStr, cycleStr = "0"] = k.split(":");
      const slot = Number(slotStr);
      const ck = `${date}:${courseId}:${Number(cycleStr)}`;
      if ((m.get(ck) ?? 0) < slot) m.set(ck, slot);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shifts, localShifts]);

  /** そのコース×日に表示・走査すべき枠数 = max(いつもの人数, 実際に入っている最大slot) */
  const slotCountFor = (course: Course, date: string, cycleNo = 0): number =>
    Math.max(
      1,
      course.course_cycles?.find((cycle) => cycle.cycle_no === cycleNo)?.max_drivers ?? course.max_drivers ?? 1,
      effectiveMaxSlotByCourseDate.get(`${date}:${course.id}:${cycleNo}`) ?? 0,
    );

  // ローカル解除を反映した当日実績。無効便や便制へ切替前後の実績も表示へ残す。
  const assignedCycleNosByCourseDate = useMemo(() => {
    const byCourseDate = new Map<string, number[]>();
    for (const key of effectiveMaxSlotByCourseDate.keys()) {
      const [date, courseId, cycleNo] = key.split(":");
      const courseDate = `${date}:${courseId}`;
      const cycleNos = byCourseDate.get(courseDate) ?? [];
      cycleNos.push(Number(cycleNo));
      byCourseDate.set(courseDate, cycleNos);
    }
    return byCourseDate;
  }, [effectiveMaxSlotByCourseDate]);

  // 編集候補はactiveCourseCycleNosのまま。表示のために実績便を有効化しない。
  const cycleNosForCourseOnDate = (course: Course, date: string): number[] =>
    displayCourseCycleNos(course, assignedCycleNosByCourseDate.get(`${date}:${course.id}`) ?? []);

  // slot_id を便名に解決（NULL/不明＝「全休」）。希望休一覧/注記用。
  const slotName = (slotId: string | null): string =>
    slotId == null ? "全休" : slots.find((s) => s.id === slotId)?.name ?? "便";

  // コースの時間帯ラベル（時刻 or 便名）。終日(null)は null。
  const slotLabelById = (slotId: string | null | undefined): string | null => {
    if (!slotId) return null;
    const s = slots.find((x) => x.id === slotId);
    return s ? slotDisplayLabel(s) : null;
  };

  // 全休（slot_id=null）のみを「希望休」＝割当ブロック対象とする。便指定はブロックしない。
  const isDriverOffDay = (driverId: string, date: string) =>
    requests.some((r) => r.driver_id === driverId && r.request_date === date && r.slot_id == null);

  // 便指定の休み希望（全休以外）の便名一覧（注記表示用）。
  const getDriverSlotOffNames = (driverId: string, date: string): string[] =>
    requests
      .filter((r) => r.driver_id === driverId && r.request_date === date && r.slot_id != null)
      .map((r) => slotName(r.slot_id));

  // その日の稼働ドライバー（いずれかのコースに割り当てられた重複排除の id）。人数と車両過不足の元になる。
  const workingDriverIdsByDate = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const date of displayDates) {
      const set = new Set<string>();
      for (const course of courses) {
        for (const cycleNo of cycleNosForCourseOnDate(course, date)) {
          const maxSlots = slotCountFor(course, date, cycleNo);
          for (let slot = 1; slot <= maxSlots; slot++) {
            const did = getCurrentDriverId(date, course.id, slot, cycleNo);
            if (did) set.add(did);
          }
        }
      }
      m.set(date, set);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayDates, courses, localShifts, shifts]);
  const workingCountByDate = useMemo(
    () => new Map([...workingDriverIdsByDate].map(([date, ids]) => {
      const spotIds = (spotJobsByDate.get(date) ?? []).flatMap(job => job.members.flatMap(m => m.driverId ?? []));
      return [date, new Set([...ids, ...spotIds]).size];
    })),
    [workingDriverIdsByDate, spotJobsByDate],
  );
  /** コースか単発案件のどちらかに入っている */
  const worksOn = (date: string, driverId: string) =>
    !!workingDriverIdsByDate.get(date)?.has(driverId) || spotJobsByDriverDate.has(`${date}:${driverId}`);

  /** バッチ更新用: Map を重ねて効いている driverId を返す */
  const getEffectiveIdFromMap = (
    localMap: Map<string, string | null>,
    date: string,
    courseId: string,
    slot: number,
    cycleNo = 0,
  ): string | null => {
    const key = getCellKey(date, courseId, slot, cycleNo);
    if (localMap.has(key)) return localMap.get(key) ?? null;
    const shift = shifts.find((s) => s.shift_date === date && s.course_id === courseId && (s.cycle_no ?? 0) === cycleNo && s.slot === slot);
    return shift?.driver_id ?? null;
  };

  /** その日に当該ドライバーが割り当てられている全コース（複数シフト対応） */
  const findDriverPlacementsOnDate = (
    localMap: Map<string, string | null>,
    date: string,
    driverId: string,
  ): { courseId: string; cycleNo: number; slot: number }[] => {
    const out: { courseId: string; cycleNo: number; slot: number }[] = [];
    for (const c of courses) {
      for (const cycleNo of cycleNosForCourseOnDate(c, date)) {
        const maxSlots = slotCountFor(c, date, cycleNo);
        for (let s = 1; s <= maxSlots; s++) {
          if (getEffectiveIdFromMap(localMap, date, c.id, s, cycleNo) === driverId) {
            out.push({ courseId: c.id, cycleNo, slot: s });
          }
        }
      }
    }
    return out;
  };

  /** 車両など「1日1台」前提のロジック用の代表 placement（先頭コース） */
  const findDriverPlacementOnDate = (
    localMap: Map<string, string | null>,
    date: string,
    driverId: string,
  ): { courseId: string; cycleNo: number; slot: number } | null => {
    return findDriverPlacementsOnDate(localMap, date, driverId)[0] ?? null;
  };

  /** 親 shift 行の vehicle_id を解決（車両選択はドライバー×日単位だが保存はシフト行） */
  /** 車両ごとの「この日に交換の距離へ届く」見込み。予定の範囲で届かない車は入らない */
  const oilForecastByVehicle = useMemo(() => {
    if (!oilHistory) return new Map<string, OilForecast>();
    return forecastOilChangesByVehicle({
      vehicles: fleetVehicles,
      shifts: shifts
        .filter((s) => s.shift_date >= today && s.vehicle_id)
        .map((s) => ({ date: s.shift_date, courseId: s.course_id, vehicleId: s.vehicle_id ?? null })),
      courseKmPerDay: oilHistory.courseKmPerDay,
      vehicleKmPerDay: oilHistory.vehicleKmPerDay,
      fleetKmPerDay: oilHistory.fleetKmPerDay,
    });
  }, [oilHistory, fleetVehicles, shifts, today]);

  const getCurrentVehicleForDriverOnDate = (date: string, driverId: string): string | null => {
    const dk = driverDayVehicleKey(date, driverId);
    if (localVehicleByDriverDay.has(dk)) return localVehicleByDriverDay.get(dk) ?? null;
    const placements = findDriverPlacementsOnDate(localShifts, date, driverId);
    return placements.map(p => displayShiftAt(date, p)).find(row => row?.vehicle_id)?.vehicle_id ?? null;
  };

  // その日に使えない車両と理由（date → vehicle_id → 理由）。終わり未定はどの日にも割り当てできない（APIの判定と同じ）。
  const unavailableByDate = useMemo(() => {
    const m = new Map<string, Map<string, string>>();
    for (const date of displayDates) {
      m.set(date, new Map(fleetVehicles.filter(v => v.is_unavailable).map(v => [v.id, v.unavailable_reason?.trim() || "使用不可"])));
    }
    for (const l of vehicleLoans) {
      const day = m.get(l.loan_date);
      if (day && !day.has(l.vehicle_id)) day.set(l.vehicle_id, loanReason(l.note));
    }
    return m;
  }, [vehicleLoans, fleetVehicles, displayDates]);

  const shiftsByCell = useMemo(() => new Map(shifts.map(row =>
    [getCellKey(row.shift_date, row.course_id, row.slot, row.cycle_no ?? 0), row] as const)), [shifts]);

  type Placement = ReturnType<typeof findDriverPlacementsOnDate>[number];
  const shiftAt = (date: string, p: Placement) =>
    shiftsByCell.get(getCellKey(date, p.courseId, p.slot, p.cycleNo));
  // 保存の比較には元の行を使い、表示はドライバーごとの1日の配車で解決する。
  const effectiveShiftsByCell = useMemo(() => new Map(resolveShiftDayVehicles(shifts).map(row =>
    [getCellKey(row.shift_date, row.course_id, row.slot, row.cycle_no ?? 0), row] as const)), [shifts]);
  const displayShiftAt = (date: string, p: Placement) =>
    effectiveShiftsByCell.get(getCellKey(date, p.courseId, p.slot, p.cycleNo));

  const representativeShift = (date: string, driverId: string) => {
    const placement = findDriverPlacementOnDate(localShifts, date, driverId);
    return placement ? displayShiftAt(date, placement) : undefined;
  };

  const getCurrentExternalForDriverOnDate = (date: string, driverId: string): boolean =>
    localExternalByDriverDay.get(driverDayVehicleKey(date, driverId)) ??
    representativeShift(date, driverId)?.uses_external_vehicle === true;

  /** その日に車両がすでに割り当てられているドライバー（vehicle_id → driver_id[]） */
  const vehicleHoldersByDate = useMemo(() => {
    const byDate = new Map<string, Map<string, string[]>>();
    for (const date of displayDates) {
      const inner = new Map<string, string[]>();
      for (const d of driversWithCourses) {
        const placement = findDriverPlacementOnDate(localShifts, date, d.id);
        if (!placement) continue;
        const vid = getCurrentVehicleForDriverOnDate(date, d.id);
        if (!vid) continue;
        const arr = inner.get(vid);
        if (arr) arr.push(d.id);
        else inner.set(vid, [d.id]);
      }
      for (const m of (spotJobsByDate.get(date) ?? []).flatMap(job => job.members)) if (m.vehicleId) {
        inner.set(m.vehicleId, [...new Set([...inner.get(m.vehicleId) ?? [], m.driverId ?? `spot:${m.id}`])]);
      }
      byDate.set(date, inner);
    }
    return byDate;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayDates, driversWithCourses, localShifts, localVehicleByDriverDay, shifts, spotJobsByDate]);

  const spotMemberName = (m: SpotJob["members"][number]) => {
    const driver = m.driverId ? drivers.find(d => d.id === m.driverId) : undefined;
    return driver ? getDisplayName(driver) : spotJobsData?.drivers.find(d => d.id === m.driverId)?.name ?? m.displayName ?? "別のドライバー";
  };

  // その日の車両の余り・不足（稼働人数の下に出す）。
  // 必要台数は「割り当て済みの車の台数（同じ車を時間帯違いで2人が使う分は1台）＋車未割当で他社車両でもない人数」。
  const fleetAvailabilityByDate = useMemo(() => new Map(displayDates.map(date => {
    const workingIds = workingDriverIdsByDate.get(date) ?? new Set<string>();
    const vehiclesByDriver = new Map<string, string[]>();
    const externalOnly = new Set<string>();
    for (const id of workingIds) {
      const key = driverDayVehicleKey(date, id);
      const rows = findDriverPlacementsOnDate(localShifts, date, id).map(p => displayShiftAt(date, p));
      const ids = rows.map(row => localVehicleByDriverDay.has(key) ? localVehicleByDriverDay.get(key) : row?.vehicle_id);
      vehiclesByDriver.set(id, ids.filter((vid): vid is string => !!vid));
      if (rows.length && rows.every(row => localExternalByDriverDay.get(key) ?? row?.uses_external_vehicle)) externalOnly.add(id);
    }
    // 便ごとに車が違う人もいるため、その日に使う車をすべて数える
    const usedBy = new Map<string, string>();
    for (const [driverId, ids] of vehiclesByDriver) for (const vehicleId of new Set(ids)) {
      const driver = drivers.find(d => d.id === driverId);
      const name = driver ? getDisplayName(driver) : "別のドライバー";
      usedBy.set(vehicleId, usedBy.has(vehicleId) ? `${usedBy.get(vehicleId)}・${name}` : name);
    }
    // 単発案件は車を使う人だけを台数に数える（車のいらない応援もあるため）
    const shiftUsedBy = new Map(usedBy);
    const spotIds: string[] = [];
    for (const job of spotJobsByDate.get(date) ?? []) for (const m of job.members) if (m.vehicleId) {
      const spotId = `spot:${m.id}`;
      spotIds.push(spotId);
      vehiclesByDriver.set(spotId, [m.vehicleId]);
      const name = spotMemberName(m);
      const current = usedBy.get(m.vehicleId);
      if (!current?.split("・").includes(name)) usedBy.set(m.vehicleId, current ? `${current}・${name}` : name);
    }
    return [date, { usedBy, shiftUsedBy, ...dailyFleetAvailability({
      fleet: fleetVehicles, loanedIds: new Set(unavailableByDate.get(date)?.keys()), workingDriverIds: [...workingIds, ...spotIds],
      vehicleOf: id => vehiclesByDriver.get(id), isExternal: id => externalOnly.has(id),
    }) }];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  })), [displayDates, drivers, fleetVehicles, unavailableByDate, workingDriverIdsByDate, localVehicleByDriverDay, localExternalByDriverDay, localShifts, shifts, spotJobsByDate, spotJobsData]);

  /** その日に2人以上へ割り当てられている車両 id（シフト表のナンバーを赤枠にする） */
  const duplicateVehicleIdsByDate = useMemo(
    () => new Map([...vehicleHoldersByDate].map(([date, holders]) => [date, duplicateVehicleIds(holders)])),
    [vehicleHoldersByDate],
  );
  const isDuplicateVehicle = (date: string, vehicleId: string | null | undefined) =>
    !!vehicleId && (duplicateVehicleIdsByDate.get(date)?.has(vehicleId) ?? false);
  const DUPLICATE_VEHICLE_TITLE = "同じ車両を2人以上に割り当てています";

  /** その日その車両を使っている「他の」ドライバー名（重複割り当て検知用） */
  const getOtherVehicleHolderName = (
    date: string,
    vehicleId: string,
    selfDriverId: string,
  ): string | null => {
    const holders = vehicleHoldersByDate.get(date)?.get(vehicleId);
    if (!holders) return null;
    const otherId = holders.find((id) => id !== selfDriverId);
    if (!otherId) return null;
    const od = drivers.find((d) => d.id === otherId);
    return od ? getDisplayName(od) : "別のドライバー";
  };

  // 実際の割り当て反映（競合チェックは呼び出し側）。
  const applyVehicleForDriverOnDate = (date: string, driverId: string, vehicleId: string | null) => {
    const dk = driverDayVehicleKey(date, driverId);
    if (vehicleId) lastVehicleByDriverDayRef.current.set(dk, vehicleId);
    else lastVehicleByDriverDayRef.current.delete(dk);
    setLocalVehicleByDriverDay((prev) => new Map(prev).set(dk, vehicleId));
    // 車両を選んだら他社車両フラグは解除する。
    setLocalExternalByDriverDay((prev) => new Map(prev).set(dk, false));
    // 車両は1日1台。当該ドライバーの全コース行へ同じ車両を即時保存
    for (const p of findDriverPlacementsOnDate(localShifts, date, driverId)) {
      persistVehicle(date, p.courseId, p.slot, vehicleId, false, p.cycleNo);
    }
  };

  const setVehicleForDriverOnDate = (date: string, driverId: string, vehicleId: string | null) => {
    if (!canDispatch) return;
    if (vehicleId) {
      const reason = unavailableByDate.get(date)?.get(vehicleId);
      if (reason) {
        setErrorState({ title: "車両を割り当てできません", message: `この車両はこの日使えません（${reason}）。` });
        return;
      }
      // 他ドライバーと重複する場合は、ブロックせず確認（OKなら重複割り当て）。
      // 編集モーダルは中央固定になったので閉じずに、ConfirmDialog をその上へ重ねる。
      const holder = getOtherVehicleHolderName(date, vehicleId, driverId);
      if (holder) {
        setConfirmState({
          message:
            `この車両は同じ日に ${holder} さんへ割り当て済みです。重複して割り当てますか？\n` +
            `（時間帯を分けて同じ車両を使う場合などに使用してください）`,
          onConfirm: () => applyVehicleForDriverOnDate(date, driverId, vehicleId),
        });
        return;
      }
    }
    applyVehicleForDriverOnDate(date, driverId, vehicleId);
  };

  /** 他社車両フラグの設定（ON時は自社車両をクリア）。 */
  const setExternalForDriverOnDate = (date: string, driverId: string, external: boolean) => {
    if (!canDispatch) return;
    const dk = driverDayVehicleKey(date, driverId);
    if (external) lastVehicleByDriverDayRef.current.delete(dk);
    setLocalExternalByDriverDay((prev) => new Map(prev).set(dk, external));
    if (external) setLocalVehicleByDriverDay((prev) => new Map(prev).set(dk, null));
    for (const p of findDriverPlacementsOnDate(localShifts, date, driverId)) {
      persistVehicle(date, p.courseId, p.slot, external ? null : getCurrentVehicleForDriverOnDate(date, driverId), external, p.cycleNo);
    }
  };

  /** 現在の枠数（いつもの人数 or その日の増員後）内で空いている最小 slot。無ければ null */
  const findFreeSlotOnCourse = (
    date: string,
    courseId: string,
    localMap: Map<string, string | null>,
    cycleNo = 0,
  ): number | null => {
    const course = courses.find((c) => c.id === courseId);
    if (!course) return null;
    const maxSlots = slotCountFor(course, date, cycleNo);
    for (let s = 1; s <= maxSlots; s++) {
      if (!getEffectiveIdFromMap(localMap, date, courseId, s, cycleNo)) return s;
    }
    return null;
  };

  const hasFreeSlotOnCourse = (date: string, courseId: string, localMap: Map<string, string | null>): boolean =>
    findFreeSlotOnCourse(date, courseId, localMap) !== null;

  /** 指定コースに当該ドライバーを「追加」できるか（既存割当は維持）。
   *  枠が埋まっていても追加は可能（確認モーダル経由で日単位に増枠する）ため、
   *  重複だけを弾く（2026-08-15〜）。 */
  const canAddDriverToCourse = (
    date: string,
    driverId: string,
    courseId: string,
    baseMap: Map<string, string | null>,
  ): boolean => {
    // すでにそのコースに入っているなら追加不可（重複防止）
    return !findDriverPlacementsOnDate(baseMap, date, driverId).some((p) => p.courseId === courseId);
  };

  // コースを外した時点の車両を覚えておく（key: driverDayVehicleKey）。
  // 「コースだけ後から変更」＝外す→付け直す、の順で操作すると外した時点で車両が
  // クリアされるため、付け直し時にここから引き継ぐ（車両をリセットしない）。
  const lastVehicleByDriverDayRef = useRef(new Map<string, string>());

  /** 割当のコミット（枠の確保は呼び出し側で済んでいる前提）。保存+車両引き継ぎまで行う */
  const commitAddDriverToCourse = (date: string, driverId: string, courseId: string, slot: number, cycleNo = 0) => {
    setLocalShifts((prev) => {
      const next = new Map(prev);
      next.set(getCellKey(date, courseId, slot, cycleNo), driverId);
      return next;
    });
    // 割当を即時保存し、既存の当日車両は配車権限がある場合のみ新しい行へ引き継ぐ（車両は1日1台）。
    // 現在車両が無い場合でも、直前にコースを外した時の車両が残っていれば引き継ぐ
    const vehicleMemoryKey = driverDayVehicleKey(date, driverId);
    const existingPlacements = findDriverPlacementsOnDate(localShifts, date, driverId);
    const assignments = coursesWithVehicles(date, driverId, existingPlacements)
      .map(group => group.vehicle).filter(vehicle => vehicle.kind !== "none");
    const hasOneVehicle = new Set(assignments.map(exportVehicleKey)).size <= 1;
    const carriedVehicleId =
      (localVehicleByDriverDay.has(vehicleMemoryKey) || hasOneVehicle
        ? getCurrentVehicleForDriverOnDate(date, driverId) : null) ??
      (existingPlacements.length === 0 ? lastVehicleByDriverDayRef.current.get(vehicleMemoryKey) ?? null : null);
    persistAssignment(date, courseId, slot, driverId, cycleNo, null);
    if (carriedVehicleId && canDispatch) {
      // 割当と同じ列へ直ちに積む。後から選んだ車両を引き継ぎで上書きしない。
      persistVehicle(date, courseId, slot, carriedVehicleId, false, cycleNo);
      setLocalVehicleByDriverDay(prev => new Map(prev).set(vehicleMemoryKey, carriedVehicleId));
    }
  };

  /** ドライバーを指定コースへ追加（他コースの割当は消さない＝複数シフト）。
   *  いつもの人数（max_drivers）が埋まっている日は確認モーダルを出し、
   *  「この日だけ増枠」または「いつもの人数を更新」を選んでから追加する。 */
  const addDriverToCourseOnDate = (date: string, driverId: string, courseId: string, cycleNo = 0) => {
    if (!canWrite) return;
    const driver = drivers.find((d) => d.id === driverId);
    if (!driver) return;

    const allowedCourses = getDriverCourseIds(driver);
    if (!allowedCourses.includes(courseId)) return;

    if (isDriverOffDay(driverId, date)) {
      setErrorState({
        title: "割り当てできません",
        message: "この日は希望休が登録されているため、このドライバーを割り当てられません。",
      });
      return;
    }

    // すでに同じコースに入っているなら何もしない
    if (findDriverPlacementsOnDate(localShifts, date, driverId).some((p) => p.courseId === courseId && p.cycleNo === cycleNo)) {
      return;
    }

    const freeSlot = findFreeSlotOnCourse(date, courseId, localShifts, cycleNo);
    if (freeSlot === null) {
      const course = courses.find((c) => c.id === courseId);
      if (!course) return;
      setOverCapacityPrompt({
        date,
        driverId,
        courseId,
        cycleNo,
        nextSlot: slotCountFor(course, date, cycleNo) + 1,
      });
      return;
    }
    commitAddDriverToCourse(date, driverId, courseId, freeSlot, cycleNo);
  };

  /** コース名から未割当の全便を追加。満員の便は従来の増枠確認を順に出す。 */
  const addDriverToAllCourseCycles = (date: string, driverId: string, courseId: string, cycleNos: number[]) => {
    if (!canWrite || isDriverOffDay(driverId, date)) return;
    const driver = drivers.find((item) => item.id === driverId);
    const course = courses.find((item) => item.id === courseId);
    if (!driver || !course || !getDriverCourseIds(driver).includes(courseId)) return;
    const missing = cycleNos.filter((cycleNo) =>
      !findDriverPlacementsOnDate(localShifts, date, driverId).some((p) => p.courseId === courseId && p.cycleNo === cycleNo),
    );
    const fullIndex = missing.findIndex((cycleNo) => findFreeSlotOnCourse(date, courseId, localShifts, cycleNo) === null);
    if (fullIndex >= 0) {
      const cycleNo = missing[fullIndex];
      setOverCapacityPrompt({
        date, driverId, courseId, cycleNo,
        nextSlot: slotCountFor(course, date, cycleNo) + 1,
        remainingCycleNos: missing.filter((_, index) => index !== fullIndex),
      });
      return;
    }
    for (const cycleNo of missing) {
      const slot = findFreeSlotOnCourse(date, courseId, localShifts, cycleNo);
      if (slot !== null) commitAddDriverToCourse(date, driverId, courseId, slot, cycleNo);
    }
  };

  /** コース別の見出しから「いつもの人数」を変える。保存できてから表に反映する。 */
  const saveCourseUsualCount = async (courseId: string, count: number) => {
    await apiFetch(`/api/admin/courses/${courseId}`, {
      method: "PUT",
      body: JSON.stringify({ max_drivers: count }),
    });
    setCourses((list) => list.map((c) => (c.id === courseId ? { ...c, max_drivers: count } : c)));
  };

  /** 「いつもの人数」（courses.max_drivers）を更新。失敗しても割当自体は成立している前提 */
  const updateCourseUsualCount = async (courseId: string, count: number) => {
    const prev = courses;
    setCourses((list) =>
      list.map((c) => (c.id === courseId ? { ...c, max_drivers: count } : c)),
    );
    try {
      await apiFetch(`/api/admin/courses/${courseId}`, {
        method: "PUT",
        body: JSON.stringify({ max_drivers: count }),
      });
    } catch (e) {
      setCourses(prev);
      setErrorState({
        title: "いつもの人数を更新できませんでした",
        message: "この日の割当自体は保存されています。表示の並びをコース軸にして、「いつも○人」から変更してください。",
        detail: e instanceof Error ? e.message : undefined,
      });
    }
  };

  /** ドライバーを指定コースから外す（他コースの割当は維持。最後の1件なら車両もクリア） */
  const removeDriverFromCourseOnDate = (date: string, driverId: string, courseId: string, cycleNo?: number) => {
    if (!canWrite) return;
    const placements = findDriverPlacementsOnDate(localShifts, date, driverId);
    const wasLast = placements.length <= 1;
    // 最後の1件を外すとき、当日の車両を記憶しておく（付け直し時に引き継ぐため）
    if (wasLast) {
      const currentVid = getCurrentVehicleForDriverOnDate(date, driverId);
      if (currentVid) lastVehicleByDriverDayRef.current.set(driverDayVehicleKey(date, driverId), currentVid);
    }
    // このコースで当該ドライバーが入っているスロット（保存対象）
    const cleared = placements.filter((p) => p.courseId === courseId && (cycleNo == null || p.cycleNo === cycleNo));
    const remaining = placements.filter(p => !cleared.includes(p));
    const vehicleId = getCurrentVehicleForDriverOnDate(date, driverId);
    const dayVehicles = coursesWithVehicles(date, driverId, placements).map(group => group.vehicle);
    const singleFleet = vehicleId && dayVehicles.every(vehicle => vehicle.kind === "fleet" && vehicle.plate.id === vehicleId);
    // 唯一の保存元のコースを外しても、その日の残りの稼働へ車両を残す。
    // 引き継ぎが保存できた後に担当を解除し、途中失敗で車両情報を失わないようにする。
    const preserveVehicle = canDispatch && singleFleet && remaining.length
      ? Promise.all(remaining.filter(p => !shiftAt(date, p)?.vehicle_id).map(p =>
          persistVehicle(date, p.courseId, p.slot, vehicleId, false, p.cycleNo)))
      : undefined;
    if (preserveVehicle) setLocalVehicleByDriverDay(prev => new Map(prev).set(driverDayVehicleKey(date, driverId), vehicleId));
    setLocalShifts((prev) => {
      const next = new Map(prev);
      for (const placement of cleared) {
        next.set(getCellKey(date, courseId, placement.slot, placement.cycleNo), null);
      }
      return next;
    });
    if (wasLast) {
      setLocalVehicleByDriverDay((prev) => {
        const next = new Map(prev);
        next.set(driverDayVehicleKey(date, driverId), null);
        return next;
      });
    }
    // 外したセルを即時保存（driverId=null。車両はサーバー側で連動クリア）
    for (const placement of cleared) {
      void persistAssignment(date, courseId, placement.slot, null, placement.cycleNo, driverId, preserveVehicle);
    }
  };

  // ============================================================
  // D&D コピー（A3）: コース札と車両札をそれぞれドラッグして複製する。
  //   同一ドライバーの行 → ドロップ位置までの範囲フィル（連日コピー）
  //   別ドライバーのセル → その日へ単セルコピー（担当可能コースのみ）
  // 時間上書きは複製しない（コース標準が効く）。
  // ============================================================
  const [dragSource, setDragSource] = useState<{
    date: string;
    driverId: string;
    kind: "course" | "vehicle";
    frames?: { courseId: string; cycleNo: number }[];
    vehicleId?: string;
  } | null>(null);
  const [dragOverCell, setDragOverCell] = useState<{ date: string; driverId: string } | null>(null);

  /** ドロップ可能か（自セル・全休日・担当可能コースなしは不可）。 */
  const isValidDropTarget = (date: string, driverId: string): boolean => {
    const correctionState = correctionStateFor(date, driverId);
    if (correctionState !== "editable" && correctionState !== "correction") return false;
    if (!dragSource || (dragSource.kind === "course" ? !canWrite : !canDispatch)) return false;
    if (dragSource.date === date && dragSource.driverId === driverId) return false;
    if (dragSource.kind === "vehicle") {
      return findDriverPlacementsOnDate(localShifts, date, driverId).length > 0;
    }
    if (isDriverOffDay(driverId, date)) return false;
    if (driverId !== dragSource.driverId) {
      const d = drivers.find((x) => x.id === driverId);
      if (!d) return false;
      const allowed = new Set(getDriverCourseIds(d));
      if (!dragSource.frames?.some((f) => allowed.has(f.courseId))) return false;
    }
    return true;
  };

  /**
   * コース割当を対象ドライバー×対象日へ複製する。希望休・担当外・定員満はスキップし、
   * スキップがあった場合のみまとめて通知する（1件ずつダイアログは出さない）。
   */
  const copyCoursesTo = (
    srcFrames: { courseId: string; cycleNo: number }[],
    targetDriverId: string,
    targetDates: string[],
  ) => {
    const driver = drivers.find((d) => d.id === targetDriverId);
    if (!driver) return;
    const allowed = new Set(getDriverCourseIds(driver));
    const notes: string[] = [];
    let applied = 0;
    const updates = new Map<string, string>(); // cellKey → driverId（同一バッチ内の空き枠判定にも使う）
    for (const date of targetDates) {
      const state = correctionStateFor(date, targetDriverId);
      if (state !== "editable" && state !== "correction") {
        notes.push(`${formatDate(date)}: 確定済みのためスキップ`);
        continue;
      }
      if (isDriverOffDay(targetDriverId, date)) {
        notes.push(`${formatDate(date)}: 希望休（全休）のためスキップ`);
        continue;
      }
      for (const { courseId, cycleNo: srcCycleNo } of srcFrames) {
        const course = courses.find((c) => c.id === courseId);
        if (!course) continue;
        if (!allowed.has(courseId)) {
          notes.push(`${formatDate(date)} ${courseShiftLabel(course)}: 担当可能コースでないためスキップ`);
          continue;
        }
        // すでに同じ枠に入っている日は黙ってスキップ（コピーの意図は満たされている）
        if (
          findDriverPlacementsOnDate(localShifts, date, targetDriverId).some(
            (p) => p.courseId === courseId && (p.cycleNo ?? 0) === (course.uses_cycles ? srcCycleNo : 0),
          )
        ) {
          continue;
        }
        // 複製先の便はドラッグ元と同じ。元の便が無効になっていたら入れられない
        const activeCycles = activeCourseCycleNos(course);
        let cycleNo = 0;
        if (course.uses_cycles) {
          if (!activeCycles.includes(srcCycleNo)) {
            notes.push(
              `${formatDate(date)} ${courseCycleLabel(course, srcCycleNo)}: この便が使えないためスキップ`,
            );
            continue;
          }
          cycleNo = srcCycleNo;
        }
        // 一括コピーは黙って増枠しない（増枠はセルからの個別追加で確認モーダルを経由）
        const maxSlots = slotCountFor(course, date, cycleNo);
        let slot: number | null = null;
        for (let s = 1; s <= maxSlots; s++) {
          const k = getCellKey(date, courseId, s, cycleNo);
          const eff = updates.has(k) ? updates.get(k) : getEffectiveIdFromMap(localShifts, date, courseId, s, cycleNo);
          if (!eff) {
            slot = s;
            break;
          }
        }
        if (slot == null) {
          notes.push(
            `${formatDate(date)} ${courseShiftLabel(course)}: 枠に空きがないためスキップ（セルから追加すると増枠できます）`,
          );
          continue;
        }
        updates.set(getCellKey(date, courseId, slot, cycleNo), targetDriverId);
        applied++;
        void persistAssignment(date, courseId, slot, targetDriverId, cycleNo, null);
      }
    }
    if (updates.size > 0) {
      setLocalShifts((prev) => {
        const next = new Map(prev);
        for (const [k, v] of updates) next.set(k, v);
        return next;
      });
    }
    if (notes.length > 0) {
      setErrorState({
        title: "一部コピーできませんでした",
        // 保存は投げっぱなしなので、ここで言えるのは「送った件数」まで。
        // 保存が失敗すれば別途エラーが出て盤面が取り直される
        message: `${applied} 件を反映しています。以下はスキップしています。\n\n${notes.join("\n")}`,
      });
    }
  };

  const handleCellDrop = (targetDate: string, targetDriverId: string) => {
    if (!dragSource) return;
    const { date: srcDate, driverId: srcDriverId, frames, kind, vehicleId } = dragSource;
    setDragSource(null);
    setDragOverCell(null);
    if (kind === "course" && !frames?.length) return;
    if (targetDriverId === srcDriverId) {
      // 横フィル: ドラッグ元〜ドロップ位置の全日（元日を除く）へ連日コピー
      const si = displayDates.indexOf(srcDate);
      const ti = displayDates.indexOf(targetDate);
      if (si < 0 || ti < 0) return;
      const [a, b] = si < ti ? [si, ti] : [ti, si];
      const dates = displayDates.slice(a, b + 1).filter((d) => d !== srcDate);
      if (kind === "vehicle" && vehicleId) {
        for (const date of dates) {
          const state = correctionStateFor(date, srcDriverId);
          if ((state === "editable" || state === "correction") && findDriverPlacementsOnDate(localShifts, date, srcDriverId).length > 0) setVehicleForDriverOnDate(date, srcDriverId, vehicleId);
        }
      } else if (frames) copyCoursesTo(frames, srcDriverId, dates);
    } else {
      if (kind === "vehicle" && vehicleId) setVehicleForDriverOnDate(targetDate, targetDriverId, vehicleId);
      else if (frames) copyCoursesTo(frames, targetDriverId, [targetDate]);
    }
  };

  // 担当の解除でも車両は変わるため、同じ枠の割当・配車は同じ順番で保存する。
  const cellSaveQueue = useRef(new Map<string, Promise<Shift | null>>());
  const enqueueCellSave = (
    key: string,
    kind: "assignment" | "vehicle",
    save: (previous: Shift | undefined) => Promise<{ shift: Shift }>,
  ) => {
    const previous = cellSaveQueue.current.get(key);
    const displayedRow = shiftsByCell.get(key);
    cellEditVersion.current++;
    setAutoSaving(n => n + 1);
    const run = (async () => {
      const baseline = previous ? await previous : displayedRow;
      // 先行の保存が失敗した枠だけ、待機中の操作を取り消す。
      if (baseline === null) return null;
      try {
        const { shift } = await save(baseline);
        setShifts(rows => rows.some(row => row.id === shift.id)
          ? rows.map(row => row.id === shift.id ? { ...row, ...shift } : row)
          : [...rows, shift]);
        scheduleRevalidate();
        return shift;
      } catch (e) {
        const conflict = e instanceof Error && e.message.includes("別の変更が保存されています");
        setErrorState(conflict ? {
          title: "別の変更が保存されています",
          message: "この枠が更新されています。最新の内容を確認してから、もう一度変更してください。",
        } : {
          title: kind === "vehicle" ? "車両の保存に失敗しました" : "自動保存に失敗しました",
          message: "最新の状態を読み込みます。通信状況を確認して、もう一度お試しください。",
          detail: e instanceof Error ? e.message : undefined,
        });
        // 他の枠の保存も落ち着いてから、楽観表示を最新データに戻す。
        needsCellRecovery.current = true;
        scheduleRevalidate(false);
        return null;
      }
    })();
    cellSaveQueue.current.set(key, run);
    void run.finally(() => {
      if (cellSaveQueue.current.get(key) === run) cellSaveQueue.current.delete(key);
      setAutoSaving(n => Math.max(0, n - 1));
    });
    return run;
  };

  const persistAssignment = (
    date: string, courseId: string, slot: number, driverId: string | null,
    cycleNo = 0, expectedDriverId: string | null = null,
    beforeSave?: Promise<(Shift | null | undefined)[]>,
  ) => {
    if (!canWrite) return;
    return enqueueCellSave(getCellKey(date, courseId, slot, cycleNo), "assignment", async () => {
      if (beforeSave && (await beforeSave).some(row => !row)) throw new Error("車両を引き継げなかったため、コースの解除を中止しました。");
      return apiFetch<{ shift: Shift }>("/api/admin/shifts", {
        method: "POST",
        body: JSON.stringify({
          shiftDate: date, courseId, cycleNo, slot, driverId,
          expectedDriverId, hasExpectation: true,
        }),
      });
    });
  };

  const persistVehicle = (
    date: string, courseId: string, slot: number, vehicleId: string | null,
    usesExternal = false, cycleNo = 0,
  ) => {
    if (!canDispatch) return;
    return enqueueCellSave(getCellKey(date, courseId, slot, cycleNo), "vehicle", previous =>
      apiFetch<{ shift: Shift }>("/api/admin/shifts/vehicle", {
        method: "POST",
        body: JSON.stringify({
          shiftDate: date, courseId, cycleNo, slot, vehicleId, usesExternalVehicle: usesExternal,
          expectedVehicleId: previous?.vehicle_id ?? null, hasExpectation: true,
          expectedDriverId: previous?.driver_id ?? null,
        }),
      }));
  };

  /**
   * シフト行の時間・集合場所の個別上書きを即時保存（A2）。null=上書き解除でコース標準に戻る。
   * ローカル shifts へ楽観反映し、応答の行で同期する（行が未取得ならそこで追補）。
   */
  const persistTimes = (
    date: string,
    courseId: string,
    slot: number,
    patch: {
      meetingPlace?: string | null;
      meetingTime?: string | null;
      arrivalTime?: string | null;
      endTime?: string | null;
    },
    cycleNo = 0,
  ) => {
    if (!canWrite) return;
    setShifts((prev) =>
      prev.map((s) =>
        s.shift_date === date && s.course_id === courseId && (s.cycle_no ?? 0) === cycleNo && s.slot === slot
          ? {
              ...s,
              ...(patch.meetingPlace !== undefined ? { meeting_place: patch.meetingPlace } : {}),
              ...(patch.meetingTime !== undefined ? { meeting_time: patch.meetingTime } : {}),
              ...(patch.arrivalTime !== undefined ? { arrival_time: patch.arrivalTime } : {}),
              ...(patch.endTime !== undefined ? { end_time: patch.endTime } : {}),
            }
          : s,
      ),
    );
    setAutoSaving((n) => n + 1);
    apiFetch<{ shift: Shift }>("/api/admin/shifts/times", {
      method: "POST",
      body: JSON.stringify({ shiftDate: date, courseId, cycleNo, slot, ...patch }),
    })
      .then((res) => {
        const row = res.shift;
        setShifts((prev) => {
          if (prev.some((s) => s.id === row.id)) {
            return prev.map((s) =>
              s.id === row.id
                ? {
                    ...s,
                    meeting_place: row.meeting_place ?? null,
                    meeting_time: row.meeting_time ?? null,
                    arrival_time: row.arrival_time ?? null,
                    end_time: row.end_time ?? null,
                  }
                : s,
            );
          }
          // 割当直後などでローカル未取得の行は応答で追補（drivers 等のネストは無いが表示には未使用）
          return [...prev, { ...row, drivers: row.drivers ?? null }];
        });
        scheduleRevalidate();
      })
      .catch((e) => {
        console.error(e);
        setErrorState({
          title: "時間の保存に失敗しました",
          message:
            "時間・集合場所の変更をサーバーに保存できませんでした。最新の状態に戻します。\n通信状況を確認のうえ、もう一度お試しください。",
          detail: e instanceof Error ? e.message : undefined,
        });
        void load({ silent: true });
      })
      .finally(() => setAutoSaving((n) => Math.max(0, n - 1)));
  };

  // 希望休セル → 日単位の管理モーダルを開き、その日の変更履歴を取得。
  const openOffModal = (driverId: string, date: string) => {
    setOffModal({ driverId, date });
    setOffHistory(null);
    setOffHistoryLoading(true);
    apiFetch<{ logs: ShiftLog[] }>(
      `/api/admin/shifts/requests/history?driverId=${encodeURIComponent(driverId)}&date=${encodeURIComponent(date)}`,
    )
      .then((d) => setOffHistory(d.logs ?? []))
      .catch(() => setOffHistory([]))
      .finally(() => setOffHistoryLoading(false));
  };

  // 希望休1件を解除（確認 → DELETE → 状態反映）。一覧/モーダル共通。
  const deleteOffRequest = (driver: Driver, r: ShiftRequest) => {
    setConfirmState({
      message: `${getDisplayName(driver)} の希望休（${formatDate(r.request_date)} ${slotName(r.slot_id)}）を解除しますか？`,
      onConfirm: async () => {
        try {
          await apiFetch(`/api/admin/shifts/requests/${r.id}`, { method: "DELETE" });
          setRequests((prev) => prev.filter((x) => x.id !== r.id));
          scheduleRevalidate();
        } catch (e) {
          console.error(e);
          setErrorState({
            title: "希望休の解除に失敗しました",
            message:
              "サーバーでエラーが発生したため、希望休を解除できませんでした。もう一度お試しください。",
          });
        }
      },
    });
  };

  /** その日に休みの人（その日いずれのコースにも割り当てられていない人）の名前リスト（コース未登録ドライバーは対象外） */
  /**
   * その日いずれかの枠に入っているドライバー。
   * ★便（cycle_no）を必ず見る。0 固定にすると C1/C2 のコースで誰も拾えず、
   *   稼働している人まで「未割当」に出る（2026-09-19 にエクスポートで発覚）。
   */
  const assignedDriverIdsOnDate = (date: string): Set<string> => {
    const assigned = new Set<string>();
    courses.forEach((course) => {
      for (const cycleNo of cycleNosForCourseOnDate(course, date)) {
        const maxSlots = slotCountFor(course, date, cycleNo);
        for (let slot = 1; slot <= maxSlots; slot++) {
          const driverId = getCurrentDriverId(date, course.id, slot, cycleNo);
          if (driverId) assigned.add(driverId);
        }
      }
    });
    return assigned;
  };

  /** その日に未割当（いずれのコースにも入っていない）ドライバー実体。名簿と同じ No. 順。 */
  const getUnassignedDriversOnDate = (date: string): Driver[] => {
    const assignedOnDate = assignedDriverIdsOnDate(date);
    return driversWithCourses.filter((d) => !assignedOnDate.has(d.id) && !spotJobsByDriverDate.has(`${date}:${d.id}`));
  };

  // ドライバー×コースの割当実績（表示期間内 + 期間前35日）。「＋コース」チップで
  // 「よく入るコース」を先頭に出すための頻度・最終利用日マップ。
  const courseUsageByDriver = useMemo(() => {
    const map = new Map<string, Map<string, { count: number; last: string }>>();
    const add = (driverId: string | null, courseId: string, date: string) => {
      if (!driverId) return;
      let byCourse = map.get(driverId);
      if (!byCourse) {
        byCourse = new Map();
        map.set(driverId, byCourse);
      }
      const cur = byCourse.get(courseId);
      byCourse.set(courseId, {
        count: (cur?.count ?? 0) + 1,
        last: cur && cur.last > date ? cur.last : date,
      });
    };
    for (const s of shifts) add(s.driver_id, s.course_id, s.shift_date);
    for (const r of recentAssignments) add(r.driver_id, r.course_id, r.shift_date);
    return map;
  }, [shifts, recentAssignments]);

  /** 「＋コース」追加用: このドライバーがまだ入っていない＆定員に空きがあるコース。
   *  並びは「よく入るコース（頻度→直近）」が先、未実績は sort_order 順で後ろ。 */
  const getAddableCoursesForDriverOnDate = (date: string, driverId: string): Course[] => {
    const driver = drivers.find((d) => d.id === driverId);
    if (!driver) return [];
    const allowed = new Set(getDriverCourseIds(driver));
    const usage = courseUsageByDriver.get(driverId);
    return courses
      .filter((c) => allowed.has(c.id) && canAddDriverToCourse(date, driverId, c.id, localShifts))
      .sort((a, b) => {
        const ua = usage?.get(a.id);
        const ub = usage?.get(b.id);
        if (!!ua !== !!ub) return ua ? -1 : 1;
        if (ua && ub) {
          if (ub.count !== ua.count) return ub.count - ua.count;
          if (ua.last !== ub.last) return ua.last < ub.last ? 1 : -1;
        }
        return (a.sort_order ?? 0) - (b.sort_order ?? 0);
      });
  };

  /** ローカル編集により、このセルが未保存になるか（コースまたは車両） */
  const isDateDriverDirty = (date: string, driverId: string): boolean => {
    for (const c of courses) {
      const maxSlots = slotCountFor(c, date);
      for (let s = 1; s <= maxSlots; s++) {
        const k = getCellKey(date, c.id, s);
        if (!localShifts.has(k)) continue;
        const localVal = localShifts.get(k) ?? null;
        const serverVal =
          shifts.find((sh) => sh.shift_date === date && sh.course_id === c.id && sh.slot === s)?.driver_id ??
          null;
        if (localVal === serverVal) continue;
        if (localVal === driverId || serverVal === driverId) return true;
      }
    }

    const dk = driverDayVehicleKey(date, driverId);
    if (!localVehicleByDriverDay.has(dk)) return false;

    const newV = localVehicleByDriverDay.get(dk) ?? null;
    const placement = findDriverPlacementOnDate(localShifts, date, driverId);
    let oldV: string | null = null;
    if (placement) {
      oldV =
        shifts.find(
          (s) =>
            s.shift_date === date &&
            s.course_id === placement.courseId &&
            (s.cycle_no ?? 0) === placement.cycleNo &&
            s.slot === placement.slot,
        )?.vehicle_id ?? null;
    }
    return newV !== oldV;
  };

  const selectMobileDate = (value: Date | undefined) => {
    if (!value) return;
    const day = `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
    if (workspaceView === "shift") {
      const index = rangeDays.indexOf(day);
      if (index < 0) changeRange(day);
      else setRangePage(Math.floor(index / SHIFT_PAGE_DAYS));
      setMobileDate(day);
      return;
    }
    setYearMonth({ year: value.getFullYear(), month: value.getMonth() + 1 });
    setPeriod(value.getDate() <= 15 ? "first" : "second");
    setMobileDate(`${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`);
  };
  const stepMobileDay = (direction: 1 | -1) => {
    if (activeMobileDate) selectMobileDate(new Date(adjacentDate(activeMobileDate, direction) + "T12:00:00"));
  };

  // 半月表の区分は期間初日、日別一覧は表示日で判定する。元の名簿・配車候補は保持。
  const gridLeaseGroups = shiftLeaseGroups(driversWithCourses, leaseIndex, displayDates[0] ?? "", leaseFilter, groupByLease);
  const gridDriverRows = gridLeaseGroups.flatMap(group => group.drivers.map((driver, index) => ({ driver, mode: group.mode, groupStart: index === 0, groupSize: group.drivers.length })));
  const gridDriverIds = new Set(gridDriverRows.map(row => row.driver.id));

  const gridWorkingCount = (date: string) => gridDriverRows.filter(({ driver }) => worksOn(date, driver.id)).length;

  const placementMeetingTimes = (date: string, placements: { courseId: string; cycleNo: number; slot: number }[]) =>
    placements.map(p => {
      const course = courses.find(c => c.id === p.courseId);
      const shift = shifts.find(s => s.shift_date === date && s.course_id === p.courseId && (s.cycle_no ?? 0) === p.cycleNo && s.slot === p.slot);
      const cycle = course?.course_cycles?.find(c => c.cycle_no === p.cycleNo);
      return toTimeInputValue(shift?.meeting_time ?? cycle?.meeting_time ?? course?.meeting_time);
    }).filter(Boolean);

  /** 日別ビュー用: 契約の絞り込み後の状態（割当・希望休・車両）を保存済みの行順で返す */
  const getDayRows = (date: string, filter: ShiftLeaseFilter = leaseFilter) =>
    shiftLeaseGroups(driversWithCourses, leaseIndex, date, filter, false)[0].drivers
      .map((driver) => {
        const placements = findDriverPlacementsOnDate(localShifts, date, driver.id);
        const assignedCourses = placements
          .map((placement) => ({ placement, course: courses.find((course) => course.id === placement.courseId) }))
          .filter((item): item is { placement: typeof placements[number]; course: Course } => Boolean(item.course))
          .sort((a, b) => (a.course.sort_order ?? 0) - (b.course.sort_order ?? 0) || a.placement.cycleNo - b.placement.cycleNo);
        const vehicleId = getCurrentVehicleForDriverOnDate(date, driver.id);
        // フリート未取得の車両は shifts のネスト（vehicles）へフォールバックし、必ず何かを出す
        const plate: VehiclePlateData | null = (() => {
          if (!vehicleId) return null;
          const fromFleet = fleetById.get(vehicleId);
          if (fromFleet) return fromFleet;
          const p0 = placements[0];
          const row = p0
            ? shifts.find(
                (s) => s.shift_date === date && s.course_id === p0.courseId && (s.cycle_no ?? 0) === p0.cycleNo && s.slot === p0.slot,
              )
            : null;
          const embedded =
            row?.vehicle_id === vehicleId ? normalizeShiftVehiclesEmbed(row).vehicles : null;
          return embedded ?? { id: vehicleId };
        })();
        return {
          id: driver.id,
          driver,
          placements,
          assignedCourses,
          plate,
          isExternal: getCurrentExternalForDriverOnDate(date, driver.id),
          off: isDriverOffDay(driver.id, date),
        };
      });
    // 並べ替えはしない（driversWithCourses = API のシフト専用順をそのまま使う）

  function coursesWithVehicles(date: string, driverId: string, placements: Placement[]) {
    const entries = placements
      .map((p) => ({ placement: p, course: courses.find((c) => c.id === p.courseId) }))
      .filter((e): e is { placement: typeof placements[number]; course: Course } => Boolean(e.course))
      .sort(
        (a, b) =>
          (a.course.sort_order ?? 0) - (b.course.sort_order ?? 0) ||
          a.placement.cycleNo - b.placement.cycleNo,
      );
    const key = driverDayVehicleKey(date, driverId);
    const vehicleFor = (p: typeof placements[number]): ShiftExportVehicle => {
      const row = displayShiftAt(date, p);
      const vehicleId = localVehicleByDriverDay.has(key) ? localVehicleByDriverDay.get(key) : row?.vehicle_id;
      if (vehicleId) {
        const embedded = row?.vehicle_id === vehicleId ? normalizeShiftVehiclesEmbed(row).vehicles : null;
        return { kind: "fleet", plate: fleetById.get(vehicleId) ?? embedded ?? { id: vehicleId } };
      }
      if (localExternalByDriverDay.get(key) ?? row?.uses_external_vehicle) {
        return { kind: "external", company: row?.external_vehicle_company, number: row?.external_vehicle_number };
      }
      return { kind: "none" };
    };
    return groupShiftExportCourses(entries.map(({ placement: p, course: c }) => ({
      vehicle: vehicleFor(p),
      courseId: c.id,
      cycleNo: p.cycleNo,
      label: courseShiftLabel(c),
      color: c.color,
      slotLabel: slotLabelById(c.slot_id) ?? undefined,
      activeCycleNos: activeCourseCycleNos(c),
      cycleBadge: courseCycleBadge(c, p.cycleNo),
    })));
  }

  function mixedVehicles(date: string, driverId: string, placements: Placement[]) {
    if (placements.length < 2) return null;
    const groups = coursesWithVehicles(date, driverId, placements);
    return new Set(groups.map(group => exportVehicleKey(group.vehicle))).size > 1 ? groups : null;
  }

  function externalPlateFor(date: string, driverId: string) {
    const row = representativeShift(date, driverId);
    return <ExternalVehiclePlate company={row?.external_vehicle_company} number={row?.external_vehicle_number} compactMark />;
  }

  function renderVehicleList(date: string, groups: ShiftExportCourse[], mobile = false) {
    return <span className="grid w-full min-w-0 gap-1 text-left text-[11px] leading-tight">
      {groups.map(({ label, vehicle }, i) => <span className={mobile ? "flex min-w-0 items-center justify-between gap-2" : "grid min-w-0 gap-1"} key={i}>
        <strong className="min-w-0 break-words">{label}</strong>
        <span className={mobile ? "block w-[5.5rem] shrink-0" : "block w-full min-w-0"}>
        {vehicle.kind === "fleet" ? (
          <span className="block w-full" role="img" aria-label={formatPlateOneLine(vehicle.plate)}
            data-mobile-export-plate={mobile ? "true" : undefined}
            data-mobile-export-plate-id={vehicle.plate.id}
            data-mobile-export-plate-color={vehicle.plate.plate_color ?? "black"}
            data-mobile-export-plate-region={vehicle.plate.number_prefix}
            data-mobile-export-plate-class={vehicle.plate.number_class}
            data-mobile-export-plate-kana={vehicle.plate.number_hiragana}
            data-mobile-export-plate-number={vehicle.plate.number_numeric}>
            <DuplicateVehicleFrame active={isDuplicateVehicle(date, vehicle.plate.id)} title={DUPLICATE_VEHICLE_TITLE}>
              <VehiclePlate vehicle={vehicle.plate} compact className="!max-w-none w-full min-w-0 pointer-events-none" />
            </DuplicateVehicleFrame>
          </span>
        ) : vehicle.kind === "none" ? "車両なし" :
          <ExternalVehiclePlate company={vehicle.company} number={vehicle.number} compactMark />}
        </span>
      </span>)}
    </span>;
  }

  /** 日別ビューの1日分リスト（スワイプのプレビューで前後日も同じ関数で描く） */
  const renderDayList = (date: string, forExport = false) => {
    const allRows = getDayRows(date);
    const rows =
      mobileFilter === "working"
        ? allRows.filter((r) => worksOn(date, r.driver.id))
        : mobileFilter === "unassigned"
          ? allRows.filter((r) => !worksOn(date, r.driver.id))
          : allRows;
    const dayJobs = spotJobsByDate.get(date) ?? [];
    const dayGroups = shiftLeaseGroups(rows, leaseIndex, date, "all", groupByLease);
    return (
      <div className="space-y-3">
      {/* 単発案件（その日の全件。ゲスト・名前だけの参加者もここで見える） */}
      {(dayJobs.length > 0 || (canWrite && !forExport)) && (
        <div data-export-section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between pl-3">
            <span className="py-2 text-xs font-semibold text-slate-600">単発案件</span>
            {canWrite && !forExport && (
              <button type="button" data-export-omit aria-label="単発案件を追加" onClick={() => setSpotModal({ date })}
                className="inline-flex h-11 w-11 items-center justify-center text-slate-500 active:bg-slate-100">
                <FontAwesomeIcon icon={faPlus} className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          {dayJobs.length > 0 && <div className="divide-y divide-slate-100 border-t border-slate-100">
            {dayJobs.map((job) => (
              <button type="button" data-export-row data-export-group="spot-jobs" key={job.id} disabled={!canWrite} onClick={() => setSpotModal({ job, date })}
                className="flex w-full flex-col gap-1.5 px-3 py-2.5 text-left active:bg-slate-100">
                <span className="flex w-full items-center gap-3">
                  <span className="min-w-0 truncate rounded bg-sky-100 px-2 py-0.5 text-[12px] font-semibold text-sky-800">{job.title}</span>
                  {job.meetingTime && <span className="ml-auto shrink-0 text-[11px] text-slate-500">集合 {job.meetingTime}</span>}
                </span>
                {job.members.map((m) => {
                  const vehicle = m.vehicleId ? fleetById.get(m.vehicleId) : undefined;
                  return <span key={m.id} className="flex w-full items-center justify-between gap-3 text-sm font-semibold text-slate-900">
                    <span className="min-w-0 truncate">{spotMemberName(m)}</span>
                    {vehicle && display.vehicle && <span className="block w-[5.5rem] shrink-0"
                      data-mobile-export-plate="true" data-mobile-export-plate-id={vehicle.id} data-mobile-export-plate-color={vehicle.plate_color ?? "black"}
                      data-mobile-export-plate-region={vehicle.number_prefix} data-mobile-export-plate-class={vehicle.number_class}
                      data-mobile-export-plate-kana={vehicle.number_hiragana} data-mobile-export-plate-number={vehicle.number_numeric}>
                      <DuplicateVehicleFrame active={isDuplicateVehicle(date, vehicle.id)} title={DUPLICATE_VEHICLE_TITLE}>
                        <VehiclePlate vehicle={vehicle} compact className="!max-w-none w-full min-w-0 pointer-events-none" />
                      </DuplicateVehicleFrame>
                    </span>}
                  </span>;
                })}
              </button>
            ))}
          </div>}
        </div>
      )}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
        {rows.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-slate-400">該当するドライバーはいません。</p>
        ) : (
          dayGroups.map(group => <section key={group.mode ?? "all"} data-export-section className="divide-y divide-slate-100">
          {group.mode && <h2 className="bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-600">{SHIFT_LEASE_NAMES[group.mode]}<span data-export-omit className="ml-2 font-normal">{group.drivers.length}人</span></h2>}
          {group.drivers.map(({ driver, placements, assignedCourses, plate, isExternal, off }) => {
            const hasAny = placements.length > 0;
            const correctionState = correctionStateFor(date, driver.id);
            const mixed = display.vehicle && mixedVehicles(date, driver.id, placements);
            const spotNames = spotJobsByDriverDate.get(`${date}:${driver.id}`)?.map(job => job.title);
            const offOnly = off && !hasAny; // 割当があるのに希望休表示で隠さない（競合を見せる）
            const canOpen = offOnly ? canWrite : canWrite || (canDispatch && hasAny);
            return (
              <button
                key={driver.id}
                data-export-row
                data-export-group={group.mode ? `lease:${group.mode}` : `course:${assignedCourses[0]?.course.id ?? "unassigned"}`}
                type="button"
                disabled={!canOpen}
                onClick={() =>
                  offOnly ? openOffModal(driver.id, date) : setEditingCell({ date, driverId: driver.id })
                }
                className={cn(
                  "flex min-h-11 w-full items-center gap-3 px-3 text-left",
                  display.vehicle ? "py-2.5" : "py-1",
                  offOnly && "bg-amber-50/60",
                  off && hasAny && "bg-red-50/60",
                  correctionState === "approved-locked" && "bg-slate-100/80",
                  canOpen ? "active:bg-slate-100" : "cursor-default",
                )}
              >
                {showContract && !group.mode ? <span className="w-20 shrink-0 text-sm font-semibold text-slate-900">
                  <span className="block truncate">{getDisplayName(driver)}</span>
                  <ShiftLeaseBadge mode={shiftLeaseMode(leaseIndex, driver.id, date)} />
                </span> : <span className="w-16 shrink-0 truncate text-sm font-semibold text-slate-900">{getDisplayName(driver)}</span>}
                {/* 名前・コース・車両を1行に収め、行の高さを揃える */}
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                  {!hasAny && spotNames?.length ? spotNames.map((name, i) => (
                    <span key={i} className="min-w-0 truncate rounded bg-sky-100 px-2 py-0.5 text-[12px] font-semibold text-sky-800">{name}</span>
                  )) : off && !hasAny ? (
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-[12px] font-semibold text-amber-800">
                      希望休
                    </span>
                  ) : hasAny ? (
                    <>
                      {off && (
                        <span className="rounded bg-red-100 px-2 py-0.5 text-[12px] font-semibold text-red-700">
                          希望休と重複
                        </span>
                      )}
                      {mixed && renderVehicleList(date, mixed, true)}
                      {display.shift && !mixed && Array.from(
                        assignedCourses.reduce((groups, item) => {
                          const current = groups.get(item.course.id);
                          if (current) current.placements.push(item.placement);
                          else groups.set(item.course.id, { course: item.course, placements: [item.placement] });
                          return groups;
                        }, new Map<string, { course: Course; placements: typeof placements }>()),
                      ).map(([, { course, placements: coursePlacements }]) => {
                        const selectedCycleNos = [...new Set(coursePlacements.map((placement) => placement.cycleNo))];
                        const showCycleBadges = shouldShowCycleBadgesForSelection(
                          selectedCycleNos,
                          activeCourseCycleNos(course),
                        );
                        return (
                          <span
                            key={course.id}
                            data-mobile-export-course-color={course.color}
                            className="inline-flex max-w-full min-w-0 items-center rounded-[6px] px-2 py-0.5 text-[12px] font-semibold text-slate-900"
                            style={courseCellSurface(course.color)}
                          >
                            <span className="min-w-0 truncate">{courseShiftLabel(course)}</span>
                            {showCycleBadges && selectedCycleNos.map((cycleNo) => cycleNo ? (
                              <span key={cycleNo} className="ml-1 shrink-0 rounded bg-white/75 px-1 py-0.5 text-[9px] font-bold leading-none text-slate-700 shadow-sm">
                                {courseCycleBadge(course, cycleNo)}
                              </span>
                            ) : null)}
                          </span>
                        );
                      })}
                      {display.meetingTime && placementMeetingTimes(date, placements).length > 0 && <span className="w-full text-[11px] text-slate-500">集合 {placementMeetingTimes(date, placements).join(" / ")}</span>}
                      {!display.shift && !display.vehicle && (!display.meetingTime || placementMeetingTimes(date, placements).length === 0) && <span className="text-[12px] text-slate-500">稼働</span>}
                    </>
                  ) : (
                    <span className="text-[12px] text-slate-400">
                      {forExport ? "休" : "未割当"}{canWrite && <span data-export-omit>（タップで割当）</span>}
                    </span>
                  )}
                </span>
                {hasAny && display.vehicle && !mixed && (
                  <span
                    className="flex w-[5.5rem] shrink-0 flex-col items-end justify-center gap-0.5"
                    data-mobile-export-plate={plate ? "true" : undefined}
                    data-mobile-export-plate-id={plate?.id}
                    // 長押しで車両の詳細を出す対象。プレート自体は pointer-events-none
                    // （親がクリックを持つ）なので、既にある囲いに付ける。
                    // ここに新しい要素を足すと幅が決まらずプレートが潰れる（2026-09-10 実機）
                    data-vehicle-plate-id={plate?.id}
                    data-mobile-export-plate-color={plate?.plate_color ?? "black"}
                    data-mobile-export-plate-region={plate?.number_prefix ?? "京都"}
                    data-mobile-export-plate-class={plate?.number_class ?? "400"}
                    data-mobile-export-plate-kana={plate?.number_hiragana ?? "わ"}
                    data-mobile-export-plate-number={plate?.number_numeric ?? ""}
                  >
                    {plate ? (
                      // w-full が無いと flex アイテムとして幅が決まらず（内部が w-full のため）
                      // プレートが潰れて見えなくなる
                      <DuplicateVehicleFrame active={isDuplicateVehicle(date, plate.id)} title={DUPLICATE_VEHICLE_TITLE}>
                        <VehiclePlate
                          vehicle={plate}
                          compact
                          className="w-full !max-w-none min-w-0 pointer-events-none"
                        />
                      </DuplicateVehicleFrame>
                    ) : isExternal ? (
                      externalPlateFor(date, driver.id)
                    ) : (
                      <span className="text-[11px] text-slate-400">車両なし</span>
                    )}
                    {/* この予定なら、この日に交換の距離へ届く見込み。
                        事実（残りが少ない＝塗りつぶしの丸）と混ざらないよう、破線の輪郭にする */}
                    {plate && oilForecastByVehicle.get(plate.id)?.date === date && (
                      <span
                        title={`この予定どおりなら、この日にオイル交換の距離です（見込み・あと${oilForecastByVehicle.get(plate.id)!.workDays}稼働日 / 約${oilForecastByVehicle.get(plate.id)!.km}km）`}
                        className="inline-flex items-center gap-0.5 rounded border border-dashed border-amber-500 px-1 text-[9px] font-semibold leading-tight text-amber-700"
                      >
                        <FontAwesomeIcon icon={faOilCan} className="h-2 w-2" aria-hidden />
                        オイル見込み
                      </span>
                    )}
                  </span>
                )}
              </button>
            );
          })}</section>)
        )}
      </div>
      </div>
    );
  };

  // 出力用の素データ。描画（ShiftExportBoard）と画像化（captureShiftImage）で同じものを使う。
  // 旧 shiftPdf.ts はここでプレートを文字列へ潰していたが、実物を描くため車両のまま持つ。
  const buildShiftExportData = (): ShiftExportData => {
    const rows = gridDriverRows.map(({ driver }) => {
      const cells = displayDates.map((date): ShiftExportCell => {
        const placements = findDriverPlacementsOnDate(localShifts, date, driver.id);
        const grouped = coursesWithVehicles(date, driver.id, placements);
        if (grouped.length === 0) {
          const jobs = spotJobsByDriverDate.get(`${date}:${driver.id}`);
          if (jobs?.length) return { kind: "spot", names: jobs.map(job => job.title), requestedOff: isDriverOffDay(driver.id, date) };
          return { kind: isDriverOffDay(driver.id, date) ? "off" : "rest" };
        }
        return { kind: "courses", courses: grouped, requestedOff: isDriverOffDay(driver.id, date) };
      });
      return {
        driverId: driver.id,
        name: getDisplayName(driver),
        // 契約区分は期間の初日で判定する（期間内に変わる人は初日側に寄せる）
        leaseMode: shiftLeaseMode(leaseIndex, driver.id, displayDates[0] ?? ""),
        cells,
      };
    });
    return {
      title: `シフト表（${periodTitle(displayDates)}）`,
      subtitle: "",
      days: displayDates.map((d) => {
        const chrome = exportDayChrome(d);
        const availability = fleetAvailabilityByDate.get(d)!;
        return { iso: d, label: formatDate(d), headBg: chrome.headBg, headColor: chrome.headColor, cellBg: chrome.cellBg,
          workingCount: gridWorkingCount(d), surplus: availability.balance.surplus,
          freePlates: availability.freeVehicles.map(formatPlateOneLine).sort((a, b) => a.localeCompare(b, "ja")),
        };
      }),
      rows,
      unassigned: displayDates.map(date => gridDriverRows.filter(({ driver }) => !worksOn(date, driver.id)).map(({ driver }) => getDisplayName(driver)).join("、")),
    };
  };


  const exportRows = getDayRows(activeMobileDate).filter(row => mobileFilter === "all" || worksOn(activeMobileDate, row.driver.id) === (mobileFilter === "working"));
  const driverOrderItems: ShiftDriverOrderItem[] = getDayRows(activeMobileDate, "all").map(row => ({
    id: row.driver.id,
    name: getDisplayName(row.driver),
    leaseMode: shiftLeaseMode(leaseIndex, row.driver.id, activeMobileDate),
    courseName: row.assignedCourses[0]?.course.summary_title ?? row.assignedCourses[0]?.course.name ?? null,
    courseColor: row.assignedCourses[0]?.course.color ?? null,
    courseOrder: row.assignedCourses[0]?.course.sort_order ?? null,
  }));
  const saveDriverOrder = async (order: string[]) => {
    await apiFetch("/api/admin/shifts/driver-order", { method: "PATCH", body: JSON.stringify({ order }) });
    const rank = new Map(order.map((id, index) => [id, index]));
    setDrivers(current => [...current].sort((a, b) => {
      const aRank = rank.get(a.id); const bRank = rank.get(b.id);
      if (aRank !== undefined && bRank !== undefined) return aRank - bRank;
      if (aRank !== undefined) return -1;
      if (bRank !== undefined) return 1;
      return 0;
    }));
    void mutateShifts();
  };
  const generateDayImage = useCallback(async () => {
    if (!imageExportListRef.current || loading) throw new Error("シフトの読み込み完了後に再度お試しください。");
    return captureDispatchImage(imageExportListRef.current, {
      title: formatDateSlashWeekdayJP(activeMobileDate),
      subtitle: `${mobileFilter === "all" ? "全員" : mobileFilter === "working" ? "稼働" : "未割当"} ${exportRows.length}人 · ${leaseIndex ? leaseFilter === "all" ? "すべての契約" : SHIFT_LEASE_NAMES[leaseFilter] : "契約区分未取得"}`,
    });
  }, [activeMobileDate, mobileFilter, exportRows.length, loading, display, shifts, localShifts, localVehicleByDriverDay, localExternalByDriverDay, spotJobsByDate, leaseIndex, leaseFilter, groupByLease]);
  const handleMobileDayExport = () => { setImageExportOpen(true); };

  const periodControl = workspaceView === "shift" ? <ShiftDateControl mode={rangeMode} days={rangeDays}
    onMode={mode => changeRange(rangeAnchor ?? (displayDates.includes(todayJST()) ? todayJST() : displayDates[0]), mode, mode === "custom" ? rangeDays.at(-1) : undefined)}
    onDate={day => changeRange(day)} onRange={(start, end) => changeRange(start, "custom", end)}
    onStep={direction => stepPeriod(direction)} /> : (
          <div role="group" aria-label="表示する年月と期間" data-shared-refresh className="flex items-center gap-1 [&_button]:!pointer-events-auto">
            {/* PC: 半月単位のステッパー（月またぎも1クリック。8月前半→7月後半 等） */}
            <button
              type="button"
              onClick={() => stepPeriod(-1)}
              title={`${prevHalfLabel}を表示`} aria-label={`${prevHalfLabel}を表示`}
              className="inline-flex h-11 w-9 shrink-0 items-center justify-center rounded-lg text-xs text-slate-600 max-[359px]:w-6 hover:bg-slate-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-amber-500"
            >
              <FontAwesomeIcon icon={faChevronLeft} className="h-3 w-3" />
            </button>
            <div className={cn("shrink-0 [&_button]:px-3 [&_button]:text-xs [&_button]:font-semibold",workspaceView === "memo" ? "[&_button]:h-11 [&_button]:w-[132px]" : "[&_button]:h-11 [&_button]:w-[144px]")}>
              <MonthYearPicker value={yearMonth} onChange={handleYearMonthChange} className="gap-1.5 border-transparent bg-transparent shadow-none hover:bg-slate-100 focus-visible:ring-amber-500 [&_svg]:mr-0" placeholder="年月を選択" />
            </div>
            <ShiftPeriodControl compact={workspaceView === "memo"} year={yearMonth.year} month={yearMonth.month} value={period} onChange={switchPeriod}/>
            <button
              type="button"
              onClick={() => stepPeriod(1)}
              title={`${nextHalfLabel}を表示`} aria-label={`${nextHalfLabel}を表示`}
              className="inline-flex h-11 w-9 shrink-0 items-center justify-center rounded-lg text-xs text-slate-600 max-[359px]:w-6 hover:bg-slate-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-amber-500"
            >
              <FontAwesomeIcon icon={faChevronRight} className="h-3 w-3" />
            </button>
          </div>
  );

  const memoModeControl = (
    <div role="group" aria-label="シフトメモの保存先" className="inline-flex shrink-0 overflow-hidden rounded-lg border border-slate-300 bg-white">
            {([["personal", "個人"], ["shared", "共有"]] as const).map(([mode, label]) => (
              <button key={mode} type="button" data-shared-refresh style={{pointerEvents:"auto"}} aria-pressed={memoMode === mode} onClick={() => {
                if (memoMode === "shared" && mode !== "shared" && !canLeaveSharedMemo()) return;
                setSharedMemoPending(false);
                setMemoMode(mode);
              }}
                className={cn("min-h-11 px-2.5 text-xs font-semibold", memoMode === mode ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-50")}>{label}</button>
            ))}
          </div>
  );

  return (
    <AdminLayout>
      {driverOrderOpen && <ShiftDriverOrderDialog
        items={driverOrderItems}
        dateLabel={formatDateSlashWeekdayJP(activeMobileDate)}
        onSave={saveDriverOrder}
        onClose={() => setDriverOrderOpen(false)}
      />}
      {imageExportOpen && <>
        <div aria-hidden="true" inert className="pointer-events-none fixed -left-[10000px] top-0 w-[384px]" ref={imageExportListRef}>{renderDayList(activeMobileDate, true)}</div>
        <ImageExportDialog title="日別配車を画像にする" filename={`dispatch_${activeMobileDate}_${mobileFilter}`} pageCount={1} generate={generateDayImage} onClose={() => setImageExportOpen(false)}>
          <DatePicker ariaLabel="画像にする日付" value={new Date(activeMobileDate + "T12:00:00")} onChange={selectMobileDate} displayFormat="yyyy/M/d（E）" />
          <div role="group" aria-label="画像の対象" className="mt-3 flex overflow-hidden rounded-lg border border-slate-300">
            {([["all", "全員"], ["working", "稼働"], ["unassigned", "未割当"]] as const).map(([key, label]) => <button type="button" key={key} aria-pressed={mobileFilter === key} onClick={() => setMobileFilter(key)} className={cn("flex-1 py-2 text-xs", mobileFilter === key ? "bg-slate-800 text-white" : "bg-white text-slate-600")}>{label}</button>)}
          </div>
        </ImageExportDialog>
      </>}
      {shiftExportOpen && !loading && !shiftsError && (
        <ShiftExportDialog
          data={buildShiftExportData()}
          fileBase={`shifts_${displayDates[0]}_${displayDates.at(-1)}`}
          formatDate={formatDate}
          onClose={() => setShiftExportOpen(false)}
        />
      )}
      {shiftExportOpen && (loading || shiftsError) && <div role="status" className="mb-3 flex items-center gap-3 text-sm text-slate-600">
        <span>{shiftsError ? "シフト表を読み込めませんでした" : "シフト表を読み込み中"}</span>
        <button type="button" className="min-h-11 underline underline-offset-2" onClick={() => setShiftExportOpen(false)}>キャンセル</button>
      </div>}
      <div className="max-w-full">
        {/* ツールバーは PC のみ固定。スマホで固定するのは日付ナビ＋タブだけにして、
            固定領域が画面を占有して一覧が隠れるのを防ぐ */}
        {workspaceView === "shift" && <div
          className="md:sticky z-30 -mx-3 flex flex-wrap items-center gap-x-3 gap-y-1 bg-slate-50 px-3 pb-1 pt-2 -mt-1 md:-mx-6 md:px-6"
          style={{ top: "var(--admin-header-h, 0px)" }}
        >
        {/* 年月と前後半は同じ操作群に置き、表示項目・軸は共通の開閉パネルへ。 */}
        <h1 className="shrink-0 text-lg font-bold text-slate-900">シフト表</h1>
        <ShiftDisplayPanel toolbar={trigger => <div className="flex min-w-0 flex-1 basis-auto flex-wrap items-center gap-2">
          <div className="hidden min-w-0 max-w-full md:block">{periodControl}</div>
          {/* 操作ボタン群（エクスポート／更新／設定）は右寄せにし、狭い幅では折り返す。
              シフト表の AI 取り込みはボタンではなく、画面へのファイルドロップが入口。 */}
          {workspaceView === "shift" && <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
            <ShiftExportMenu disabled={loading} dispatchOnly={isMobile === true} onSchedule={() => setShiftExportOpen(true)} onDispatch={handleMobileDayExport} />
            <button
              type="button"
              onClick={async () => {
                setRefreshing(true);
                try {
                  await load();
                } finally {
                  setRefreshing(false);
                }
              }}
              disabled={loading || refreshing}
              title="最新の状態に更新（他の管理者の変更を反映）"
              className="h-9 w-9 flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              <FontAwesomeIcon icon={faRotateRight} className={cn("w-4 h-4", refreshing && "animate-spin")} />
            </button>
            <button
              type="button"
              onClick={() => setSettingsModalOpen(true)}
              title="シフト提出の設定（締切・便・必要人数・未解決の期限）"
              aria-label="シフト提出の設定（締切・便・必要人数・未解決の期限）"
              className="h-9 w-9 flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
            >
              <FontAwesomeIcon icon={faGear} className="w-4 h-4" />
            </button>
            {trigger}
          </div>}
        </div>}>
          {workspaceView === "shift" && <ShiftDisplayOptions soft value={display} onChange={changeDisplay} axis={viewAxis} onAxisChange={setViewAxis}>
            <ShiftLeaseFilters value={leaseFilter} onChange={setLeaseFilter} grouped={groupByLease} onGroupedChange={setGroupByLease}
              ready={leaseIndex !== null} loading={loading} retrying={refreshing} axis={viewAxis} startDate={displayDates[0] ?? ""} dailyDate={activeMobileDate}
              onRetry={async () => { setRefreshing(true); try { await load(); } finally { setRefreshing(false); } }} />
            {viewAxis === "driver" && canWrite && <div className="w-full border-t border-slate-100 pt-2">
              <button type="button" onClick={() => setDriverOrderOpen(true)} className="h-11 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 md:h-9">
                行の並び順
              </button>
            </div>}
          </ShiftDisplayOptions>}
        </ShiftDisplayPanel>

        {workspaceView === "shift" && (canWrite || canLoan) && (
          <div role="status" className="mb-2 flex w-full min-w-0 items-center gap-2 text-[11px] md:text-xs text-slate-500">
            <span
              className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                autoSaving > 0 ? "bg-amber-400 animate-pulse" : "bg-emerald-500"
              }`}
            />
            {autoSaving > 0 ? "自動保存中…" : "保存済み"}
          </div>
        )}

        </div>}

        {workspaceView === "shift" && <div className="hidden md:block"><ShiftRangePages page={rangePage} count={rangeDays.length} label={periodTitle(displayDates)} onChange={setRangePage} /></div>}
        {workspaceView === "shift" && <ShiftReadinessPanel />}
        {shiftsError && <p role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">シフトを読み込めませんでした。<button type="button" onClick={() => void load()} className="ml-2 min-h-11 underline underline-offset-2">再読込</button></p>}
        {workspaceView === "memo" ? (
          <>
          <PersonalShiftMemoBoard
            key={`${memoMode}:${displayDates[0] ?? ""}:${displayDates.at(-1) ?? ""}`}
            mode={memoMode}
            toolbarLeading={<><h1 className="shrink-0 text-base font-bold text-slate-900 md:text-lg">シフトメモ</h1>{periodControl}{memoModeControl}</>}
            canEdit={memoMode === "personal" || canEditSharedMemo}
            onPendingChange={setSharedMemoPending}
            dates={displayDates}
            courses={courses}
            drivers={drivers}
            today={today}
            shiftRequests={requests}
            canReflect={canWrite && !loading && !!shiftsData && !shiftsError}
            onReflected={load}
          />
          </>
        ) : (
        <>

        {/* スマホ: 日付ナビと絞り込みタブだけを固定する
            （下までスクロールしても「何日を見ているか」が常に分かる） */}
        {isMobile && !loading && activeMobileDate && (() => {
          const date = activeMobileDate;
          const rows = getDayRows(date);
          const workingCount = rows.filter((r) => worksOn(date, r.driver.id)).length;
          const unassignedCount = rows.length - workingCount;
          const count = workingCountByDate.get(date) ?? 0;
          const isToday = date === today;
          return (
            <div
              className="md:hidden sticky z-30 -mx-3 px-3 bg-slate-50 pt-1 pb-2 space-y-2 border-b border-slate-200/80"
              style={{ top: "var(--admin-header-h, 0px)" }}
            >
              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-2 py-1.5">
                <button
                  type="button"
                  onClick={() => stepMobileDay(-1)}
                  className="h-11 w-11 shrink-0 rounded-xl border border-slate-200 bg-white text-slate-600 active:bg-slate-100"
                  aria-label="前の日"
                >
                  <FontAwesomeIcon icon={faChevronLeft} className="h-4 w-4" />
                </button>
                <div className="min-w-0 text-center">
                  <DatePicker ariaLabel="表示する日付" value={new Date(date + "T12:00:00")} onChange={selectMobileDate} displayFormat="yyyy/M/d（E）" className={cn("h-11 justify-center border-0 bg-transparent px-1 text-xs font-bold shadow-none", isToday && "text-amber-600")} />
                  <DayHeadcount count={workingCount} balance={fleetAvailabilityByDate.get(date)?.balance} size="md" onOpenVehicles={() => setVehiclesDate(date)} />
                  {leaseFilter !== "all" && leaseIndex && <p className="text-[11px] text-slate-500">全体 {count}人</p>}
                </div>
                <button
                  type="button"
                  onClick={() => stepMobileDay(1)}
                  className="h-11 w-11 shrink-0 rounded-xl border border-slate-200 bg-white text-slate-600 active:bg-slate-100"
                  aria-label="次の日"
                >
                  <FontAwesomeIcon icon={faChevronRight} className="h-4 w-4" />
                </button>
              </div>
              <div className="flex rounded-lg border border-slate-300 overflow-hidden bg-white">
                {(
                  [
                    ["all", "全員", rows.length],
                    ["working", "稼働", workingCount],
                    ["unassigned", "未割当", unassignedCount],
                  ] as const
                ).map(([key, label, n], i) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={mobileFilter === key}
                    onClick={() => setMobileFilter(key)}
                    className={cn(
                      "flex-1 px-2 py-1.5 text-[13px] font-medium transition-colors",
                      i > 0 && "border-l border-slate-300",
                      mobileFilter === key ? "bg-slate-800 text-white" : "text-slate-600",
                    )}
                  >
                    {label}
                    <span className="ml-1 text-[11px] tabular-nums opacity-70">{n}</span>
                  </button>
                ))}
              </div>
            </div>
          );
        })()}

        {loading ? (
          // スマホは日別リスト（氏名＋コース/車両チップ）、PC は月グリッドと表示形が違うため
          // スケルトンも実表示と同じ分岐で出す。
          <div className="space-y-3">
            {/* スマホ: 日別リスト */}
            <div className="md:hidden space-y-2">
              <Skeleton className="h-9 w-full rounded-lg" />
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
                {[...Array(8)].map((_, i) => (
                  <div key={i} className="flex items-center gap-3 px-3 py-2.5">
                    <Skeleton className="h-4 w-16 shrink-0" />
                    <div className="flex min-w-0 flex-1 gap-1">
                      <Skeleton className="h-5 w-24 rounded" />
                      <Skeleton className="h-5 w-16 rounded" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
            {/* PC: 月グリッド */}
            <div className="hidden md:block space-y-3">
              <Skeleton className="h-8 w-48" />
              <div className="bg-white rounded-lg border border-slate-200/95 shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-x-auto table-scroll">
                <table className="w-full text-sm min-w-[800px]">
                  <thead>
                    <tr className="border-b border-slate-200/95">
                      <th className="py-2 px-2 w-32">
                        <Skeleton className="h-4 w-16" />
                      </th>
                      {[...Array(8)].map((_, i) => (
                        <th key={i} className="py-2 px-1">
                          <Skeleton className="h-4 w-12 mx-auto" />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...Array(6)].map((_, i) => (
                      <tr key={i} className="border-b border-slate-200">
                        <td className="py-2 px-2">
                          <Skeleton className="h-4 w-24" />
                        </td>
                        {[...Array(8)].map((_, j) => (
                          <td key={j} className="py-2 px-1">
                            <Skeleton className="h-[3.25rem] w-full rounded-lg" />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {/* スマホ: 当日だけ描画。前後日は選択時に先読みキャッシュから表示する。 */}
            {isMobile && <div className="md:hidden overflow-hidden" style={{ touchAction: "pan-y" }}>
              <div
                ref={trackRef}
                // 幅は 100% のまま子を溢れさせる（translateX の % は自身の幅基準のため、
                // ここを 300% にすると 1画面ぶんのつもりが 3画面ぶんずれてしまう）
                className="flex"
                style={{ transform: "translateX(-100%)" }}
                onTransitionEnd={() => {
                  const dir = pendingDirRef.current;
                  if (!dir || !activeMobileDate) return;
                  pendingDirRef.current = 0;
                  stepMobileDay(dir); // 中央への戻しは useLayoutEffect が行う
                }}
                onTouchStart={(e) => {
                  if (pendingDirRef.current) return; // 収束アニメ中は受け付けない
                  const t = e.touches[0];
                  swipeRef.current = { x: t.clientX, y: t.clientY, axis: "?", dx: 0 };
                }}
                onTouchMove={(e) => {
                  const st = swipeRef.current;
                  if (!st || !activeMobileDate) return;
                  const t = e.touches[0];
                  const dx = t.clientX - st.x;
                  const dy = t.clientY - st.y;
                  if (st.axis === "?") {
                    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
                    st.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
                  }
                  if (st.axis !== "x") return;
                  // 期間の端でも止めない（境界を越えたら隣の期間へ続く）
                  st.dx = dx;
                  setTrackOffset(dx, false);
                }}
                onTouchEnd={() => {
                  const st = swipeRef.current;
                  swipeRef.current = null;
                  if (!st || st.axis !== "x" || !activeMobileDate) return;
                  const moved = st.dx;
                  const goNext = moved <= -56;
                  const goPrev = moved >= 56;
                  if (goNext || goPrev) {
                    pendingDirRef.current = goNext ? 1 : -1;
                    const el2 = trackRef.current;
                    if (el2) {
                      el2.style.transition = "transform 220ms cubic-bezier(0.22,1,0.36,1)";
                      el2.style.transform = goNext ? "translateX(-200%)" : "translateX(0%)";
                    }
                  } else {
                    setTrackOffset(null, true); // 元の日へ戻す
                  }
                }}
              >
                {(() => {
                  const date = activeMobileDate;
                  if (!date) return null;
                  const i = displayDates.indexOf(date);
                  const prevDate = i > 0 ? displayDates[i - 1] : null;
                  const nextDate = i < displayDates.length - 1 ? displayDates[i + 1] : null;
                  const panel = (d: string | null, key: string, dir?: 1 | -1) => (
                    <div key={key} className="w-full shrink-0 px-0.5">
                      {d ? (
                        renderDayList(d)
                      ) : (
                        <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-slate-200 text-xs text-slate-400">
                          {formatDateSlashWeekdayJP(adjacentDate(date, dir ?? 1))}へ…
                        </div>
                      )}
                    </div>
                  );
                  return (
                    <>
                      {panel(prevDate, "prev", -1)}
                      {panel(date, "cur")}
                      {panel(nextDate, "next", 1)}
                    </>
                  );
                })()}
              </div>
            </div>}

            {/* PC: スマホでは表のセル自体を作らない。 */}
            {!isMobile && <div className="hidden md:block space-y-6">
            {viewAxis === "course" ? (
              /* コース軸ビュー（A3）: 行=コース・セル=割当ドライバー。定員割れセルをアンバー強調 */
              <div
                ref={gridScrollRef}
                className="bg-white rounded-lg border border-slate-200/95 shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-auto max-h-[calc(100vh-260px)] table-scroll"
              >
                <table aria-label="コース別シフト表" onMouseLeave={() => cursors.reportCell(null)} className="w-full text-sm min-w-[720px] border-separate border-spacing-0">
                  <thead>
                    <tr className="bg-slate-50/95">
                      <th className="sticky left-0 top-0 z-30 py-2.5 px-2 text-left font-medium text-slate-600 min-w-[7rem] bg-slate-50/95 border-r border-b border-slate-200/95 align-bottom">
                        コース
                      </th>
                      {displayDates.map((date) => {
                        const tone = shiftDayTone(date, today);
                        const count = workingCountByDate.get(date) ?? 0;
                        const isToday = date.trim() === today;
                        return (
                          <th
                            key={date}
                            data-today={isToday || undefined}
                            className={cn(
                              `${SHIFT_COL_WIDTH_CLASS} sticky top-0 z-20 border-l border-b border-slate-200/90 px-1 py-2 text-center font-medium overflow-hidden align-top bg-slate-50/95 ${tone.header}`,
                              isToday && TODAY_RULE_TOP,
                            )}
                          >
                            <span className="line-clamp-2 leading-tight break-words" title={formatDate(date)}>
                              {formatDate(date)}
                            </span>
                            <DayHeadcount count={count} balance={fleetAvailabilityByDate.get(date)?.balance} onOpenVehicles={() => setVehiclesDate(date)} />
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {courses.map((course, courseIdx) => {
                      // ヘッダは「いつもの人数」（既定枠）。セル側は日ごとの増枠を反映する
                      const usualSlots = Math.max(1, course.max_drivers ?? 1);
                      const isLastCourse = courseIdx === courses.length - 1;
                      return (
                        <tr key={course.id}>
                          <td
                            className={cn(
                              // 車両プレートのオイル警告(z-20)より前、固定ヘッダー(z-30)より後ろに置く。
                              "sticky left-0 z-[25] bg-white py-2 px-2 align-middle border-r border-slate-200/95",
                              !isLastCourse && "border-b-2 border-slate-300",
                            )}
                          >
                            <span
                              title={courseAbbrevTooltip(course)}
                              className="inline-flex h-6 max-w-full items-center truncate rounded-[6px] px-2 text-[11px] font-semibold text-slate-900"
                              style={courseCellSurface(course.color)}
                            >
                              {courseShiftLabel(course)}
                            </span>
                            {display.shift && slotLabelById(course.slot_id) && (
                              <span className="mt-0.5 block text-[10px] text-slate-400">{slotLabelById(course.slot_id)}</span>
                            )}
                            {canManageCourses ? (
                              <button
                                type="button"
                                onClick={() => setUsualCountCourseId(course.id)}
                                aria-label={`${courseShiftLabel(course)}のいつもの人数（${usualSlots}人）を変更`}
                                className="mt-1 flex min-h-8 items-center whitespace-nowrap rounded-md border border-slate-200 px-2 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50"
                              >
                                いつも{usualSlots}人
                              </button>
                            ) : (
                              <span className="mt-0.5 block whitespace-nowrap text-[10px] text-slate-400">いつも{usualSlots}人</span>
                            )}
                          </td>
                          {displayDates.map((date) => {
                            const tone = shiftDayTone(date, today);
                            const isToday = date.trim() === today;
                            const maxSlots = slotCountFor(course, date);
                            const assigned: { driverId: string; slot: number }[] = [];
                            for (let s = 1; s <= maxSlots; s++) {
                              const did = getCurrentDriverId(date, course.id, s);
                              if (did) assigned.push({ driverId: did, slot: s });
                            }
                            const open = maxSlots - assigned.length;
                            return (
                              <td
                                key={`${course.id}-${date}`}
                                onMouseEnter={() => cursors.reportCell(`c:${course.id}:${date}`)}
                                className={cn(
                                  `relative ${SHIFT_COL_WIDTH_CLASS} border-l border-slate-200/90 px-1 py-1 align-top ${tone.body}`,
                                  !isLastCourse && "border-b-2 border-slate-300",
                                  isToday && TODAY_RULE_SIDES,
                                )}
                              >
                                <CellPeersBadge peers={cursors.cellPeers[`c:${course.id}:${date}`]} />
                                <button
                                  type="button"
                                  onClick={() => setCourseCellModal({ courseId: course.id, date })}
                                  title="クリックして割当を確認・変更"
                                  className="flex min-h-[3.25rem] w-full flex-col gap-1 rounded-lg px-1.5 py-1.5 text-left transition-colors cursor-pointer hover:bg-white/70"
                                >
                                  {assigned.map((a) => {
                                    const driver = drivers.find(d => d.id === a.driverId);
                                    const vehicleId = getCurrentVehicleForDriverOnDate(date, a.driverId);
                                    const embedded = shifts.find(s => s.shift_date === date && s.driver_id === a.driverId && s.vehicle_id === vehicleId);
                                    const plate = vehicleId ? fleetById.get(vehicleId) ?? (embedded ? normalizeShiftVehiclesEmbed(embedded).vehicles : null) ?? { id: vehicleId } : null;
                                    const times = placementMeetingTimes(date, [{ courseId: course.id, cycleNo: 0, slot: a.slot }]);
                                    return <span key={a.slot} className="flex w-full min-w-0 flex-col gap-1 rounded-md bg-slate-50 p-1">
                                      <span className="w-full truncate text-[11px] font-semibold text-slate-800">{driver ? getDisplayName(driver) : "（不明）"}</span>
                                      {showContract && <ShiftLeaseBadge mode={shiftLeaseMode(leaseIndex, a.driverId, date)} />}
                                      {display.meetingTime && times.length > 0 && <span className="text-[10px] text-slate-500">集合 {times.join(" / ")}</span>}
                                      {display.vehicle && (plate ? <DuplicateVehicleFrame active={isDuplicateVehicle(date, vehicleId)} title={DUPLICATE_VEHICLE_TITLE}><VehiclePlate vehicle={plate} compact className="!max-w-none w-full pointer-events-none" /></DuplicateVehicleFrame> : <span className="text-[10px] text-slate-500">{getCurrentExternalForDriverOnDate(date, a.driverId) ? externalPlateFor(date, a.driverId) : "車両なし"}</span>)}
                                    </span>;
                                  })}
                                  {open > 0 && (
                                    <span className="flex flex-1 items-center justify-center text-[10px] font-medium text-slate-300">
                                      {assigned.length === 0 ? "＋" : `空${open}`}
                                    </span>
                                  )}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
            <div
              ref={gridScrollRef}
              className="bg-white rounded-lg border border-slate-200/95 shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-auto max-h-[calc(100vh-260px)] table-scroll"
            >
              <table aria-label="ドライバー別シフト表" onMouseLeave={() => cursors.reportCell(null)} className="w-full text-sm min-w-[720px] border-separate border-spacing-0">
                <thead>
                  <tr className="bg-slate-50/95">
                    <th className="sticky left-0 top-0 z-30 py-2.5 px-2 text-left font-medium text-slate-600 min-w-[7rem] bg-slate-50/95 border-r border-b border-slate-200/95 align-bottom">
                      ドライバー
                    </th>
                    {displayDates.map((date) => {
                      const tone = shiftDayTone(date, today);
                      const count = gridWorkingCount(date);
                      const isToday = date.trim() === today;
                      return (
                        <th
                          key={date}
                          data-today={isToday || undefined}
                          className={cn(
                            `${SHIFT_COL_WIDTH_CLASS} sticky top-0 z-20 border-l border-b border-slate-200/90 px-1 py-2 text-center font-medium overflow-hidden align-top bg-slate-50/95 ${tone.header}`,
                            isToday && TODAY_RULE_TOP,
                          )}
                        >
                          <span className="line-clamp-2 leading-tight break-words" title={formatDate(date)}>
                            {formatDate(date)}
                          </span>
                          <DayHeadcount count={count} balance={fleetAvailabilityByDate.get(date)?.balance} onOpenVehicles={() => setVehiclesDate(date)} />
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {gridDriverRows.length === 0 && <tr><td colSpan={displayDates.length + 1} className="p-5 text-sm text-slate-500">該当するドライバーはいません。契約区分の条件を変更してください。</td></tr>}
                  {gridDriverRows.map(({ driver, mode, groupStart, groupSize }, driverIdx) => {
                    const isLastDriver = driverIdx === gridDriverRows.length - 1;
                    return (
                      <Fragment key={driver.id}>
                      {mode && groupStart && <tr><th colSpan={displayDates.length + 1} className="border-b border-slate-200 bg-slate-100 py-1.5 text-left text-xs font-semibold text-slate-600"><span className="sticky left-3">{SHIFT_LEASE_NAMES[mode]}<span className="ml-2 font-normal text-slate-400">{groupSize}人</span></span></th></tr>}
                      <tr>
                        <td
                          className={cn(
                            // 横スクロール時もオイル警告(z-20)をドライバー名の下へ通す。
                            "sticky left-0 z-[25] bg-white py-2 px-2 align-middle border-r border-slate-200/95",
                            !isLastDriver && "border-b-2 border-slate-300",
                          )}
                        >
                          <span className="font-semibold text-slate-800">{getDisplayName(driver)}</span>
                          {showContract && !mode && <div className="mt-1"><ShiftLeaseBadge mode={shiftLeaseMode(leaseIndex, driver.id, displayDates[0] ?? "")} /></div>}
                        </td>
                        {displayDates.map((date) => {
                          const tone = shiftDayTone(date, today);
                          const correctionState = correctionStateFor(date, driver.id);
                          const off = isDriverOffDay(driver.id, date);
                          // 便指定の休み希望（全休でない場合のみ。割当はブロックせず注記表示）。
                          const slotOffs = off ? [] : getDriverSlotOffNames(driver.id, date);
                          const placements = findDriverPlacementsOnDate(localShifts, date, driver.id);
                          const assignedCourses = Array.from(
                            placements.reduce((groups, placement) => {
                              const course = courses.find((item) => item.id === placement.courseId);
                              if (!course) return groups;
                              const current = groups.get(course.id);
                              if (current) current.placements.push(placement);
                              else groups.set(course.id, { course, placements: [placement] });
                              return groups;
                            }, new Map<string, { course: Course; placements: typeof placements }>()),
                          )
                            .map(([, group]) => group)
                            .sort((a, b) => (a.course.sort_order ?? 0) - (b.course.sort_order ?? 0));
                          const hasAny = placements.length > 0;
                          const mixed = display.vehicle && mixedVehicles(date, driver.id, placements);
                          const placement = placements[0] ?? null;
                          const dirty = isDateDriverDirty(date, driver.id);

                          const prow =
                            placement
                              ? shifts.find(
                                  (s) =>
                                    s.shift_date === date &&
                                    s.course_id === placement.courseId &&
                                    (s.cycle_no ?? 0) === placement.cycleNo &&
                                    s.slot === placement.slot,
                                )
                              : null;

                          const currentVid = getCurrentVehicleForDriverOnDate(date, driver.id);
                          const currentExternal = getCurrentExternalForDriverOnDate(date, driver.id);
                          const hoverVehiclePlate: VehiclePlateData | null = (() => {
                            if (!currentVid) return null;
                            const fromFleet = fleetById.get(currentVid);
                            if (fromFleet) return fromFleet;
                            const embedded =
                              prow?.vehicle_id === currentVid ? normalizeShiftVehiclesEmbed(prow).vehicles : null;
                            if (embedded) return embedded;
                            return { id: currentVid };
                          })();

                          const vehicleTitle =
                            hoverVehiclePlate && currentVid ? formatPlateOneLine(hoverVehiclePlate) : undefined;

                          const isEditing =
                            editingCell?.date === date && editingCell?.driverId === driver.id;
                          const isToday = date.trim() === today;
                          // セル単位の操作可否（A1）: シフト編集者は常に、
                          // 配車のみの担当は割当済みセル（車両を選べる）だけ開ける。
                          const canOpenCell = canWrite || (canDispatch && hasAny);

                          // D&D コピーのドロップ予告ハイライト（横フィルは範囲、別ドライバーは単セル）
                          const inDropPreview = (() => {
                            if (!dragSource || !dragOverCell) return false;
                            if (dragOverCell.driverId !== driver.id) return false;
                            if (dragSource.driverId === driver.id) {
                              const si = displayDates.indexOf(dragSource.date);
                              const ti = displayDates.indexOf(dragOverCell.date);
                              const di = displayDates.indexOf(date);
                              if (si < 0 || ti < 0 || di < 0) return false;
                              const [a, b] = si < ti ? [si, ti] : [ti, si];
                              return di >= a && di <= b && date !== dragSource.date;
                            }
                            return dragOverCell.date === date;
                          })();

                          return (
                            <td
                              key={`${driver.id}-${date}`}
                              onMouseEnter={() => cursors.reportCell(`d:${driver.id}:${date}`)}
                              onDragOver={(e) => {
                                if (!isValidDropTarget(date, driver.id)) return;
                                e.preventDefault();
                                e.dataTransfer.dropEffect = "copy";
                                if (dragOverCell?.date !== date || dragOverCell?.driverId !== driver.id) {
                                  setDragOverCell({ date, driverId: driver.id });
                                }
                              }}
                              onDrop={(e) => {
                                if (!isValidDropTarget(date, driver.id)) return;
                                e.preventDefault();
                                handleCellDrop(date, driver.id);
                              }}
                              className={cn(
                                `relative ${SHIFT_COL_WIDTH_CLASS} border-l border-slate-200/90 px-1 py-1`,
                                !isLastDriver && "border-b-2 border-slate-300",
                                off && !hasAny ? "align-middle bg-amber-50" : off ? "align-top bg-red-50/70" : `align-top ${tone.body}`,
                                correctionState === "approved-locked" && "bg-slate-100/80",
                                isToday && TODAY_RULE_SIDES,
                                inDropPreview && "bg-sky-50 ring-2 ring-inset ring-sky-400",
                              )}
                            >
                              <CellPeersBadge peers={cursors.cellPeers[`d:${driver.id}:${date}`]} />
                              {off && !hasAny ? (
                                <button
                                  type="button"
                                  disabled={!canWrite}
                                  onClick={() => openOffModal(driver.id, date)}
                                  title={canWrite ? "クリックして希望休を確認・解除" : undefined}
                                  className={cn(
                                    "flex w-full items-center justify-center rounded-lg transition-colors",
                                    display.vehicle ? "min-h-[3.25rem]" : "min-h-9",
                                    canWrite ? "cursor-pointer hover:bg-amber-100" : "cursor-default",
                                  )}
                                >
                                  <span className="text-[12px] font-semibold text-amber-900">希望休</span>
                                </button>
                              ) : (
                                // 閲覧: 結果だけを静的表示。クリックで中央の編集モーダルが開く
                                    <button
                                      type="button"
                                      disabled={!canOpenCell}
                                      onClick={() => setEditingCell({ date, driverId: driver.id })}
                                      onDragEnd={() => {
                                        setDragSource(null);
                                        setDragOverCell(null);
                                      }}
                                      title={
                                        canOpenCell
                                          ? canWrite && hasAny
                                            ? "クリックして編集。コース札と車両札は別々にドラッグでコピー"
                                            : "クリックして編集"
                                          : vehicleTitle
                                      }
                                      className={cn(
                                        "group flex w-full flex-col gap-1 rounded-lg px-1.5 text-left transition-colors",
                                        display.vehicle ? "min-h-[3.25rem] py-1.5" : "min-h-9 justify-center py-1",
                                        canOpenCell && !isEditing && "hover:bg-white/70",
                                        canOpenCell ? "cursor-pointer" : "cursor-default",
                                        isEditing && "bg-white ring-2 ring-slate-400",
                                        dirty && !isEditing && "ring-2 ring-amber-400",
                                      )}
                                    >
                                      {/* 全休の希望休と割当が併存＝競合。従来は希望休表示が割当を隠し、
                                          見えない割当が稼働カウント・日報要求に効いていた（2026-08-14 坂田 8/9） */}
                                      {off && (
                                        <span
                                          role={canWrite ? "button" : undefined}
                                          onClick={
                                            canWrite
                                              ? (e) => {
                                                  e.stopPropagation();
                                                  openOffModal(driver.id, date);
                                                }
                                              : undefined
                                          }
                                          className="w-full truncate rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold leading-tight text-red-700 hover:bg-red-200"
                                          title="全休の希望休とコース割当が重複しています（クリックで希望休を確認・解除。割当を外すにはセルをクリック）"
                                        >
                                          希望休と重複
                                        </span>
                                      )}
                                      {slotOffs.length > 0 && (
                                        <span
                                          role={canWrite ? "button" : undefined}
                                          tabIndex={canWrite ? 0 : undefined}
                                          onClick={
                                            canWrite
                                              ? (e) => {
                                                  e.stopPropagation();
                                                  openOffModal(driver.id, date);
                                                }
                                              : undefined
                                          }
                                          className="w-full truncate rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold leading-tight text-amber-800 hover:bg-amber-200"
                                          title={`${slotOffs.join("・")} 休み希望（クリックで確認・解除）`}
                                        >
                                          {slotOffs.join("・")}休み希望
                                        </span>
                                      )}
                                      {/* 単発案件（このドライバーが参加する日）。コースと同格の「仕事」として表示 */}
                                      {(spotJobsByDriverDate.get(`${date}:${driver.id}`) ?? []).map((job) => (
                                        <span
                                          key={job.id}
                                          title={`単発案件「${job.title}」${job.meetingTime ? `（集合 ${job.meetingTime}）` : ""}`}
                                          className="w-full truncate rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-semibold leading-tight text-sky-800"
                                        >
                                          {job.title}
                                        </span>
                                      ))}
                                      {display.vehicle && [...new Set(spotVehicles(date, driver.id))].map((vehicleId) => {
                                        const vehicle = fleetById.get(vehicleId);
                                        return vehicle && <DuplicateVehicleFrame key={vehicleId} active={isDuplicateVehicle(date, vehicleId)} title={DUPLICATE_VEHICLE_TITLE}>
                                          <VehiclePlate vehicle={vehicle} compact className="!max-w-none w-full pointer-events-none" />
                                        </DuplicateVehicleFrame>;
                                      })}
                                      {hasAny ? (
                                        <>
                                          {display.shift && assignedCourses.map(({ course, placements: coursePlacements }) => {
                                            const selectedCycleNos = [...new Set(coursePlacements.map((item) => item.cycleNo))];
                                            const showCycleBadges = shouldShowCycleBadgesForSelection(
                                              selectedCycleNos,
                                              activeCourseCycleNos(course),
                                            );
                                            return (
                                              <span
                                                key={course.id}
                                                title={`${courseAbbrevTooltip(course)}（ドラッグでコースだけコピー）`}
                                                draggable={canWrite}
                                                onDragStart={(e) => {
                                                  if (!canWrite) return;
                                                  e.stopPropagation();
                                                  e.dataTransfer.setData("text/plain", "shift-course-copy");
                                                  e.dataTransfer.effectAllowed = "copy";
                                                  setDragSource({
                                                    kind: "course", date, driverId: driver.id,
                                                    frames: [...new Set(coursePlacements.map((p) => p.cycleNo ?? 0))].map((cycleNo) => ({ courseId: course.id, cycleNo })),
                                                  });
                                                }}
                                                className={cn("flex h-6 w-full min-w-0 items-center overflow-hidden rounded-[6px] px-1.5", canWrite && "cursor-grab active:cursor-grabbing")}
                                                style={courseCellSurface(course.color)}
                                              >
                                                <span className="min-w-0 flex-1 truncate text-[11px] font-semibold leading-tight text-slate-900">
                                                  {courseShiftLabel(course)}
                                                </span>
                                                {showCycleBadges && selectedCycleNos.map((cycleNo) =>
                                                  cycleNo ? (
                                                    <span key={cycleNo} className="ml-1 shrink-0 rounded bg-white/75 px-1 py-0.5 text-[9px] font-bold leading-none text-slate-700 shadow-sm">
                                                      {courseCycleBadge(course, cycleNo)}
                                                    </span>
                                                  ) : null,
                                                )}
                                                {slotLabelById(course.slot_id) && (
                                                  <span className="ml-1 shrink-0 text-[9px] font-medium leading-tight text-slate-600">
                                                    {slotLabelById(course.slot_id)}
                                                  </span>
                                                )}
                                              </span>
                                            );
                                          })}
                                          {display.meetingTime && placementMeetingTimes(date, placements).length > 0 && <span className="w-full text-center text-[10px] text-slate-500">集合 {placementMeetingTimes(date, placements).join(" / ")}</span>}
                                          {!display.shift && !display.vehicle && (!display.meetingTime || placementMeetingTimes(date, placements).length === 0) && <span className="text-center text-[11px] text-slate-500">稼働</span>}
                                          {display.vehicle && (
                                            <span
                                              className={cn("mt-0.5 flex w-full min-w-0 items-center justify-center", canDispatch && currentVid && !mixed && "cursor-grab active:cursor-grabbing")}
                                              draggable={canDispatch && !mixed && Boolean(currentVid)}
                                              title={currentVid && canDispatch && !mixed ? "ドラッグで車両だけコピー" : vehicleTitle}
                                              onDragStart={(e) => {
                                                if (!canDispatch || !currentVid || mixed) return;
                                                e.stopPropagation();
                                                e.dataTransfer.setData("text/plain", "shift-vehicle-copy");
                                                e.dataTransfer.effectAllowed = "copy";
                                                setDragSource({ kind: "vehicle", date, driverId: driver.id, vehicleId: currentVid });
                                              }}
                                            >
                                              {mixed ? renderVehicleList(date, mixed) : currentVid && hoverVehiclePlate ? (
                                                <DuplicateVehicleFrame active={isDuplicateVehicle(date, currentVid)} title={DUPLICATE_VEHICLE_TITLE}>
                                                  <VehiclePlate
                                                    vehicle={hoverVehiclePlate}
                                                    compact
                                                    className="!max-w-none w-full min-w-0 pointer-events-none"
                                                  />
                                                </DuplicateVehicleFrame>
                                              ) : currentExternal ? (
                                                externalPlateFor(date, driver.id)
                                              ) : (
                                                <span className="py-0.5 text-[10px] font-medium text-slate-400">車両なし</span>
                                              )}
                                            </span>
                                          )}
                                        </>
                                      ) : spotJobsByDriverDate.has(`${date}:${driver.id}`) ? null : (
                                        <span className="flex flex-1 items-center justify-center text-base text-slate-300 group-hover:text-slate-400">
                                          {canWrite ? "＋" : "—"}
                                        </span>
                                      )}
                                    </button>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                      </Fragment>
                    );
                  })}
                  <tr className="bg-slate-50/93">
                    <td className="sticky left-0 z-10 py-2 px-3 text-xs font-medium text-slate-600 bg-slate-50 border-r border-t border-slate-200/95">
                      <span className="block text-[10px] font-normal text-slate-400 leading-none">タップで一覧</span>
                      未割当
                    </td>
                    {displayDates.map((date) => {
                      const unassigned = getUnassignedDriversOnDate(date).filter(driver => gridDriverIds.has(driver.id));
                      const tone = shiftDayTone(date, today);
                      const isOpen = unassignedOpenDate === date;
                      const isToday = date.trim() === today;
                      if (unassigned.length === 0) {
                        return (
                          <td
                            key={`off-${date}`}
                            className={cn(
                              `${SHIFT_COL_WIDTH_CLASS} border-l border-t border-slate-200/90 px-1 py-2 text-center text-[11px] text-slate-400 align-middle ${tone.body}`,
                              isToday && TODAY_RULE_BOTTOM,
                            )}
                          >
                            —
                          </td>
                        );
                      }
                      return (
                        <td
                          key={`off-${date}`}
                          className={cn(
                            `${SHIFT_COL_WIDTH_CLASS} border-l border-t border-slate-200/90 px-0.5 py-0.5 align-top ${tone.body}`,
                            isToday && TODAY_RULE_BOTTOM,
                          )}
                        >
                          {/* 閲覧: 人数のみ。クリックで中央モーダル（全員＋その場割当） */}
                          <button
                            type="button"
                            onClick={() => setUnassignedOpenDate(date)}
                            className={cn(
                              "flex min-h-[2.25rem] w-full flex-col items-center justify-center gap-0.5 rounded-md px-1 py-1 text-center transition-colors",
                              "cursor-pointer hover:bg-white/70 hover:ring-1 hover:ring-slate-300",
                              isOpen && "bg-white ring-2 ring-slate-400",
                            )}
                            title="未割当ドライバーの一覧"
                          >
                            <span className="text-[13px] font-bold tabular-nums text-slate-700 leading-none">
                              {unassigned.length}
                            </span>
                            <span className="line-clamp-1 break-all text-[10px] text-slate-500 leading-tight">
                              {getDisplayName(unassigned[0])}
                              {unassigned.length > 1 ? ` 他${unassigned.length - 1}` : ""}
                            </span>
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                  {/* 単発案件。ゲスト・名前だけの参加者もここで全件見える
                      （ドライバー行のチップは登録メンバー分のみ） */}
                  {(canWrite || spotJobs.length > 0) && (
                    <tr className="bg-slate-50/93">
                      <td className="sticky left-0 z-10 border-r border-t border-slate-200/95 bg-slate-50 p-0 text-xs font-medium text-slate-600">
                        <a href="/admin/spot-jobs" className="flex min-h-11 items-center whitespace-nowrap px-3 hover:text-slate-900 hover:underline">単発案件</a>
                      </td>
                      {displayDates.map((date) => {
                        const dayJobs = spotJobsByDate.get(date) ?? [];
                        const tone = shiftDayTone(date, today);
                        return (
                          <td
                            key={`spot-${date}`}
                            className={cn(
                              `${SHIFT_COL_WIDTH_CLASS} border-l border-t border-slate-200/90 px-0.5 py-0.5 text-center align-top text-[11px] text-slate-400 ${tone.body}`,
                              date.trim() === today && TODAY_RULE_BOTTOM,
                            )}
                          >
                            {dayJobs.map((job) => (
                              <button
                                key={job.id}
                                type="button"
                                disabled={!canWrite}
                                onClick={() => setSpotModal({ job, date })}
                                title={`${job.title}\n${job.members.map(spotMemberName).join("・")}`}
                                className="mb-0.5 flex min-h-8 w-full flex-col justify-center rounded bg-sky-100 px-1 py-1 text-left text-[10px] leading-tight text-sky-800 enabled:hover:bg-sky-200"
                              >
                                <span className="w-full truncate font-semibold">{job.title}</span>
                                {job.members.length > 0 && <span className="w-full truncate">{job.members.map(spotMemberName).join("・")}</span>}
                              </button>
                            ))}
                            {canWrite ? (
                              <button
                                type="button"
                                aria-label={`${formatDate(date)}に単発案件を追加`}
                                onClick={() => setSpotModal({ date })}
                                className="flex min-h-9 w-full items-center justify-center rounded-md text-base text-slate-300 hover:bg-white/70 hover:text-slate-500"
                              >
                                ＋
                              </button>
                            ) : dayJobs.length === 0 && <span className="flex min-h-9 items-center justify-center">—</span>}
                          </td>
                        );
                      })}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            )}
            </div>}

            {/* 希望休の一覧/解除は上のグリッドのセルクリック（管理モーダル）に集約。下部の一覧は廃止。 */}

            <CollapsibleSection title="凡例">
              <ul className="flex flex-wrap gap-x-6 gap-y-3 text-xs text-slate-600">
                <li className="flex items-center gap-2 whitespace-nowrap"><FontAwesomeIcon icon={faUser} className="size-3 text-slate-500" aria-hidden="true" />稼働する人数</li>
                <li className="flex items-center gap-2 whitespace-nowrap"><span className="inline-flex items-center gap-1 font-medium text-emerald-600"><FontAwesomeIcon icon={faCar} className="size-3" aria-hidden="true" />+1</span>余っている車</li>
                <li className="flex items-center gap-2 whitespace-nowrap"><span className="inline-flex items-center gap-1 font-medium text-red-600"><FontAwesomeIcon icon={faCar} className="size-3" aria-hidden="true" />−1</span>足りない車</li>
                <li className="flex items-center gap-2 whitespace-nowrap"><span className="h-4 w-7 rounded bg-slate-900 ring-2 ring-red-500 ring-offset-1" aria-hidden="true" />同じ車を2人以上が使用</li>
                <li className="flex items-center gap-2 whitespace-nowrap"><span className="rounded border border-dashed border-amber-500 px-1 text-[10px] font-semibold text-amber-700">オイル見込み</span>交換の距離に届く日</li>
              </ul>
            </CollapsibleSection>
          </div>
        )}

        </>
        )}
      </div>
      {/* 希望休 管理モーダル（セルクリックで開く。その日の希望休一覧＋削除＋変更履歴） */}
      {offModal && (() => {
        const driver = drivers.find((d) => d.id === offModal.driverId);
        const dayReqs = requests.filter(
          (r) => r.driver_id === offModal.driverId && r.request_date === offModal.date,
        );
        const summary = summarizeHistory(offHistory ?? []);
        const fmtDateTime = (iso: string) => {
          const d = new Date(iso);
          return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
        };
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            onClick={() => setOffModal(null)}
          >
            <div
              className="w-full max-w-sm rounded-xl bg-white p-4 shadow-lg"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-3 flex items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  {driver ? getDisplayName(driver) : "ドライバー"} の希望休
                </h3>
                <span className="shrink-0 text-xs text-slate-500">{formatDate(offModal.date)}</span>
              </div>

              {/* その日の希望休（全休＋便）一覧と個別解除 */}
              {dayReqs.length === 0 ? (
                <p className="py-3 text-sm text-slate-400">この日の希望休はありません。</p>
              ) : (
                <div className="space-y-1.5">
                  {dayReqs.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2"
                    >
                      <span className="text-sm text-slate-700">{slotName(r.slot_id)}</span>
                      {canWrite && driver && (
                        <button
                          type="button"
                          onClick={() => deleteOffRequest(driver, r)}
                          className="text-xs font-medium text-rose-500 hover:text-rose-700"
                        >
                          解除
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* 変更履歴（最小表示：初回提出 / 最終変更） */}
              <div className="mt-3 border-t border-slate-100 pt-2.5 text-xs text-slate-500">
                {offHistoryLoading ? (
                  <p>履歴を読み込み中…</p>
                ) : !offHistory || offHistory.length === 0 ? (
                  <p>変更履歴はまだありません。</p>
                ) : (
                  <div className="space-y-0.5">
                    {summary.firstSubmittedAt && (
                      <p>初回提出: {fmtDateTime(summary.firstSubmittedAt)}</p>
                    )}
                    {summary.lastChangedAt && (
                      <p>
                        最終変更: {fmtDateTime(summary.lastChangedAt)}
                        {summary.lastActorName ? `（${summary.lastActorName}` : ""}
                        {summary.lastActorName
                          ? summary.lastActorType === "admin"
                            ? "・運営）"
                            : "・本人）"
                          : ""}
                      </p>
                    )}
                    {summary.changed && (
                      <p className="text-amber-600">※ 初回提出から変更されています</p>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setOffModal(null)}
                className="mt-4 w-full rounded-lg bg-slate-800 py-2 text-sm font-medium text-white"
              >
                閉じる
              </button>
            </div>
          </div>
        );
      })()}

      {/* コース×日モーダル（コース軸ビューのセルクリックで開く。割当ドライバーの確認・追加・解除） */}
      {courseCellModal && (() => {
        const { courseId, date } = courseCellModal;
        const course = courses.find((c) => c.id === courseId);
        if (!course) return null;
        const usualSlots = Math.max(1, course.max_drivers ?? 1);
        const maxSlots = slotCountFor(course, date);
        const assigned: { driverId: string; slot: number }[] = [];
        for (let s = 1; s <= maxSlots; s++) {
          const did = getCurrentDriverId(date, courseId, s);
          if (did) assigned.push({ driverId: did, slot: s });
        }
        const open = maxSlots - assigned.length;
        const assignedIds = new Set(assigned.map((a) => a.driverId));
        // 追加候補: このコースを担当可能・未割当（このコースに）・全休でない
        const candidates = driversWithCourses.filter(
          (d) =>
            getDriverCourseIds(d).includes(courseId) &&
            !assignedIds.has(d.id) &&
            !isDriverOffDay(d.id, date),
        );
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            onClick={() => setCourseCellModal(null)}
          >
            <div
              className="flex max-h-[85vh] w-full max-w-sm flex-col rounded-xl bg-white shadow-lg"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 px-4 py-3">
                <span
                  title={courseAbbrevTooltip(course)}
                  className="inline-flex h-7 max-w-[60%] items-center truncate rounded-[6px] px-2.5 text-[13px] font-semibold text-slate-900"
                  style={courseCellSurface(course.color)}
                >
                  {courseShiftLabel(course)}
                </span>
                <span className="shrink-0 text-xs text-slate-500">{formatDate(date)}</span>
              </div>

              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
                <div className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    割当済み（いつも{usualSlots}人
                    {maxSlots > usualSlots ? `・この日${maxSlots}枠` : ""}・空き{open}）
                  </p>
                  {assigned.length === 0 ? (
                    <p className="text-xs text-slate-400">まだ誰も入っていません。</p>
                  ) : (
                    assigned.map((a) => {
                      const d = drivers.find((x) => x.id === a.driverId);
                      return (
                        <div
                          key={a.slot}
                          className="flex h-9 items-center justify-between rounded-lg border border-slate-200/90 px-3"
                        >
                          <span className="truncate text-[13px] font-medium text-slate-800">
                            {d ? getDisplayName(d) : "（不明）"}
                          </span>
                          {canWrite && d && (
                            <button
                              type="button"
                              onClick={() => removeDriverFromCourseOnDate(date, d.id, courseId)}
                              className="shrink-0 text-xs font-medium text-rose-500 hover:text-rose-700"
                            >
                              外す
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {canWrite ? (
                  <div className="space-y-1.5 border-t border-slate-200/70 pt-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      追加できるドライバー
                    </p>
                    {candidates.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        追加できるドライバーがいません（担当可能・希望休なしが対象）。
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {candidates.map((d) => {
                          const busy = findDriverPlacementsOnDate(localShifts, date, d.id).length > 0;
                          return (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => addDriverToCourseOnDate(date, d.id, courseId)}
                              title={busy ? "この日は他コースにも割当があります" : undefined}
                              className="inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[13px] font-medium text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-100"
                            >
                              ＋{getDisplayName(d)}
                              {busy && <span className="text-[9px] text-amber-600">他コースあり</span>}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>

              <div className="flex items-center justify-between border-t border-slate-200/80 px-4 py-3">
                <span className="flex items-center gap-1.5 text-xs text-slate-500">
                  <span
                    className={cn(
                      "inline-block h-2 w-2 rounded-full",
                      autoSaving > 0 ? "bg-amber-400 animate-pulse" : "bg-emerald-500",
                    )}
                  />
                  {autoSaving > 0 ? "保存中…" : "✓ 保存済み"}
                </span>
                <button
                  type="button"
                  onClick={() => setCourseCellModal(null)}
                  className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-900"
                >
                  完了
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {usualCountCourseId && (() => {
        const course = courses.find((c) => c.id === usualCountCourseId);
        return course && (
          <UsualCountModal key={course.id} courseName={courseShiftLabel(course)} count={Math.max(1, course.max_drivers ?? 1)}
            onSave={(count) => saveCourseUsualCount(course.id, count)} onClose={() => setUsualCountCourseId(null)} />
        );
      })()}

      {/* いつもの人数を超える割当の確認（この日だけ増枠 or 既定人数ごと更新） */}
      {overCapacityPrompt && (() => {
        const { date, driverId, courseId, cycleNo, nextSlot, remainingCycleNos } = overCapacityPrompt;
        const course = courses.find((c) => c.id === courseId);
        const driver = drivers.find((d) => d.id === driverId);
        if (!course || !driver) return null;
        const usualSlots = Math.max(1, course.max_drivers ?? 1);
        const commit = (updateUsual: boolean) => {
          setOverCapacityPrompt(null);
          commitAddDriverToCourse(date, driverId, courseId, nextSlot, cycleNo);
          if (updateUsual) void updateCourseUsualCount(courseId, nextSlot);
          if (remainingCycleNos?.length) addDriverToAllCourseCycles(date, driverId, courseId, remainingCycleNos);
        };
        return (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
            onClick={() => setOverCapacityPrompt(null)}
          >
            <div
              className="w-full max-w-sm rounded-xl bg-white p-5 shadow-lg"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-sm font-semibold text-slate-900">いつもの人数を超えます</h3>
              <p className="mt-2 text-sm text-slate-600">
                {formatDate(date)} の {courseCycleLabel(course, cycleNo)} に {getDisplayName(driver)}{" "}
                を追加すると {nextSlot} 人になります（いつもは {usualSlots} 人）。
              </p>
              <div className="mt-4 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => commit(false)}
                  className="w-full rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-900"
                >
                  この日だけ {nextSlot} 人にする
                </button>
                {canManageCourses && (
                  <button
                    type="button"
                    onClick={() => commit(true)}
                    className="w-full rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
                  >
                    いつもの人数を {nextSlot} 人に更新して追加
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOverCapacityPrompt(null)}
                  className="w-full rounded-lg px-4 py-2 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-50"
                >
                  キャンセル
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 未割当ドライバーモーダル（未割当行のクリックで開く。一覧＋その場割当） */}
      {unassignedOpenDate && (() => {
        const date = unassignedOpenDate;
        const unassigned = getUnassignedDriversOnDate(date).filter(driver => gridDriverIds.has(driver.id));
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            onClick={() => setUnassignedOpenDate(null)}
          >
            <div
              className="flex max-h-[85vh] w-full max-w-sm flex-col rounded-xl bg-white shadow-lg"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-baseline justify-between gap-2 border-b border-slate-200/70 px-4 py-3">
                <span className="text-sm font-semibold text-slate-800">未割当 {unassigned.length}人</span>
                <span className="shrink-0 text-xs text-slate-500">{formatDate(date)}</span>
              </div>
              <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-4">
                {unassigned.length === 0 ? (
                  <p className="py-2 text-sm text-slate-400">この日の未割当ドライバーはいません。</p>
                ) : (
                  unassigned.map((d) => {
                    const addable = getAddableCoursesForDriverOnDate(date, d.id);
                    return (
                      <div key={d.id} className="rounded-lg border border-slate-200/90 px-3 py-2">
                        <span className="text-[13px] font-medium text-slate-800">{getDisplayName(d)}</span>
                        {canWrite ? (
                          addable.length > 0 ? (
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {addable.map((c) => (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() => addDriverToCourseOnDate(date, d.id, c.id)}
                                  className="inline-flex items-center rounded-lg border border-dashed border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[13px] font-medium text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-100"
                                  title={`${getDisplayName(d)} を ${courseShiftLabel(c)} に割り当て`}
                                >
                                  ＋{courseShiftLabel(c)}
                                </button>
                              ))}
                            </div>
                          ) : (
                            <span className="ml-1 text-[11px] text-slate-400">空きコースなし</span>
                          )
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>
              <div className="flex justify-end border-t border-slate-200/80 px-4 py-3">
                <button
                  type="button"
                  onClick={() => setUnassignedOpenDate(null)}
                  className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-900"
                >
                  閉じる
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* セル編集モーダル（セルクリックで開く。コース割当＋車両割当を中央固定で表示し、
          セル位置やリスト長に左右されない。後続の ConfirmDialog が上に重なる） */}
      {editingCell && (() => {
        const { date, driverId } = editingCell;
        const driver = drivers.find((d) => d.id === driverId);
        if (!driver) return null;
        const correctionState = correctionStateFor(date, driverId);
        if (correctionState === "unavailable") return <ShiftCorrectionDialog driverId={driverId} driverName={getDisplayName(driver)} date={date} canUnlock={false} unavailable onClose={() => setEditingCell(null)} onOpened={mutateCorrections} />;
        if (correctionState === "past-locked" || correctionState === "approved-locked") return <ShiftCorrectionDialog assignments={shifts.filter(s => s.driver_id === driverId && s.shift_date === date).map(s => {
          const course = courses.find(c => c.id === s.course_id);
          return { id: s.id, label: [course ? courseShiftLabel(course) : "コース", course && s.cycle_no ? courseCycleBadge(course,s.cycle_no) : ""].filter(Boolean).join(" "), value: s.uses_external_vehicle ? "external" : s.vehicle_id ?? "" };
        })} options={fleetVehicles.map(v => {
          const holder = getOtherVehicleHolderName(date,v.id,driverId);
          return { value: v.id, label: formatPlateOneLine(v) + (holder ? "（"+holder+"さんも使用）" : ""), disabled: !!unavailableByDate.get(date)?.has(v.id) };
        })} onVehicleSaved={canDispatch ? mutateShifts : undefined} driverId={driverId} driverName={getDisplayName(driver)} date={date} canUnlock={hasCapability("can_manage_members") && hasCapability("can_manage_shifts") && hasCapability("can_edit_reports")} onClose={() => setEditingCell(null)} onOpened={mutateCorrections} />;
        const correctionSession = correctionData?.sessions?.find(session => session.driver_id === driverId && session.shift_date === date);
        const placements = findDriverPlacementsOnDate(localShifts, date, driverId);
        const assignedCourses = placements
          .map((placement) => ({ placement, course: courses.find((course) => course.id === placement.courseId) }))
          .filter((item): item is { placement: typeof placements[number]; course: Course } => Boolean(item.course))
          .sort((a, b) => (a.course.sort_order ?? 0) - (b.course.sort_order ?? 0) || a.placement.cycleNo - b.placement.cycleNo);
        const hasAny = placements.length > 0;
        const placement = placements[0] ?? null;
        const allowedCourseIds = new Set(getDriverCourseIds(driver));
        const addable = courses.flatMap((course) => {
          if (!allowedCourseIds.has(course.id)) return [];
          const cycleNos = course.uses_cycles
            ? (course.course_cycles ?? []).filter((cycle) => cycle.active !== false).map((cycle) => cycle.cycle_no)
            : [0];
          return cycleNos
            .filter((cycleNo) => !placements.some((placement) => placement.courseId === course.id && placement.cycleNo === cycleNo))
            .map((cycleNo) => ({ course, cycleNo }));
        }).sort((a, b) => (a.course.sort_order ?? 0) - (b.course.sort_order ?? 0) || a.cycleNo - b.cycleNo);
        const prow = placement
          ? shifts.find(
              (s) =>
                s.shift_date === date &&
                s.course_id === placement.courseId &&
                (s.cycle_no ?? 0) === placement.cycleNo &&
                s.slot === placement.slot,
            )
          : null;
        const currentVid = getCurrentVehicleForDriverOnDate(date, driverId);
        const currentExternal = getCurrentExternalForDriverOnDate(date, driverId);
        const mixed = mixedVehicles(date, driverId, placements);
        const currentPlate: VehiclePlateData | null = (() => {
          if (!currentVid) return null;
          const fromFleet = fleetById.get(currentVid);
          if (fromFleet) return fromFleet;
          const embedded =
            prow?.vehicle_id === currentVid ? normalizeShiftVehiclesEmbed(prow).vehicles : null;
          return embedded ?? { id: currentVid };
        })();
        const byPlateLine = (a: VehiclePlateData, b: VehiclePlateData) =>
          formatPlateOneLine(a).localeCompare(formatPlateOneLine(b), "ja");
        const linkedIds = new Set(
          vehicleLinks.filter((l) => l.driver_id === driverId).map((l) => l.vehicle_id),
        );
        const sortedFleet = [...fleetVehicles].sort(byPlateLine);
        const linkedPlates = sortedFleet.filter((v) => linkedIds.has(v.id));
        let otherPlates = sortedFleet.filter((v) => !linkedIds.has(v.id));
        if (currentVid && currentPlate && !sortedFleet.some((v) => v.id === currentVid)) {
          otherPlates = [currentPlate, ...otherPlates].sort(byPlateLine);
        }
        // ※選択中を先頭に寄せる並べ替えは入れない。選んだ瞬間にプレートの位置が動いて
        //   かえって分かりにくくなるため（2026-07-22 フィードバック）。
        //   「今どれが選ばれているか」は、その場のリング＋チェック＋ラベルと、
        //   セクション見出し横の現在値サマリで示す。
        // その日すでに他ドライバーが使用中の車両 id → 使用者名
        const takenByMap = (() => {
          const m = new Map<string, string>();
          const holders = vehicleHoldersByDate.get(date);
          if (holders) {
            for (const [vid, ids] of holders) {
              const other = ids.find((id) => id !== driverId);
              if (other) {
                const od = drivers.find((d) => d.id === other);
                m.set(vid, od ? getDisplayName(od) : "別のドライバー");
              }
            }
          }
          return m;
        })();
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            onClick={() => setEditingCell(null)}
          >
            <div
              className="flex max-h-[85vh] w-full max-w-xl flex-col rounded-xl bg-white shadow-lg"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-baseline justify-between gap-2 border-b border-slate-200/70 px-4 py-3">
                <span className="truncate text-sm font-semibold text-slate-800">
                  {getDisplayName(driver)}
                </span>
                <span className="shrink-0 text-xs text-slate-500">{formatDate(date)}</span>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {/* 横長画面はコース｜車両の2カラム、狭い画面は縦積み */}
                <div className={cn("grid gap-4", hasAny && "sm:grid-cols-2")}>
                  {/* コース */}
                  <div className="space-y-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">コース</p>
                    {isDriverOffDay(driverId, date) && (
                      <p className="rounded bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700">
                        この日は全休の希望休が提出されています。割当が残っていると稼働に数えられ、日報も要求されます
                      </p>
                    )}
                    {assignedCourses.length > 0 ? (
                      <div className="flex flex-col gap-1.5">
                        {Array.from(
                          assignedCourses.reduce((groups, item) => {
                            const current = groups.get(item.course.id);
                            if (current) current.push(item.placement);
                            else groups.set(item.course.id, [item.placement]);
                            return groups;
                          }, new Map<string, typeof placements>()),
                        ).map(([courseId, coursePlacements]) => {
                          const course = courses.find((item) => item.id === courseId);
                          if (!course) return null;
                          return (
                          <div
                            key={course.id}
                            title={courseAbbrevTooltip(course)}
                            className={COURSE_OPTION_CLASS}
                            style={courseCellSurface(course.color)}
                          >
                            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-slate-900">
                              {courseShiftLabel(course)}
                            </span>
                            {coursePlacements.map((item) => item.cycleNo ? (
                              <button
                                key={item.cycleNo}
                                type="button"
                                disabled={!canWrite}
                                onClick={() => removeDriverFromCourseOnDate(date, driverId, course.id, item.cycleNo)}
                                className="inline-flex shrink-0 items-center gap-1 rounded bg-white/75 px-1.5 py-1 text-[10px] font-bold leading-none text-slate-700 shadow-sm hover:text-rose-600 disabled:pointer-events-none"
                                title={`${courseCycleBadge(course, item.cycleNo)}を外す`}
                              >
                                {courseCycleBadge(course, item.cycleNo)}{canWrite && <span aria-hidden="true">×</span>}
                              </button>
                            ) : canWrite ? (
                              <button key="course" type="button" onClick={() => removeDriverFromCourseOnDate(date, driverId, course.id, 0)} className="shrink-0 px-1.5 text-base leading-none text-slate-500 hover:text-rose-600" title="このコースを外す">×</button>
                            ) : null)}
                          </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400">未割当</p>
                    )}
                    {canWrite && addable.length > 0 ? (() => {
                      // 「最近入ったコース」を先頭グループに（addable は実績優先で整列済み）。
                      // 片方しか無いときはラベルを出さず従来どおりの1グループ表示。
                      const usage = courseUsageByDriver.get(driverId);
                      const recent = usage ? addable.filter(({ course }) => usage.has(course.id)) : [];
                      const others = usage ? addable.filter(({ course }) => !usage.has(course.id)) : addable;
                      const grouped = (items: typeof addable) => Array.from(
                        items.reduce((groups, item) => {
                          const current = groups.get(item.course.id);
                          if (current) current.cycleNos.push(item.cycleNo);
                          else groups.set(item.course.id, { course: item.course, cycleNos: [item.cycleNo] });
                          return groups;
                        }, new Map<string, { course: Course; cycleNos: number[] }>()),
                      ).map(([, group]) => group);
                      const chip = ({ course, cycleNos }: { course: Course; cycleNos: number[] }) => (
                        cycleNos.length === 1 && cycleNos[0] === 0 ? (
                          <button key={course.id} type="button" title={`${courseShiftLabel(course)}を追加`}
                            onClick={() => addDriverToCourseOnDate(date, driverId, course.id, 0)}
                            className={cn(COURSE_OPTION_CLASS, "border border-dashed border-slate-300 bg-slate-50 text-[13px] font-medium text-slate-700 hover:border-slate-400 hover:bg-slate-100")}>
                            <span className="truncate">{courseShiftLabel(course)}</span>
                          </button>
                        ) :
                        <div key={course.id} className={cn(COURSE_OPTION_CLASS, "border border-dashed border-slate-300 bg-slate-50")}>
                          <button type="button" onClick={() => addDriverToAllCourseCycles(date, driverId, course.id, cycleNos)} className="truncate rounded px-1 text-[13px] font-medium text-slate-700 hover:bg-slate-200" title={`${courseShiftLabel(course)}の全便を追加`}>
                            {courseShiftLabel(course)}
                          </button>
                          {cycleNos.map((cycleNo) => (
                            <button key={cycleNo} type="button" onClick={() => addDriverToCourseOnDate(date, driverId, course.id, cycleNo)} className="rounded-md bg-white px-2 py-1 text-[11px] font-bold text-slate-700 shadow-sm transition-colors hover:bg-slate-200">
                              ＋{courseCycleBadge(course, cycleNo)}
                            </button>
                          ))}
                        </div>
                      );
                      if (recent.length === 0 || others.length === 0) {
                        return <div className="flex flex-wrap gap-1.5 pt-0.5">{grouped(addable).map(chip)}</div>;
                      }
                      return (
                        <div className="space-y-2 pt-0.5">
                          <div>
                            <p className="mb-1 text-[10px] text-slate-400">最近入ったコース</p>
                            <div className="flex flex-wrap gap-1.5">{grouped(recent).map(chip)}</div>
                          </div>
                          <div>
                            <p className="mb-1 text-[10px] text-slate-400">その他</p>
                            <div className="flex flex-wrap gap-1.5">{grouped(others).map(chip)}</div>
                          </div>
                        </div>
                      );
                    })() : null}
                    {/* 単発案件（このドライバーがその日参加する分） */}
                    {(canWrite || spotJobsByDriverDate.has(`${date}:${driverId}`)) && (
                      <div className="pt-1">
                        <div className="flex items-center justify-between">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">単発案件</p>
                          {canWrite && (
                            <button type="button" aria-label="単発案件を追加" onClick={() => setSpotModal({ date, driverId })}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100">
                              <FontAwesomeIcon icon={faPlus} className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                        <div className="flex flex-col gap-1.5">
                          {(spotJobsByDriverDate.get(`${date}:${driverId}`) ?? []).map((job) => (
                            <button
                              key={job.id}
                              type="button"
                              disabled={!canWrite}
                              onClick={() => setSpotModal({ job, date })}
                              className="flex min-h-9 w-full items-center gap-2 rounded-lg bg-sky-50 px-2.5 text-left text-[13px] font-semibold text-sky-900 transition-colors enabled:hover:bg-sky-100"
                            >
                              <span className="min-w-0 flex-1 truncate">{job.title}</span>
                              {job.meetingTime && (
                                <span className="shrink-0 text-[11px] font-medium text-sky-700">
                                  集合 {job.meetingTime}
                                </span>
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 車両（コース割当がある時のみ選択可能） */}
                  {hasAny ? (
                    <div className="space-y-2 sm:border-l sm:border-slate-200/70 sm:pl-4">
                      {/* 現在値のサマリ。「その他の車両」は内側スクロールのため、
                          選択中がリスト外にあっても今の状態が分かるようにする。 */}
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">車両</p>
                        <span
                          className={cn(
                            "truncate text-[11px] font-medium",
                            currentExternal
                              ? "text-amber-600"
                              : currentPlate
                                ? "text-slate-900"
                                : "text-slate-400",
                          )}
                        >
                          {mixed ? "便別" : currentExternal
                            ? externalVehicleLabel(prow)
                            : currentPlate
                              ? formatPlateOneLine(currentPlate)
                              : "車両なし"}
                        </span>
                      </div>
                      <VehicleOptionList
                        valueId={currentVid}
                        mixed={Boolean(mixed)}
                        isExternal={currentExternal}
                        linkedPlates={linkedPlates}
                        otherPlates={otherPlates}
                        takenBy={takenByMap}
                        unavailableReasons={unavailableByDate.get(date)}
                        onChange={(id) => {
                          setEditingCell({ date, driverId });
                          setVehicleForDriverOnDate(date, driverId, id);
                        }}
                        onSelectExternal={() => {
                          setEditingCell({ date, driverId, enterExternal: true });
                          setExternalForDriverOnDate(date, driverId, true);
                        }}
                        disabled={!canDispatch}
                      />
                      {placements.map(p => {
                        const row = shiftAt(date, p);
                        if (!row?.uses_external_vehicle || row.driver_id !== driverId) return null;
                        const course = courses.find(c => c.id === p.courseId);
                        const label = course ? [courseShiftLabel(course), p.cycleNo ? courseCycleBadge(course, p.cycleNo) : ""].filter(Boolean).join(" ") : "他社車両";
                        return <ExternalVehicleEditor key={`${row.id}:${!!editingCell.enterExternal}`} startEditing={!!editingCell.enterExternal} row={row} label={label} disabled={!canDispatch || autoSaving > 0}
                          onSave={async details => {
                            try {
                              const { shift } = await apiFetch<{ shift: Shift }>("/api/admin/shifts/vehicle", {
                                method: "POST",
                                body: JSON.stringify({ shiftDate: date, courseId: p.courseId, cycleNo: p.cycleNo, slot: p.slot,
                                  vehicleId: null, usesExternalVehicle: true, expectedVehicleId: null, hasExpectation: true,
                                  externalDetails: { ...details, shiftId: row.id, driverId } }),
                              });
                              setShifts(old => old.map(item => item.id === row.id ? { ...item, ...shift } : item));
                            } catch (error) {
                              setErrorState({
                                title: "会社・番号を保存できませんでした",
                                message: "最新の配車を確認し、会社・番号を入力し直してください。",
                                detail: error instanceof Error ? error.message : undefined,
                              });
                              throw error;
                            } finally {
                              scheduleRevalidate();
                            }
                          }} />;
                      })}

                    </div>
                  ) : null}
                </div>

                {/* 時間・集合場所（A2）: コースごとに実効値（個別上書き ?? コース標準）を表示・編集 */}
                {hasAny ? (
                  <div className="mt-4 space-y-2 border-t border-slate-200/70 pt-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">時間・集合場所</p>
                    {placements.map((p) => {
                      const course = courses.find((c) => c.id === p.courseId);
                      if (!course) return null;
                      const row = shifts.find(
                        (s) => s.shift_date === date && s.course_id === p.courseId && (s.cycle_no ?? 0) === p.cycleNo && s.slot === p.slot,
                      );
                      const cycle = p.cycleNo ? course.course_cycles?.find((item) => item.cycle_no === p.cycleNo) : null;
                      const overridden = Boolean(
                        row &&
                          (row.meeting_place != null ||
                            row.meeting_time != null ||
                            row.arrival_time != null ||
                            row.end_time != null),
                      );
                      const effMeeting = toTimeInputValue(row?.meeting_time ?? cycle?.meeting_time ?? course.meeting_time);
                      const effArrival = toTimeInputValue(row?.arrival_time ?? cycle?.arrival_time ?? course.arrival_time);
                      const effEnd = toTimeInputValue(row?.end_time ?? cycle?.end_time ?? course.end_time);
                      const effPlace = row?.meeting_place ?? cycle?.meeting_place ?? course.meeting_place ?? "";
                      return (
                        <div key={`${p.courseId}-${p.cycleNo}-${p.slot}`} className="space-y-2 rounded-lg border border-slate-200/80 p-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="inline-flex h-6 max-w-[50%] items-center truncate rounded-[6px] px-2 text-[11px] font-semibold text-slate-900"
                              style={courseCellSurface(course.color)}
                            >
                              {courseCycleLabel(course, p.cycleNo)}
                            </span>
                            {overridden ? (
                              <span className="flex items-center gap-2">
                                <span className="text-[10px] font-semibold text-amber-600">この日だけ個別設定</span>
                                {canWrite && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      persistTimes(date, p.courseId, p.slot, {
                                        meetingPlace: null,
                                        meetingTime: null,
                                        arrivalTime: null,
                                        endTime: null,
                                      }, p.cycleNo)
                                    }
                                    className="text-[11px] font-medium text-slate-500 underline hover:text-slate-800"
                                  >
                                    コース標準に戻す
                                  </button>
                                )}
                              </span>
                            ) : (
                              <span className="text-[10px] text-slate-400">コース標準</span>
                            )}
                          </div>
                          {canWrite ? (
                            <>
                              <div className="grid grid-cols-3 gap-2">
                                {([
                                  ["集合", effMeeting, (v: string | null) => ({ meetingTime: v })],
                                  ["着車", effArrival, (v: string | null) => ({ arrivalTime: v })],
                                  ["終業", effEnd, (v: string | null) => ({ endTime: v })],
                                ] as const).map(([label, eff, mk]) => (
                                  <div key={label}>
                                    <span className="mb-0.5 block text-[10px] text-slate-500">{label}</span>
                                    <TimePicker
                                      value={eff || null}
                                      onChange={(v) => {
                                        const next = v ?? "";
                                        if (next === eff) return;
                                        persistTimes(date, p.courseId, p.slot, mk(next || null), p.cycleNo);
                                      }}
                                      placeholder="--:--"
                                      buttonClassName="h-8 px-2"
                                    />
                                  </div>
                                ))}
                              </div>
                              {/* onBlur だけの保存はパネルを閉じる（＝アンマウント）と blur が
                                  発火せず入力が消える。自動保存する入力に置き換えた（2026-08-06） */}
                              <AutoSaveTextInput
                                value={effPlace ?? ""}
                                resetKey={`${date}:${p.courseId}:${p.cycleNo}:${p.slot}`}
                                placeholder="集合場所（未入力=コース標準）"
                                onSave={(v) =>
                                  persistTimes(date, p.courseId, p.slot, { meetingPlace: v }, p.cycleNo)
                                }
                                className="w-full rounded border border-slate-200 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-slate-400"
                              />
                            </>
                          ) : (
                            <p className="text-xs text-slate-600">
                              集合 {effMeeting || "—"}・着車 {effArrival || "—"}・終業 {effEnd || "—"}
                              {effPlace ? `・${effPlace}` : ""}
                            </p>
                          )}
                        </div>
                      );
                    })}
                    <p className="text-[10px] text-slate-400">
                      ここでの変更はこの日のこのコースだけの上書きです。毎日の標準はコース設定で変更します。
                    </p>
                  </div>
                ) : null}
              </div>

              {/* 保存状態 */}
              <div className="flex items-center justify-between border-t border-slate-200/80 px-4 py-3">
                <span className="flex items-center gap-1.5 text-xs text-slate-500">
                  <span
                    className={cn(
                      "inline-block h-2 w-2 rounded-full",
                      autoSaving > 0 ? "bg-amber-400 animate-pulse" : "bg-emerald-500",
                    )}
                  />
                  {autoSaving > 0 ? "保存中…" : "✓ 保存済み"}
                </span>
                <button
                  type="button"
                  onClick={() => setEditingCell(null)}
                  className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-900"
                >
                  完了
                </button>
                {correctionSession && <ShiftCorrectionHistory date={date} driverId={driverId} />}
                {correctionSession && <button type="button" disabled={autoSaving > 0} onClick={async () => {
                  try {
                    await apiFetch("/api/admin/shifts/corrections", { method: "PATCH", body: JSON.stringify({ id: correctionSession.id }) });
                    await mutateCorrections(); setEditingCell(null);
                  } catch (error) { setErrorState({ title: "確定できませんでした", message: error instanceof Error ? error.message : "日報を確認してください" }); }
                }} className="min-h-11 rounded-lg bg-slate-800 px-4 text-sm font-semibold text-white disabled:opacity-50">修正を確定</button>}
              </div>
            </div>
          </div>
        );
      })()}

      <ConfirmDialog
        open={!!confirmState}
        message={confirmState?.message ?? ""}
        onConfirm={confirmState?.onConfirm ?? (() => {})}
        onClose={() => setConfirmState(null)}
        confirmLabel="OK"
      />
      <ErrorDialog
        open={!!errorState}
        title={errorState?.title}
        message={errorState?.message ?? ""}
        detail={errorState?.detail}
        onClose={() => setErrorState(null)}
      />
      <ShiftSubmitSettingsModal
        open={settingsModalOpen}
        canWrite={canWrite}
        courses={courses}
        onClose={() => setSettingsModalOpen(false)}
      />
      {spotModal && <SpotJobModal key={spotModal.job?.id ?? "new"} mode={spotModal.job ? "edit" : "create"} initial={spotModal.job}
        defaultDate={spotModal.date} defaultDriverId={spotModal.driverId}
        drivers={spotJobsData?.drivers ?? []} vehicles={spotJobsData?.vehicles ?? []}
        usedByOn={day => fleetAvailabilityByDate.get(day)?.shiftUsedBy}
        onSave={saveSpotJob} onDelete={spotModal.job ? deleteSpotJob : undefined}
        onClose={() => setSpotModal(null)} createGuest={createSpotGuest} />}
      {vehiclesDate && <DayVehiclesModal date={vehiclesDate} vehicles={fleetVehicles} canEdit={canLoan}
        reasons={unavailableByDate.get(vehiclesDate) ?? new Map()}
        usedBy={fleetAvailabilityByDate.get(vehiclesDate)?.usedBy ?? new Map()}
        onChanged={() => load({ silent: true })} onClose={() => setVehiclesDate(null)} />}
      <ShiftImportModal
        open={importModalOpen}
        year={yearMonth.year}
        month={yearMonth.month}
        courses={courses}
        drivers={drivers}
        files={importFiles}
        onFilesChange={setImportFiles}
        onClose={() => setImportModalOpen(false)}
        onApplied={() => {
          void load();
        }}
        onChangeTarget={(y, m) => setYearMonth({ year: y, month: m })}
      />
      {/* ドラッグ中の全画面ドロップフィールド。drop 自体は window リスナが受けるため pointer-events は切る */}
      {workspaceView === "shift" && dropActive && (
        <div className="fixed inset-0 z-[60] bg-slate-900/50 p-4 md:p-8 pointer-events-none">
          <div className="flex h-full w-full flex-col items-center justify-center gap-3 rounded-2xl border-4 border-dashed border-white/80 text-white">
            <FontAwesomeIcon icon={faFileImport} className="text-4xl" />
            <p className="text-lg font-semibold">シフト表をここにドロップ</p>
            <p className="text-sm text-white/80">PDF / JPEG / PNG（複数可）を AI で読み取って取り込みます</p>
          </div>
        </div>
      )}
      {/* 通知済みの日付に差分があるときだけ足元に出る。未通知の日付では現れない */}
      {workspaceView === "shift" && canWrite && <PendingChangesBar />}
    </AdminLayout>
  );
}
