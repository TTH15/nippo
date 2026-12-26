import { isReportFlow, readReportFlow, writeReportFlow, resetReportFlow, flowShiftRows, FLOW_DRIVER } from "./reportLifecycle";
// 本番 /admin/shifts/page.tsx と PersonalShiftMemoBoard を架空データで操作する。
import { loanDays, readUnavailability, UNAVAILABILITY_PATH, writeUnavailability, type PreviewLoan } from "./unavailability";
import { SPOT_JOBS_PATH, writeSpotJobs } from "./spotJobs";
import { nextDay } from "@/lib/vehicleUnavailability";
import type { SpotJob } from "@/app/(admin)/admin/(ops)/spot-jobs/types";
import { todayJST } from "@/lib/date";
import { isMemberInPeriod } from "@/lib/drivers/activePeriod";
import type { PreviewFixture } from "@/lib/preview/fixtureStore";
import type { ReflectGroup, ReflectInput, ReflectPreview } from "@/lib/shiftMemo/reflect";
import { applyBoardChanges, sameBoardValue, type BoardChange } from "@/lib/shiftMemo/sharedBoardSync";

const names = ["佐藤 翔太", "田中 美咲", "鈴木 大輔", "高橋 健太", "伊藤 彩", "渡辺 直樹"];
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export type PreviewShift = { id: string; shift_date: string; course_id: string; cycle_no: number; slot: number; driver_id: string | null; vehicle_id?: string | null; uses_external_vehicle?: boolean; external_vehicle_company?: string | null; external_vehicle_number?: string | null };
const LIVE_BOARD_KEY = "hakotora_preview_shared_memo_live_v1";
function loadLiveBoard(): { board: Record<string, unknown> | null; revision: number } | null {
  try {
    const raw = localStorage.getItem(LIVE_BOARD_KEY);
    return raw ? JSON.parse(raw) as { board: Record<string, unknown> | null; revision: number } : null;
  } catch { return null; }
}
function createData(scenario: string) {
  const drivers = Array.from({ length: ["large", "plate-overlap"].includes(scenario) ? 48 : 6 }, (_, i) => ({ id: id(i + 1), name: names[i % 6], display_name: scenario === "long-name" ? `${names[i % 6]}（配送応援・午前午後兼務）` : null, list_no: i + 1, status: scenario === "period-roster" && i === 2 ? "inactive" : "active", active_from_month: scenario === "period-roster" && i === 0 ? "2026-09" : "2026-01", active_until_month: scenario === "period-roster" && i === 2 ? "2026-08" : null, created_at: "2026-01-01T00:00:00Z", works_as_driver: true, driver_courses: scenario === "period-roster" && i === 2 ? [] : [{ course_id: id(101) }, { course_id: id(102) }] }));
  const courses = [{ id: id(101), name: scenario === "period-roster" ? "過去コース（廃止済）" : "豊中サンプル", archived_at: scenario === "period-roster" ? "2026-09-01" : null, summary_title: scenario === "period-roster" ? "過去コース" : "豊中サンプル", color: "#fbbf24", max_drivers: 4, uses_cycles: true, course_cycles: [{ cycle_no: 1, label: "C1", active: scenario !== "period-roster" }, { cycle_no: 2, label: "C2", active: true }] },
    { id: id(102), name: "吹田サンプル", summary_title: "吹田サンプル", color: "#38bdf8", max_drivers: 4, uses_cycles: false, course_cycles: [] }];
  if (scenario === "day-vehicle") {
    Object.assign(courses[0], { name: "物集女R", summary_title: "物集女R", uses_cycles: false, course_cycles: [] });
    Object.assign(courses[1], { name: "③", summary_title: "③" });
  }
  // 曜日の必要人数（共有の基準）。豊中C1だけ埋まっていて、残りは未設定
  const baselines = [0, 1, 2, 3, 4, 5, 6].map(weekday => ({
    course_id: id(101), cycle_no: 1, weekday,
    state: weekday === 0 ? "closed" as const : "working" as const,
    required_count: weekday === 0 ? null : 2,
  }));
  // 未解決一覧の解消期限。既定値のまま置き、設定タブで変更を試せるようにする
  const readinessSettings = { staffingDueDays: 3, confirmationDueDays: 2, dispatchDueDays: 1, horizonDays: 14 };
  // 日付ごとの例外。未確定はこの経路でしか作れないので1件置いておく
  const day = (offset: number) => new Date(Date.now() + 9 * 3600_000 + offset * 86400_000).toISOString().slice(0, 10);
  type PreviewRequirement = { shift_date: string; course_id: string; cycle_no: number; state: "working" | "closed" | "undecided"; required_count: number | null; note: string };
  const requirements: PreviewRequirement[] = [
    { shift_date: day(3), course_id: id(101), cycle_no: 1, state: "undecided", required_count: null, note: "" },
    { shift_date: day(5), course_id: id(102), cycle_no: 0, state: "working", required_count: 4, note: "" },
  ];
  // 提出締切・便のタブ用。空だと未保存の判定（seeded）が立たない
  const deadlineRules = scenario === "empty" ? [] : [{
    id: "rule-1", name: "標準", sortOrder: 0,
    periods: [
      { seq: 1, startDay: 1, endDay: 15, deadlineMonthOffset: -1, deadlineDay: 25 },
      { seq: 2, startDay: 16, endDay: 31, deadlineMonthOffset: 0, deadlineDay: 10 },
    ],
    overrides: [] as { targetYear: number; targetMonth: number; periodSeq: number; deadlineDate: string; note?: string | null }[],
    driverIds: drivers.slice(0, 2).map(d => d.id),
  }];
  const timeSlots = scenario === "empty" ? [] : [
    { id: "slot-1", name: "午前", startTime: "08:00", endTime: "12:00", sortOrder: 0, active: true, driverIds: drivers.slice(0, 1).map(d => d.id) },
    { id: "slot-2", name: "午後", startTime: "13:00", endTime: "18:00", sortOrder: 1, active: true, driverIds: [] as string[] },
  ];
  // 出力（シフト表の画像）でナンバープレートを確かめるための架空車両。
  // 実在の番号はコピーしない。配送車のモックはすべて黒ナンバーにする。
  const vehicles = scenario === "empty" ? [] : [
    { id: id(201), plate_color: "black", number_prefix: "京都", number_class: "480", number_hiragana: "り", number_numeric: "12-34", manufacturer: "サンプル", brand: "バン", is_disposed: false, is_unavailable: false },
    { id: id(202), plate_color: "black", number_prefix: "大阪", number_class: "480", number_hiragana: "れ", number_numeric: "56-78", manufacturer: "サンプル", brand: "軽バン", is_disposed: false, is_unavailable: false },
    { id: id(203), plate_color: "black", number_prefix: "なにわ", number_class: "480", number_hiragana: "り", number_numeric: "9-01", manufacturer: "サンプル", brand: "軽バン", is_disposed: false, is_unavailable: false },
    { id: id(204), plate_color: "black", number_prefix: "神戸", number_class: "480", number_hiragana: "れ", number_numeric: "2-345", manufacturer: "サンプル", brand: "軽バン", is_disposed: false, is_unavailable: false },
  ];
  if (scenario === "plate-overlap") {
    Object.assign(vehicles[0], { current_mileage: 5100, last_oil_change_mileage: 0, oil_change_interval: 5000 });
    Object.assign(vehicles[1], { is_unavailable: true, unavailable_reason: "整備中" });
  }
  // 使えない期間の確認用。先頭4台は配車に使い、残りに空き・貸出・故障・整備・終わり未定を置く
  const stops = ["unavailability", "unavailability-error"].includes(scenario);
  if (stops) vehicles.push(...[["京都", "り", "45-67"], ["大阪", "り", "80-12"], ["滋賀", "れ", "33-21"], ["なにわ", "り", "70-07"], ["京都", "れ", "15-90"], ["神戸", "り", "61-28"]].map(([number_prefix, number_hiragana, number_numeric], i) => ({
    id: id(205 + i), plate_color: "black", number_prefix, number_class: "480", number_hiragana, number_numeric, manufacturer: "サンプル", brand: "軽バン", is_disposed: false, is_unavailable: false,
    ...(i === 3 ? { is_unavailable: true, unavailable_reason: "故障" } : {}),
  })));
  const loans: PreviewLoan[] = stops ? [...loanDays(id(205), day(-2), day(5), null), ...loanDays(id(206), day(0), day(2), "整備"), ...loanDays(id(207), day(3), day(4), "車検")] : [];
  // 契約区分（月額リース/日額リース/リースなし）。出力の絞り込みで使うので3種そろえる。
  const driverLeases = scenario === "empty" ? [] : drivers.slice(0, 4).map((driver, i) => ({
    id: `lease-${i}`,
    driver_id: driver.id,
    mode: (i % 2 === 0 ? "MONTHLY" : "DAILY") as "MONTHLY" | "DAILY",
    valid_from: "2026-01-01",
    valid_to: null as string | null,
  }));
  const spotJob = (key: string, offset: number, title: string, meetingTime: string | null, members: SpotJob["members"]): SpotJob => ({
    id: key, updatedAt: new Date().toISOString(), title, jobDate: nextDay(todayJST(), offset), meetingPlace: null, meetingTime, endTime: null,
    clientName: null, billingAmount: null, note: null, status: "planned", members });
  const spot: Parameters<typeof writeSpotJobs>[0] = { failNext: scenario === "spot-jobs-error", jobs: scenario.startsWith("spot-jobs") ? [
    spotJob("spot-1", 0, "倉庫の引越し応援", "08:30", [{ id: "spot-1-a", driverId: id(5), displayName: null, payAmount: null, vehicleId: vehicles[(Number(todayJST().slice(8)) + 3) % 4]?.id ?? null },
      { id: "spot-1-b", driverId: null, displayName: "応援 太郎", payAmount: null, vehicleId: null }]),
    spotJob("spot-2", 1, "スポット便", null, [{ id: "spot-2-a", driverId: id(6), displayName: null, payAmount: null, vehicleId: null }]),
  ] : [] };
  return { courses, spot, drivers: scenario === "empty" ? [] : drivers, vehicles, loans, failNext: scenario === "unavailability-error", driverLeases, shifts: [] as PreviewShift[], baselines, requirements, readinessSettings, deadlineRules, timeSlots,
    history: [] as { id: string; driverId: string; date: string; actor: string; at: string; title: string; detail: string }[],
    correctionSessions: [] as { id: string; driver_id: string; shift_date: string }[], approvedReports: scenario === "correction" ? [{ driver_id: drivers[2].id, report_date: day(-2) }] : [] as { driver_id: string; report_date: string }[],
    seeded: new Set<string>(), revision: 0,
    sharedBoard: null as Record<string, unknown> | null, sharedRevision: 0, sharedFailed: false };
}
export type ShiftsFixtureState = ReturnType<typeof createData>;

export function reflectPreview(state: Pick<ShiftsFixtureState, "shifts" | "revision">, input: ReflectInput): ReflectPreview {
  const changes = input.groups.map(group => {
    const before = state.shifts.filter(s => s.shift_date === group.date && s.course_id === group.courseId && s.cycle_no === group.cycleNo && s.driver_id).map(s => s.driver_id!);
    return { ...group, addIds: group.driverIds.filter(id => !before.includes(id)), removeIds: input.mode === "replace" ? before.filter(id => !group.driverIds.includes(id)) : [], keepIds: before.filter(id => input.mode === "add" || group.driverIds.includes(id)) };
  });
  let hash = 0;
  for (const c of JSON.stringify([input, state.shifts, state.revision])) hash = Math.imul(31, hash) + c.charCodeAt(0) | 0;
  return { revision: (hash >>> 0).toString(16).padStart(32, "0"), changes, warnings: [], added: changes.reduce((sum, c) => sum + c.addIds.length, 0), removed: changes.reduce((sum, c) => sum + c.removeIds.length, 0), kept: changes.reduce((sum, c) => sum + c.keepIds.length, 0), applied: false };
}

// 未解決一覧（/api/admin/shifts/readiness）。readiness シナリオだけ中身を返す。
// 期限切れ・要対応・軽い指摘が同時に並んだ状態を作り、並びと色分けを確認できるようにする。
const dayFrom = (offset: number) => new Date(Date.now() + 9 * 3600_000 + offset * 86400_000).toISOString().slice(0, 10);

function readinessResponse(state: ShiftsFixtureState, scenario: string) {
  const today = dayFrom(0);
  const base = { courseNames: { [state.courses[0].id]: state.courses[0].name, [state.courses[1].id]: state.courses[1].name },
    cycleLabels: { [`${state.courses[0].id}|1`]: "C1", [`${state.courses[0].id}|2`]: "C2" },
    driverNames: Object.fromEntries(state.drivers.slice(0, 3).map(d => [d.id, d.display_name || d.name])),
    dates: [0, 1, 2, 3, 4].map(dayFrom), today, unavailable: false };
  const course = state.courses[0].id, other = state.courses[1].id;
  const driver = state.drivers[0]?.id ?? null, driver2 = state.drivers[1]?.id ?? null;
  // 期限切れも要対応も無い状態。黄系の見た目と「未解決 N件」だけの要約を確認する
  if (scenario === "readiness-light") {
    return { ...base, items: [
      { kind: "baseline_missing", date: null, courseId: other, cycleNo: 0, driverId: null, dueDate: null, severity: "medium", detail: "必要人数の基準が未設定" },
      { kind: "no_vehicle", date: dayFrom(4), courseId: course, cycleNo: 1, driverId: driver, dueDate: dayFrom(3), severity: "medium", detail: "車両が未割当" },
    ] };
  }
  // 件数が増えたときの高さ・折り返し。長いコース名と表示名を混ぜる
  if (scenario === "readiness-many") {
    const longNames = { ...base.courseNames, [course]: "豊中サンプル第一配送センター（午前便・応援あり）" };
    const items = Array.from({ length: 40 }, (_, i) => ({
      kind: i % 3 === 0 ? "shortage" : i % 3 === 1 ? "unconfirmed" : "no_vehicle",
      date: dayFrom(1 + (i % 10)),
      courseId: i % 3 === 2 ? other : course,
      cycleNo: i % 3 === 2 ? 0 : 1,
      driverId: i % 3 === 1 ? driver : null,
      dueDate: dayFrom(i % 10 - 2),
      severity: i % 3 === 0 ? "high" : "medium",
      detail: i % 3 === 0 ? "3人必要・1人配置" : i % 3 === 1 ? "本人未確認" : "車両が未割当",
    }));
    return { ...base, courseNames: longNames, items };
  }
  if (scenario !== "readiness") return { ...base, items: [] };
  return { ...base, items: [
    // 期限を過ぎたもの（当日まで残っている＝赤で出る）
    { kind: "shortage", date: dayFrom(1), courseId: course, cycleNo: 1, driverId: null, dueDate: dayFrom(-2), severity: "high", detail: "2人必要・0人配置" },
    { kind: "unconfirmed", date: dayFrom(1), courseId: null, cycleNo: null, driverId: driver, dueDate: dayFrom(-1), severity: "medium", detail: "本人未確認" },
    { kind: "unavailable", date: dayFrom(2), courseId: null, cycleNo: null, driverId: driver2, dueDate: dayFrom(0), severity: "high", detail: "本人が対応不可" },
    { kind: "source_mismatch", date: dayFrom(3), courseId: course, cycleNo: 2, driverId: driver, dueDate: dayFrom(0), severity: "high", detail: "原本にあって未配置 1人・原本に無い配置 1人" },
    { kind: "stale_confirmation", date: dayFrom(3), courseId: null, cycleNo: null, driverId: driver2, dueDate: dayFrom(1), severity: "high", detail: "確認後に予定が変わった" },
    { kind: "undecided", date: dayFrom(4), courseId: other, cycleNo: 0, driverId: null, dueDate: dayFrom(1), severity: "high", detail: "必要人数が未確定" },
    { kind: "no_vehicle", date: dayFrom(4), courseId: course, cycleNo: 1, driverId: driver, dueDate: dayFrom(3), severity: "medium", detail: "車両が未割当" },
    // 枠そのものの設定漏れ（日付を持たない）
    { kind: "baseline_missing", date: null, courseId: other, cycleNo: 0, driverId: null, dueDate: null, severity: "medium", detail: "必要人数の基準が未設定" },
  ] };
}

export const shiftsFixture: PreviewFixture<ShiftsFixtureState> = {
  id: "shifts", title: "シフト・シフトメモ", pathname: "/admin/shifts",
  scenarios: {
    "memo-dispatch": { label: "配車担当の共有メモ", description: "共有メモの編集可・正式シフトの編集不可" },
    unavailability: { label: "車の使えない期間", description: "空き・貸出・故障・整備・終わり未定と、配車中の車の登録" },
    "spot-jobs": { label: "単発案件", description: "シフト表から単発案件を追加・編集し、車両も入れる" },
    "spot-jobs-error": { label: "単発案件の保存失敗", description: "最初の保存に失敗し、次で成功" },
    "unavailability-error": { label: "使えない期間の保存失敗", description: "最初の保存に失敗し、次で成功" },
    "vehicle-timeline": { label: "時間帯別の配車", description: "シフトと車両貸出を半月表・時間帯で編集" },
    "external-vehicles": { label: "他社車両・休", description: "便別の車両と出力" },
    "day-vehicle": { label: "1日の共通車両", description: "先頭コース未設定・別コースに1台・明示した乗り替え" },
    "autosave-slow": { label: "シフト保存中", description: "8秒待つ保存でツールバーと状態表示を確認" },
    "settings-loading": { label: "設定だけ読み込み中", description: "シフト提出の設定を開く" },
    "course-add": { label: "日報の追加反映", description: "承認前後の本人シフト" },
    finalization: { label: "午前3時の確定", description: "確定したセルだけグレー" }, correction: { label: "確定と修正", description: "承認済みと過去のシフトの確定解除" }, "period-roster": { label: "過去の所属", description: "8月は終了者（担当解除済）を表示、9月開始の人は非表示" },  "memo-read": { label: "メモ画像の読み取り", description: "読み取り中・中止・未設定・休みとの重なりを確認" }, "plate-overlap": { label: "警告の重なり", description: "オイル/使用不可と日付・固定列の縦横スクロール" }, "memo-colors": { label: "メモの稼働日数・色", description: "同日の重複配置と曜日・日付の色、コンパクト出力" }, normal: { label: "通常", description: "個人・共有メモを切り替え" }, empty: { label: "未設定", description: "ドライバー・配置なし" }, "long-name": { label: "長い名前", description: "長い名前の配置" }, large: { label: "多数", description: "48人の名簿" }, transfer: { label: "メモ受け渡し", description: "自作枠・未登録の名前札・別コースへの反映" }, conflict: { label: "同時変更", description: "セル編集とメモ反映の両方で後勝ちを止める" }, "shared-live": { label: "2タブ共同", description: "別タブとの参加・更新を試す" }, "shared-missed": { label: "通知なしの2タブ", description: "通知を止めて定期取得で復旧" }, "shared-slow": { label: "遅い保存", description: "保存中の追加編集を保持" }, "shared-lost-response": { label: "保存応答の喪失", description: "保存済み正本を再取得して照合" }, "shared-peers": { label: "共同編集者", description: "共有メモの参加者表示" }, "shared-disjoint": { label: "別の箇所", description: "他の人の変更も残す" }, "shared-conflict": { label: "共有メモ競合", description: "同じ箇所の変更を検出" }, "shared-permission": { label: "共有メモの編集権限なし", description: "入力後に編集権限エラーを確認" }, "shared-save-error": { label: "共有メモ保存失敗", description: "保存失敗から再試行" }, "save-error": { label: "反映失敗", description: "最初の反映で失敗し、再確認後に成功" }, unmapped: { label: "名前の対応", description: "未登録の名前札はメモだけに残し、任意で登録ドライバーへ合わせる" }, readiness: { label: "未解決あり", description: "不足・未確認・原本不一致・期限切れの一覧" }, "readiness-light": { label: "未解決（期限内）", description: "期限切れなし・基準未設定だけの状態" }, "readiness-many": { label: "未解決が多数", description: "40件・長いコース名で高さと折り返しを見る" } },
  createState: ({ scenario, driver, role }) => {
    if (scenario === "memo-dispatch" && role === "admin") {
      driver.name = "サンプル配車担当";
      driver.role = "CUSTOM_DISPATCH";
      driver.capabilities = ["can_view_shifts", "can_dispatch", "can_edit_shift_memos", "can_view_members", "can_view_vehicles"];
    }
    // 本番利用者の保存キーには触れない。シナリオを開くたびに架空メモを初期化する。
    if (typeof localStorage !== "undefined") {
      const key = `hakotora_personal_shift_memo_v1:${driver.id}`;
      localStorage.removeItem(key);
      localStorage.removeItem(`${key}:before-import`);
      if (scenario === "memo-dispatch" && role === "admin") {
        const sample = { version: 1, lanes: [], assignments: {}, extraPeople: ["応援"], hiddenPeople: { "custom:応援": true } };
        localStorage.setItem(key, JSON.stringify(sample));
      }
      if (scenario === "transfer") localStorage.setItem(key, JSON.stringify({
        version: 1,
        lanes: [{ id: "preview-custom-lane", routeId: id(101), name: "吹田サンプル", color: "#fbbf24", activeWeekdays: [0, 1, 2, 3, 4, 5, 6], requiredCount: 2, custom: true, reflectCourseId: id(102) }],
        laneOrder: ["preview-custom-lane"], hiddenLaneIds: [], routeOrder: [], hiddenRouteIds: [],
        assignments: { "preview-custom-lane|2026-09-30": [
          { placementId: "preview-1", personKey: `driver:${id(1)}`, driverId: id(1), name: "佐藤" },
          { placementId: "preview-2", personKey: "custom:応援（仮）", name: "応援（仮）" },
        ] },
        extraPeople: ["応援（仮）"], notes: { "2026-09-30": "架空の受領メモ" }, dayOverrides: {}, requiredCountOverrides: {},
        widths: { day: 76, lane: 190, detail: 330 },
      }));
    }
    const state = createData(scenario);
    if (["memo-colors","memo-read"].includes(scenario)) {
      const today = new Date();const year = today.getFullYear(), month = today.getMonth();
      const firstDay = today.getDate() <= 15 ? 1 : 16;
      const endDay = firstDay === 1 ? 15 : new Date(year,month+1,0).getDate();
      const dates = Array.from({length:endDay-firstDay+1},(_,i) => `${year}-${String(month+1).padStart(2,"0")}-${String(firstDay+i).padStart(2,"0")}`);
      const lanes = [{id:`base-${id(101)}-1`,routeId:id(101),name:"C1",color:"#fbbf24",activeWeekdays:[1,2,3,4,5,6],requiredCount:2,custom:false},
        {id:`base-${id(101)}-2`,routeId:id(101),name:"C2",color:"#fbbf24",activeWeekdays:[1,2,3,4,5,6],requiredCount:1,custom:false},
        {id:`base-${id(102)}`,routeId:id(102),name:"吹田サンプル",color:"#38bdf8",activeWeekdays:[1,2,3,4,5,6],requiredCount:2,custom:false}];
      const assignments: Record<string,unknown[]> = {};
      for (const [index,date] of dates.entries()) for(const [li,lane] of lanes.entries()) {
        if(new Date(`${date}T12:00:00`).getDay()===0) continue;
        const di = li < 2 ? index%2 : (index%3)+2;
        assignments[`${lane.id}|${date}`]=[{placementId:`sample-${index}-${li}`,personKey:`driver:${id(di+1)}`,driverId:id(di+1),name:names[di]}];
      }
      const board={version:1,lanes,laneOrder:lanes.map(l=>l.id),assignments,notes:{},extraPeople:["応援（仮）"],hiddenPeople:{[`driver:${id(5)}`]:true},hiddenLaneIds:[],hiddenRouteIds:[],routeOrder:[],backgroundColors:{"weekday:1":"yellow","weekday:5":"sky",[`date:${dates[3]}`]:"rose"}};
      state.sharedBoard=board;
      localStorage.setItem(`hakotora_personal_shift_memo_v1:${driver.id}`,JSON.stringify(board));
    }
    return state;
  },
  onReset: ({ scenario, driver }) => {
    if (isReportFlow(scenario)) resetReportFlow();
    sessionStorage.removeItem(`hakotora_shared_shift_memo_draft_v1:${driver.id}`);
    if (["shared-live", "shared-missed"].includes(scenario)) localStorage.removeItem(LIVE_BOARD_KEY);
  },
  isPending: (_state, { path }, { scenario }) => scenario === "settings-loading" && ["/api/admin/shift-deadlines", "/api/admin/shift-slots", "/api/admin/shifts/readiness-settings", "/api/admin/shifts/requirements"].includes(path),
  read(state, request, { driver, scenario }) {
    const { path, params } = request;
    const flow = readReportFlow(request, scenario); if (flow !== undefined) return flow;
    if (path === "/api/admin/shifts/corrections/history") return { rows: state.history.filter(r => r.driverId === params.get("driverId") && r.date === params.get("date")).slice().reverse() };
    if (path === "/api/admin/shifts/corrections") return { sessions: state.correctionSessions.map(item => ({ ...item })), finalized: state.approvedReports.map(item => ({ ...item })) };
    if (path === "/api/admin/shifts/memo/board") {
      if (["shared-live", "shared-missed"].includes(scenario)) {
        const live = loadLiveBoard();
        if (live) { state.sharedBoard = live.board; state.sharedRevision = live.revision; }
      }
      return { board: state.sharedBoard, revision: state.sharedRevision, canEdit: driver.capabilities.includes("can_edit_shift_memos") };
    }
    if (path === UNAVAILABILITY_PATH) return readUnavailability(state);
    if (path === "/api/admin/invoice-addresses") return { addresses: [] };
    if (path === "/api/admin/shifts/vehicle") return { companies: scenario === "empty" ? [] : ["サンプル物流", "見本運送"] };
    if (path === "/api/admin/shifts/pending-changes") return { enabled: false, changes: [], canSend: false };
    if (path === "/api/admin/shifts/readiness") return readinessResponse(state, scenario);
    // 提出締切・便（時間帯）タブ。fixture が無いと「プレビュー対象外」になり、
    // 未保存確認などの動作をこの画面で確認できない
    if (path === "/api/admin/shift-deadlines") {
      return { rules: state.deadlineRules, drivers: state.drivers.map(d => ({ id: d.id, name: d.name, display_name: d.display_name })) };
    }
    if (path === "/api/admin/shift-slots") {
      return { slots: state.timeSlots, drivers: state.drivers.map(d => ({ id: d.id, name: d.name, display_name: d.display_name })) };
    }
    if (path === "/api/admin/shifts/readiness-settings") {
      return { settings: state.readinessSettings, defaults: { staffingDueDays: 3, confirmationDueDays: 2, dispatchDueDays: 1, horizonDays: 14 } };
    }
    if (path === "/api/admin/shifts/requirements") {
      if (scenario === "empty") return { baselines: [], requirements: [], unavailable: true };
      return { baselines: state.baselines, requirements: state.requirements, unavailable: false };
    }
    if (path === SPOT_JOBS_PATH) return {
      jobs: state.spot.jobs.filter(job => job.jobDate >= params.get("start")! && job.jobDate <= params.get("end")!).map(job => ({ ...job })),
      drivers: [...state.drivers.map(d => ({ id: d.id, name: d.display_name || d.name, isGuest: false })), ...state.spot.guests ?? []],
      vehicles: state.vehicles.map(v => ({ ...v })),
    };
    if (path !== "/api/admin/shifts") return undefined;
    const start = params.get("start")!, end = params.get("end")!;
    if (start && end) {
      const assignments: Record<string, unknown[]> = {};
      const lanes = state.courses.flatMap(course => (course.uses_cycles ? [1, 2] : [0]).map(cycle => ({ id: `base-${course.id}${cycle ? `-${cycle}` : ""}`, routeId: course.id, name: cycle ? `C${cycle}` : course.name, color: course.color, activeWeekdays: [0, 1, 2, 3, 4, 5, 6], requiredCount: 2, custom: false })));
      for (let date = new Date(`${start}T12:00:00Z`); date.toISOString().slice(0, 10) <= end; date.setUTCDate(date.getUTCDate() + 1)) {
        const day = date.toISOString().slice(0, 10);
        if (state.seeded.has(day)) continue;
        state.seeded.add(day);
        if (scenario === "empty" || (scenario === "period-roster" && day.slice(0, 7) !== "2026-08")) continue;
        for (const lane of lanes) {
          const cycle = lane.id.endsWith("-2") ? 2 : lane.id.endsWith("-1") ? 1 : 0;
          const chosen = lane.routeId === state.courses[0].id ? state.drivers.slice(0, 2) : state.drivers.slice(3, 4);
          assignments[`${lane.id}|${day}`] = chosen.map(person => ({ placementId: `${lane.id}-${day}-${person.id}`, personKey: person.id, driverId: person.id, name: person.display_name || person.name }));
          const assignedDriverId = scenario === "day-vehicle" || lane.routeId === state.courses[0].id ? state.drivers[2].id : state.drivers[3].id;
          // 通常シナリオの初日は片便だけ。全便追加と出力の C1 表示を確認できるようにする。
          if (lane.routeId === state.courses[0].id && cycle === 2 && ((scenario === "normal" && day === start) || scenario === "period-roster")) continue;
          // 車両は日付とレーンで回して、4色のプレートが一覧に混ざるようにする
          let vehicle = state.vehicles.length
            ? state.vehicles[(date.getUTCDate() + lanes.indexOf(lane)) % Math.min(4, state.vehicles.length)]
            : null;
          if (scenario === "day-vehicle") {
            const ridingChange = date.getUTCDate() % 2 === 0;
            vehicle = lane.routeId === state.courses[0].id ? (ridingChange ? state.vehicles[1] : null) : state.vehicles[0];
          }
          const sample = scenario === "external-vehicles";
          const external = sample && cycle === 2;
          state.shifts.push({ id: `${day}-${lane.id}`, shift_date: day, course_id: lane.routeId, cycle_no: cycle, slot: 1,
            driver_id: assignedDriverId, vehicle_id: external || (sample && cycle === 1) ? null : vehicle?.id ?? null,
            uses_external_vehicle: external, external_vehicle_company: external && day === start ? "見本運送" : null,
            external_vehicle_number: external && day === start ? "京都 481 り 12-34" : external && date.getUTCDate() % 4 === 1 ? "56-78" : null });
        }
      }
      if (scenario === "unmapped") assignments[`${lanes[0].id}|${start}`] = [{ placementId: "extra", personKey: "custom:応援", name: "応援" }];
      if (typeof localStorage !== "undefined" && !["transfer", "memo-colors", "memo-read", "memo-dispatch"].includes(scenario)) {
        const key = `hakotora_personal_shift_memo_v1:${driver.id}`;
        const old = JSON.parse(localStorage.getItem(key) ?? "{}");
        localStorage.setItem(key, JSON.stringify({ version: 1, lanes, laneOrder: lanes.map(lane => lane.id), hiddenLaneIds: [], assignments: { ...old.assignments, ...assignments }, extraPeople: [], notes: {} }));
      }
    }
    if (isReportFlow(scenario)) {
      const flow = flowShiftRows(scenario);
      state.shifts = state.shifts.filter(s => !(s.shift_date === flow.date && s.driver_id === FLOW_DRIVER));
      state.shifts.push(...flow.rows);
    }
    const shifts = state.shifts.filter(s => s.shift_date >= start && s.shift_date <= end);
    const assigned = new Set(shifts.map(s => s.driver_id));
    const drivers = scenario === "period-roster" ? state.drivers.filter(d => isMemberInPeriod(d, start, end) || assigned.has(d.id)) : state.drivers;
    const assignedCourses = new Set(shifts.map(s => s.course_id));
    const courses = scenario === "period-roster" ? state.courses.filter(c => !c.archived_at || assignedCourses.has(c.id)) : state.courses;
    return { courses, drivers, shifts, requests: ["memo-colors","memo-read","external-vehicles"].includes(scenario) ? [{ driver_id:id(6),request_date:start,slot_id:null }] : [], slots: [], vehicles: state.vehicles.map(v => ({ ...v })), vehicle_driver_links: [], vehicle_loans: state.loans, recent_assignments: [], driver_leases: state.driverLeases };
  },
  write(state, request, { role, scenario, driver }) {
    if (scenario === "memo-dispatch" && request.path.startsWith("/api/admin/shifts")
      && !["/api/admin/shifts/memo/board", "/api/admin/shifts/vehicle"].includes(request.path)) {
      throw new Error("この操作の権限がありません。");
    }
    const { path, body } = request;
    const flow = writeReportFlow(request, scenario, role); if (flow !== undefined) return flow;
    const record = (driverId: string,date: string,title: string,detail = "") => state.history.push({ id: String(state.revision++), at: new Date().toISOString(), actor: "見本管理者", driverId,date,title,detail });
    const usualCourse = state.courses.find(course => path === `/api/admin/courses/${course.id}`);
    if (usualCourse) {
      if (!driver.capabilities.includes("can_manage_courses")) throw new Error("この操作の権限がありません。");
      usualCourse.max_drivers = Math.max(1, Math.floor(Number(body.max_drivers)) || 1);
      return { course: usualCourse };
    }
    if (path === "/api/admin/shifts/corrections/vehicle") {
      if (role !== "admin") throw new Error("権限がありません");
      const row = state.shifts.find(s => s.id===body.shiftId && s.driver_id===body.driverId && s.shift_date===body.date);
      if (!row || (row.vehicle_id ?? null)!==body.expected || !!row.uses_external_vehicle!==body.expectedExternal) throw new Error("配車が変わりました");
      const label = () => row.uses_external_vehicle ? "他社車両" : state.vehicles.find(v => v.id===row.vehicle_id)?.number_numeric ?? "車両なし";
      const before = label();
      row.vehicle_id = typeof body.vehicleId === "string" ? body.vehicleId : null;
      row.uses_external_vehicle = body.external===true;
      record(row.driver_id!,row.shift_date,"車両を訂正",before+" → "+label());
      return { ok: true };
    }
    if (path === "/api/admin/shifts/corrections") {
      if (role !== "admin") throw new Error("権限がありません");
      if (typeof body.driverId === "string" && typeof body.date === "string") {
        if (state.correctionSessions.some(item => item.driver_id === body.driverId && item.shift_date === body.date)) throw new Error("すでに修正中です");
        const session = { id: `correction-${state.revision++}`, driver_id: body.driverId, shift_date: body.date };
        record(session.driver_id,session.shift_date,"シフト修正を開始");
        state.correctionSessions.push(session); return { id: session.id };
      }
      const session = state.correctionSessions.find(item => item.id === body.id);
      if (!session) throw new Error("修正が見つかりません");
      record(session.driver_id,session.shift_date,"シフト修正を完了");
      state.correctionSessions = state.correctionSessions.filter(item => item.id !== body.id);
      return { ok: true };
    }
    const spot = writeSpotJobs(state.spot, path, request.method, body, driver.capabilities);
    if (spot) return spot;
    if (path === UNAVAILABILITY_PATH) {
      const caps = driver.capabilities;
      if (!caps.includes("can_dispatch") && !caps.includes("can_manage_vehicles")) throw new Error("この操作の権限がありません。");
      const used = (inRange: (date: string) => boolean) => state.shifts.filter(s => s.vehicle_id === body.vehicleId && s.driver_id && inRange(s.shift_date));
      const spotUsed = (inRange: (date: string) => boolean) => state.spot.jobs.filter(job => job.status !== "cancelled" && inRange(job.jobDate))
        .flatMap(job => job.members.filter(m => m.vehicleId === body.vehicleId).map(m => ({ job, m })));
      return writeUnavailability(state, body, { canDetach: caps.includes("can_dispatch"),
        conflicts: inRange => [...used(inRange).map(s => ({ date: s.shift_date, driverName: state.drivers.find(d => d.id === s.driver_id)?.name ?? "担当なし" })),
          ...spotUsed(inRange).map(({ job, m }) => ({ date: job.jobDate, driverName: state.drivers.find(d => d.id === m.driverId)?.name ?? m.displayName ?? "担当なし" }))].sort((a, b) => a.date.localeCompare(b.date)),
        detach: inRange => {
          used(inRange).forEach(s => { s.vehicle_id = null; });
          spotUsed(inRange).forEach(({ m }) => { m.vehicleId = null; });
        } });
    }
    if (path === "/api/admin/shifts/vehicle") {
      if (role !== "admin") throw new Error("この操作の権限がありません。");
      const { shiftDate, courseId, cycleNo = 0, slot, vehicleId, usesExternalVehicle, expectedVehicleId, hasExpectation } = body as {
        shiftDate: string; courseId: string; cycleNo?: number; slot: number; vehicleId: string | null;
        usesExternalVehicle?: boolean; expectedVehicleId?: string | null; hasExpectation?: boolean;
      };
      const row = state.shifts.find(s => s.shift_date === shiftDate && s.course_id === courseId && s.cycle_no === cycleNo && s.slot === slot);
      if (!row?.driver_id) throw new Error("この枠にドライバーがいません。");
      if (scenario === "conflict" && state.revision === 0 && hasExpectation) {
        state.revision++;
        row.vehicle_id = state.vehicles.find(v => v.id !== expectedVehicleId && v.id !== vehicleId)?.id ?? null;
        row.uses_external_vehicle = false;
      }
      if (hasExpectation && (row.vehicle_id ?? null) !== (expectedVehicleId ?? null)) throw new Error("別の変更が保存されています。最新の状態を確認してください。");
      if ("expectedDriverId" in body && row.driver_id !== body.expectedDriverId) throw new Error("別の変更が保存されています。最新の状態を確認してください。");
      const details = body.externalDetails as { company: string; number: string; driverId: string; shiftId: string; expectedCompany: string | null; expectedNumber: string | null } | undefined;
      if (details && (!row.uses_external_vehicle || row.id !== details.shiftId || row.driver_id !== details.driverId ||
        (row.external_vehicle_company ?? null) !== details.expectedCompany || (row.external_vehicle_number ?? null) !== details.expectedNumber)) {
        throw new Error("別の変更が保存されています。最新の状態を確認してください。");
      }
      if (details || !usesExternalVehicle) {
        row.external_vehicle_company = details?.company.trim() || null;
        row.external_vehicle_number = details?.number.trim() || null;
      }
      row.vehicle_id = vehicleId;
      row.uses_external_vehicle = usesExternalVehicle === true;
      const result = { shift: { ...row } };
      if (scenario === "autosave-slow") return new Promise(resolve => setTimeout(() => resolve(result), 8000));
      return result;
    }
    if (path === "/api/admin/shifts/memo/read") {
      if (role !== "admin") throw new Error("この操作の権限がありません。");
      const year = Number(body.year), month = Number(body.month);
      if (scenario === "memo-read") {
        let sunday = 17;
        while(new Date(year,month-1,sunday).getDay() !== 0) sunday++;
        return { period: {year,month}, rows: [
          {name:"C1",days:[{day:16,names:["渡辺 直樹"]},{day:sunday,names:["佐藤 翔太"]}]},
          {name:"臨時コース",days:[{day:16,names:["外部スタッフ"]}]},
        ],warnings:[] };
      }
      return { period: { year, month }, rows: [
        { name: "吹田サンプル", days: [{ day: 16, names: ["佐藤 翔太", "応援（仮）"] }, { day: 17, names: ["田中 美咲"] }] },
        { name: "臨時コース", days: [{ day: 16, names: ["外部スタッフ"] }] },
      ], warnings: ["『臨時コース』の読み込み先を確認してください"] };
    }
    if (path === "/api/admin/shifts/memo/board") {
      if (!driver.capabilities.includes("can_edit_shift_memos")) throw new Error("この操作の権限がありません。");
      if (["shared-live", "shared-missed"].includes(scenario)) {
        const live = loadLiveBoard();
        if (live) { state.sharedBoard = live.board; state.sharedRevision = live.revision; }
      }
      const changes = body.changes as BoardChange[];
      if (!Array.isArray(changes) || changes.length === 0) throw new Error("変更内容を確認してください");
      state.sharedBoard ??= body.initialBoard as Record<string, unknown>;
      if (scenario === "shared-permission") throw new Error("Forbidden");
      if (scenario === "shared-save-error" && !state.sharedFailed) {
        state.sharedFailed = true;
        throw new Error("共有メモを保存できませんでした");
      }
      if (scenario === "shared-conflict" && !state.sharedFailed) {
        state.sharedFailed = true;
        const first = changes[0];
        state.sharedBoard = applyBoardChanges(state.sharedBoard, [{ ...first, value: first.field === "notes" ? "他の人のメモ" : first.field === "backgroundColors" ? first.value === "sky" ? "green" : "sky" : [] }]);
        state.sharedRevision++;
      }
      if (scenario === "shared-disjoint" && !state.sharedFailed) {
        state.sharedFailed = true;
        state.sharedBoard = applyBoardChanges(state.sharedBoard, [{ field: "notes", key: "2026-09-25", expected: null, value: "他の担当者のメモ" }]);
        state.sharedRevision++;
      }
      for (const change of changes) {
        const current = change.key === undefined ? state.sharedBoard[change.field] : ((state.sharedBoard[change.field] ?? {}) as Record<string, unknown>)[change.key];
        if (!sameBoardValue(current, change.expected)) throw new Error("同じ箇所を他の人が更新しました。最新の内容を確認してください");
      }
      state.sharedBoard = applyBoardChanges(state.sharedBoard, changes);
      state.sharedRevision++;
      if (["shared-live", "shared-missed"].includes(scenario)) localStorage.setItem(LIVE_BOARD_KEY, JSON.stringify({ board: state.sharedBoard, revision: state.sharedRevision }));
      const result = { revision: state.sharedRevision, board: state.sharedBoard };
      if (scenario === "shared-lost-response" && !state.sharedFailed) {
        state.sharedFailed = true;
        return new Promise((_resolve, reject) => setTimeout(() => reject(new Error("保存の応答を受け取れませんでした")), 1000));
      }
      if (scenario === "shared-slow") return new Promise(resolve => setTimeout(() => resolve(result), 3500));
      return result;
    }
    // シフト表のセル1つの割当。O-3 の競合検知（409）をプレビューでも試せるようにする
    if (path === "/api/admin/shifts") {
      if (role !== "admin") throw new Error("この操作の権限がありません。");
      const { shiftDate, courseId, cycleNo = 0, slot, driverId, expectedDriverId, hasExpectation } = body as {
        shiftDate: string; courseId: string; cycleNo?: number; slot: number;
        driverId: string | null; expectedDriverId?: string | null; hasExpectation?: boolean;
      };
      const same = (row: PreviewShift) => row.shift_date === shiftDate && row.course_id === courseId && row.cycle_no === cycleNo && row.slot === slot;
      const existing = state.shifts.find(same);
      const current = existing?.driver_id ?? null;
      // conflict シナリオでは「他の人が先に変えた」状態を1回だけ作る
      if (scenario === "conflict" && state.revision === 0 && hasExpectation) {
        state.revision++;
        throw new Error("別の変更が保存されています。最新の状態を確認してください。");
      }
      if (hasExpectation && current !== (expectedDriverId ?? null)) {
        throw new Error("別の変更が保存されています。最新の状態を確認してください。");
      }
      if (existing) {
        existing.driver_id = driverId;
        if (!driverId) existing.vehicle_id = null;
      } else {
        state.shifts.push({ id: `cell-${shiftDate}-${courseId}-${cycleNo}-${slot}`, shift_date: shiftDate, course_id: courseId, cycle_no: cycleNo, slot, driver_id: driverId });
      }
      const result = { shift: state.shifts.find(same) };
      if (scenario === "autosave-slow") return new Promise(resolve => setTimeout(() => resolve(result), 8000));
      return result;
    }

    if (path === "/api/admin/shifts/readiness-settings") {
      if (role !== "admin") throw new Error("この操作の権限がありません。");
      const next = body as typeof state.readinessSettings;
      const longest = Math.max(next.staffingDueDays, next.confirmationDueDays, next.dispatchDueDays);
      if (next.horizonDays < longest) throw new Error(`先読みは一番長い期限（${longest}日前）以上にしてください`);
      state.readinessSettings = next;
      return { ok: true, settings: next };
    }
    if (path === "/api/admin/shift-deadlines" || path === "/api/admin/shift-slots") {
      if (role !== "admin") throw new Error("この操作の権限がありません。");
      return { ok: true };
    }
    if (path === "/api/admin/shifts/requirements") {
      if (role !== "admin") throw new Error("この操作の権限がありません。");
      for (const change of (body.requirements ?? []) as { date: string; courseId: string; cycleNo: number; state: string | null; requiredCount: number | null }[]) {
        state.requirements = state.requirements.filter(r => !(r.shift_date === change.date && r.course_id === change.courseId && r.cycle_no === change.cycleNo));
        if (change.state) state.requirements.push({ shift_date: change.date, course_id: change.courseId, cycle_no: change.cycleNo, state: change.state as "working" | "closed" | "undecided", required_count: change.requiredCount, note: "" });
      }
      for (const change of (body.baselines ?? []) as { courseId: string; cycleNo: number; weekday: number; state: string | null; requiredCount: number | null }[]) {
        state.baselines = state.baselines.filter(b => !(b.course_id === change.courseId && b.cycle_no === change.cycleNo && b.weekday === change.weekday));
        if (change.state) state.baselines.push({ course_id: change.courseId, cycle_no: change.cycleNo, weekday: change.weekday, state: change.state as "working" | "closed", required_count: change.requiredCount });
      }
      return { ok: true };
    }
    if (path !== "/api/admin/shifts/memo/reflect") return undefined;
    if (role !== "admin") throw new Error("この操作の権限がありません。");
    const input = { mode: body.mode as ReflectInput["mode"], groups: body.groups as ReflectGroup[] };
    const result = reflectPreview(state, input);
    if (scenario === "memo-read") result.warnings = input.groups.filter(group => group.date.endsWith("-16") && group.driverIds.includes(id(6))).map(group => ({date:group.date,driverId:id(6),courseName:"豊中サンプル",kind:"off" as const}));
    if (body.action === "preview") return result;
    if (scenario === "save-error" && state.revision === 0) { state.revision++; throw new Error("反映できませんでした。入力は残っています。変更内容を確認し直してください。"); }
    if (scenario === "conflict" && state.revision === 0) state.revision++;
    if (body.revision !== reflectPreview(state, input).revision) throw new Error("別の変更が保存されています。変更内容を確認し直してください。");
    for (const change of result.changes) {
      const same = (s: PreviewShift) => s.shift_date === change.date && s.course_id === change.courseId && s.cycle_no === change.cycleNo;
      state.shifts = state.shifts.map(s => same(s) && s.driver_id && change.removeIds.includes(s.driver_id) ? { ...s, driver_id: null, vehicle_id: null } : s);
      for (const driverId of change.addIds) {
        const slot = Math.max(0, ...state.shifts.filter(same).map(s => s.slot)) + 1;
        state.shifts.push({ id: `memo-${state.revision}-${change.date}-${change.courseId}-${change.cycleNo}-${slot}`, shift_date: change.date, course_id: change.courseId, cycle_no: change.cycleNo, slot, driver_id: driverId });
      }
    }
    state.revision++;
    return { ...result, applied: true };
  },
};
