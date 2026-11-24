// 本番 AdminDailyPage / EditReportModal を使う隔離データ。保存先はこのfixtureのメモリだけ。
import type { FixtureRequest } from "@/lib/preview/fixtureStore";
import { createDailyShiftChange, readDailyShiftChange, writeDailyShiftChange } from "./dailyShiftChange";

export const isDailyEdit = (scenario: string) => scenario.startsWith("edit-");
export function createDailyEdit(scenario: string) {
  const data = createDailyShiftChange("multi-course");
  data.driver.name = data.driver.display_name = "見本 花子";
  data.reports = data.reports.slice(0, 1).map(report => ({
    ...report, course_name: "架空の配送コース", approved_at: scenario === "edit-approved" ? `${data.date}T20:00:00+09:00` : null,
    content: [{ unitId: "fictional-parcel", unitName: "ネコ", fields: [
      { fieldKey: "completed", label: "配達", inputType: "INT", groupLabel: null, valueNum: 42, valueText: null },
      { fieldKey: "returned", label: "戻り", inputType: "INT", groupLabel: null, valueNum: 8, valueText: null },
      { fieldKey: "memo", label: "メモ", inputType: "TEXT", groupLabel: null, valueNum: null, valueText: "架空データ" },
      { fieldKey: "checked", label: "確認済み", inputType: "BOOL", groupLabel: null, valueNum: null, valueText: "false" },
    ] }],
  }));
  data.assignments = [{ ...data.assignments[0], courseId: data.reports[0].course_id!, cycleNo: 1, cycleLabel: "C1", courseName: "架空の配送コース" }];
  return { data, failDecision: ["edit-approval-error", "edit-rejection-error"].includes(scenario) };
}
export const readDailyEdit = (state: ReturnType<typeof createDailyEdit>, request: FixtureRequest) => readDailyShiftChange(state.data, request);
export async function writeDailyEdit(state: ReturnType<typeof createDailyEdit>, request: FixtureRequest, scenario: string, role: string) {
  if (role !== "admin") throw new Error("変更する権限がありません。");
  if (scenario === "edit-slow") await new Promise(resolve => setTimeout(resolve, 1800));
  if (request.path.endsWith("/approve") || request.path.endsWith("/reject")) {
    if (state.failDecision) {
      state.failDecision = false;
      throw new Error("通信に失敗しました。もう一度お試しください。");
    }
  }
  const report = state.data.reports.find(report => request.path.endsWith(`/${report.id}`));
  if (request.method === "PUT" && report && request.body.expectedSubmittedAt !== report.submitted_at) throw new Error("日報が変更されています。開き直してください。");
  const result = writeDailyShiftChange(state.data, request);
  if (request.method === "PUT" && report) {
    report.submitted_at = new Date(Date.parse(report.submitted_at!) + 1000).toISOString();
    if (typeof request.body.report_date === "string") report.report_date = state.data.date = request.body.report_date;
    report.rejected_at = null;
  }
  return result;
}
