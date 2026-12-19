import { isDailyEdit, createDailyEdit, readDailyEdit, writeDailyEdit } from "./dailyEdit";
import { isReportFlow, readReportFlow, writeReportFlow, resetReportFlow, flowShiftRows, FLOW_DRIVER } from "./reportLifecycle";
import type { PreviewFixture } from "@/lib/preview/fixtureStore";
import { createDailyShiftChange, readDailyShiftChange, writeDailyShiftChange } from "./dailyShiftChange";
import { readDailyAttachments } from "./dailyAttachments";
const names = ["紐付け車両", "報告した車両", "原本の確認済み", "OCR未確認", "番号なし", "他社からの貸与"];
const today = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
type State = { courseRequest: "pending" | "approved" | "rejected" | null; unlocks: Set<string>; edit: ReturnType<typeof createDailyEdit> | null; empty: boolean; shiftChange: ReturnType<typeof createDailyShiftChange> | null };
export const dailyFixture: PreviewFixture<State> = {
  id: "daily", title: "日報", pathname: "/admin/daily",
  scenarios: {
    "edit-pending": { label: "日報編集・未承認", description: "保存・破棄・承認の違いを確認" },
    "edit-approved": { label: "日報編集・承認済み", description: "変更を保存して再承認" },
    "edit-approval-error": { label: "日報編集・承認失敗", description: "保存後の承認だけ初回失敗。承認のみ再試行" },
    "edit-rejection-error": { label: "日報編集・却下失敗", description: "保存後の却下だけ初回失敗" },
    "edit-slow": { label: "日報編集・保存待ち", description: "保存と承認を各1.8秒待機" },
    "course-add": { label: "コース追加から承認", description: "日報入力・シフト表と架空データを共有" },
    "course-request": { label: "追加申請", description: "シフトに無いコース・便を日報の行で承認・却下" },
    correction: { label: "修正・再承認", description: "確定解除した日報を再承認" },
    finalization: { label: "午前3時の確定", description: "承認済みから確定へ進める" },
    normal: { label: "通常", description: "日報の車両番号" },
    "proxy-loading": { label: "代理入力の読み込み中" },
    unsubmitted: { label: "未提出・代理入力", description: "シフトがあり日報は未提出" },
    mismatch: { label: "シフトと不一致", description: "シフト外のコースを提出した状態" },
    "legacy-whole": { label: "旧全体日報", description: "C1・C2の予定と旧全体日報1件を照合" },
    "duplicate-report": { label: "重複提出", description: "同じ便の日報が複数ある状態" },
    "cycle-added": { label: "C2を追加", description: "承認済みC1を保持し、追加したC2だけ代理入力" },
    attachments: { label: "返却場所・写真", description: "場所と写真を開いて確認する" },
    "attachments-error": { label: "返却場所・写真の読み込み失敗", description: "日報の確認と承認は続けられる" },
    "multi-course": { label: "複数コース・C1/C2", description: "同じ車両とメーターで3件の実績を提出" },
    "different-readings": { label: "別のメーター値", description: "同日の異なる読取値を保持" },
    "different-vehicles": { label: "途中で乗換え", description: "車両ごとにメーターを表示" },
    "shift-changed": { label: "シフト変更後", description: "解除分は履歴から確認" },
    "vehicle-number": { label: "車両未紐付け", description: "紐付け・報告値・確認済み原本・未確認OCR・未登録・貸与車" },
    "long-name": { label: "長い名前", description: "長いドライバー名とコース名" },
    large: { label: "多数のコース", description: "1人の日報に多数のコース" },
    empty: { label: "提出なし", description: "日報が無い場合" },
    "approved-order": { label: "承認順", description: "すべてタブで日付順と承認順を切り替える" },
  },
  createState: ({ scenario }) => ({ courseRequest: scenario === "course-request" ? "pending" : null, unlocks: new Set<string>(), edit: isDailyEdit(scenario) ? createDailyEdit(scenario) : null, empty: scenario === "empty", shiftChange: scenario === "proxy-loading" ? createDailyShiftChange("unsubmitted") : ["unsubmitted", "mismatch", "legacy-whole", "duplicate-report", "cycle-added", "shift-changed", "attachments", "attachments-error", "multi-course", "different-readings", "different-vehicles", "long-name", "large"].includes(scenario) ? createDailyShiftChange(scenario) : null }),
  onReset: () => resetReportFlow(),
  isPending: (_state, { path }, { scenario }) => scenario === "proxy-loading" && path === "/api/admin/daily/report-form",
  write(state, request, { scenario, role }) {
    if (request.path === "/api/admin/daily/report-unlocks") {
      if (role === "viewer") throw new Error("権限がありません");
      const { driverId, date } = request.body as { driverId: string; date: string };
      if (request.method === "POST") state.unlocks.add(`${date}:${driverId}`); else state.unlocks.delete(`${date}:${driverId}`);
      return { ok: true, notified: request.method === "POST" };
    }
    if (state.courseRequest && (request.path === "/api/admin/daily/approve" || request.path === "/api/admin/daily/reject")) {
      if (role === "viewer") throw new Error("権限がありません");
      const body = request.body as { requestIds?: string[]; expectedRevision?: string };
      if (state.courseRequest === "pending" && (body.expectedRevision !== "rev-1" || body.requestIds?.join() !== "req-1,req-2")) throw new Error("追加申請の内容を確認してから承認・却下してください");
      if (state.courseRequest === "pending") state.courseRequest = request.path.endsWith("approve") ? "approved" : "rejected";
      return { ok: true };
    }
    if (state.edit) return writeDailyEdit(state.edit, request, scenario, role);
    const flow = writeReportFlow(request, scenario, role); if (flow !== undefined) return flow;
    if (state.shiftChange) return writeDailyShiftChange(state.shiftChange, request);
    return undefined;
  },
  read(state, request, { scenario }) {
    if (request.path === "/api/admin/daily/report-unlocks") return { unlocks: [...state.unlocks].map(key => ({ date: key.slice(0, 10), driverId: key.slice(11) })) };
    const day = state.shiftChange ?? state.edit?.data;
    const attachments = readDailyAttachments(request, scenario, day?.date ?? today(), day?.driver.id ?? "");
    if (attachments !== undefined) return attachments;
    if (state.edit) {
      if (request.path === "/api/admin/daily/course-requests") return { days: [] };
      return readDailyEdit(state.edit, request);
    }
    const flow = readReportFlow(request, scenario); if (flow !== undefined) return flow;
    if (request.path === "/api/admin/daily/course-requests") return { days: state.courseRequest === "pending" ? [courseRequestDay(names[0])] : [] };
    if (state.shiftChange) return readDailyShiftChange(state.shiftChange, request);
    const { path } = request;
    if (path === "/api/admin/badges") return { dailyUnread: 0, otherUnread: 0 };
    if (path === "/api/admin/daily/all") return { groups: scenario === "approved-order" ? approvedOrderGroups() : [] };
    if (path.startsWith("/api/admin/daily/day-summary-range")) {
      if (state.empty) return { drivers: [], days: [] };
      const date = today();
      const drivers = names.map((name, i) => ({ id: `driver-${i}`, name, display_name: name, status: "active" }));
      return { drivers, days: [{ date, shiftDriverIds: drivers.map(driver => driver.id), shiftAssignmentsByDriver: Object.fromEntries(drivers.map(driver => [driver.id, [{ courseId: "fictional-normal", courseName: "架空コース", courseColor: "#10b981", cycleNo: 0 }]])), reportsByDriver: Object.fromEntries(drivers.map((driver, i) => [driver.id, [{
        id: `report-${i}`, driver_id: driver.id, report_date: date, course_id: "fictional-normal", course_name: "架空コース", course_color: "#10b981", carrier: "YAMATO", submitted_at: `${date}T10:00:00+09:00`, approved_at: state.courseRequest === "approved" && i === 0 ? `${date}T12:00:00+09:00` : null, rejected_at: null,
        vehicle_id: [0, 5].includes(i) ? i === 5 ? "borrowed" : "linked" : null, meter_value: 145545,
        vehicle_plate: [0, 5].includes(i) ? { id: i === 5 ? "borrowed" : "linked", number_prefix: "京都", number_class: "480", number_hiragana: "り", number_numeric: i === 5 ? "7890" : "1234" } : null,
        content: i === 1 ? [{ unitId: "number", unitName: "報告", fields: [{ fieldKey: "vehicle_number", label: "車両番号", inputType: "TEXT", groupLabel: null, valueNum: null, valueText: "大阪 480 れ 45-67" }] }] : [],
        vehicle_number_evidence: [2, 3].includes(i) ? { number: i === 2 ? "京都 480 り 56-78" : "京都 480 り 67-89", source: i === 2 ? "confirmed_image" : "ocr" } : null,
      }]])) }] };
    }
    return undefined;
  },
};

const parcel = (completed: number, returned: number) => ({ unitId: "parcel", unitName: "宅急便", fields: [
  { fieldKey: "completed", label: "完了個数", inputType: "INT", groupLabel: null, valueNum: completed, valueText: null },
  { fieldKey: "returned", label: "持戻個数", inputType: "INT", groupLabel: null, valueNum: returned, valueText: null },
] });
/** 架空の追加申請。1人目の今日の日報に、シフトに無いコースを2つ足した状態 */
function courseRequestDay(driverName: string) {
  return { driverId: "driver-0", driverName, date: today(), revision: "rev-1",
    reports: [{ id: "report-0", courseName: "架空コース", courseColor: "#10b981", cycleNo: 0, content: [], approved: false }],
    requests: [
      { id: "req-1", courseName: "架空の追加コース", courseColor: "#f59e0b", cycleNo: 0, content: [parcel(55, 13)] },
      { id: "req-2", courseName: "架空の夜間コース", courseColor: "#6366f1", cycleNo: 0, content: [parcel(40, 1)] },
    ] };
}

/** 架空の承認履歴。古い日の日報を後から承認した行と、未承認の行を混ぜる */
function approvedOrderGroups() {
  const shift = (days: number) => new Date(Date.now() + 9 * 3600_000 - days * 86400_000).toISOString().slice(0, 10);
  const at = (days: number, time: string) => `${shift(days)}T${time}:00+09:00`;
  const rows: [number, number, string | null][] = [
    [1, 0, at(0, "09:12")], [1, 1, at(1, "18:40")], [1, 2, null],
    [2, 3, at(2, "17:05")], [2, 4, at(0, "10:31")],
    [5, 5, at(0, "08:47")], [5, 0, at(4, "19:20")],
  ];
  const byDate = new Map<string, { driver: { id: string; name: string; display_name: string }; report: Record<string, unknown> }[]>();
  rows.forEach(([days, driverIndex, approvedAt], i) => {
    const date = shift(days);
    const driver = { id: `driver-${driverIndex}`, name: names[driverIndex], display_name: names[driverIndex] };
    byDate.set(date, [...(byDate.get(date) ?? []), { driver, report: {
      id: `approved-${i}`, driver_id: driver.id, report_date: date, course_id: "fictional-normal", course_name: "架空コース", course_color: "#10b981",
      carrier: "YAMATO", submitted_at: `${date}T16:30:00+09:00`, approved_at: approvedAt, rejected_at: null, vehicle_id: null, meter_value: 145000 + i * 80,
      content: [parcel(60 + i, i)],
    } }]);
  });
  return [...byDate].map(([date, entries]) => ({ date, entries, assignmentsByDriver: Object.fromEntries(entries.map(entry => [entry.driver.id, [{ courseId: "fictional-normal", courseName: "架空コース", courseColor: "#10b981", cycleNo: 0 }]])) }));
}
