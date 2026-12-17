// 本番コース管理ページの隔離プレビュー。単価・請求先は架空値だけを使う。
import type { PreviewFixture } from "@/lib/preview/fixtureStore";
import type { CourseGroup } from "@/lib/courseGroups";
import type { CourseRatePreviewData } from "@/lib/components/CourseRateEditor";

type Course = {
  id: string; name: string; color: string; sort_order: number; carrier_id: string; group_id?: string | null;
  summary_title: string | null; daily_lease: number; max_drivers: number;
  uses_cycles: boolean; course_cycles: { cycle_no: number; label: string; active: boolean; max_drivers: number }[];
};
type Selection = { cycleNo: number; unitId: string; fieldKey: string };
type State = { groups: CourseGroup[]; courses: Course[]; billing: Record<string, CourseRatePreviewData>; reportFields: Record<string, Selection[]>; scenario: string };
const reportUnits = [{ id: "unit-delivery", name: "サンプル配送", fields: [
  ...["午前", "午後", "4便"].flatMap((groupLabel, i) => ["持出", "完了"].map((label, j) => ({
    fieldKey: `${["am", "pm", "four"][i]}_${j ? "completed" : "mochidashi"}`, label, groupLabel, inputType: "INT",
  }))),
] }];
const carrierId = "preview-carrier";
const groupedCourses: Course[] = [["北センター", "#f59e0b", "group-ec"], ["中央センター", "#2563eb", "group-ec"], ["東センター", "#16a34a", "group-retail"], ["南センター", "#db2777", null]].map(([name, color, group_id], index) => ({
  id: `preview-grouped-${index}`, name: name!, color: color!, sort_order: index, carrier_id: carrierId, group_id, summary_title: null, daily_lease: 0, max_drivers: 2, uses_cycles: false, course_cycles: [],
}));
const units: CourseRatePreviewData["units"] = [{ id: "unit-parcel", name: "宅急便", code: "PARCEL", billing_type: "PER_PIECE" }];
const blankBilling = (courseName: string): CourseRatePreviewData => ({
  courseName, carrierId, units, unitRates: [],
  fixed: { fixed_revenue: 0, fixed_profit: 0, fixed_payout: 0 },
  revenueRateMode: "PER_PIECE", payoutRateMode: "PER_PIECE",
});

export const coursesFixture: PreviewFixture<State> = {
  id: "courses", title: "コース管理", pathname: "/admin/courses",
  scenarios: {
    "no-pricing": { label: "単価権限なし", description: "コースの編集権限があり、売上と利益の権限がない状態" },
    "cycle-fields": { label: "便と日報項目", description: "C1を午前、C2を午後に設定し、4便は別コースにする" },
    "save-error": { label: "保存失敗", description: "設定の入力を残して再試行する" },
    groups: { label: "区分あり", description: "ECとリテールに分けたコースを、見出し・絞り込み・編集で確認する" },
    normal: { label: "通常", description: "コース作成と単価設定を操作する" },
    empty: { label: "0件", description: "コースがない状態から作成する" },
    "long-name": { label: "長い名前", description: "長いコース名で表示を確認する" },
  },
  createState: ({ scenario, driver }) => {
    if (scenario === "no-pricing") driver.capabilities = driver.capabilities.filter(cap => cap !== "can_view_sales" && cap !== "can_view_profit");
    return {
    groups: scenario === "groups" ? [{ id: "group-ec", carrier_id: carrierId, name: "EC" }, { id: "group-retail", carrier_id: carrierId, name: "リテール" }]
      : scenario === "long-name" ? [{ id: "group-ec", carrier_id: carrierId, name: "宅急便以外の大型荷物と時間指定をまとめて扱うとても長い区分" }] : [],
    courses: scenario === "empty" ? [] : scenario === "groups" ? groupedCourses.map((course) => ({ ...course })) : [{
      id: "preview-course-1", name: scenario === "long-name" ? "西大阪集配センター・午前午後混合配送コース" : "豊中",
      color: "#fbbf24", sort_order: 0, carrier_id: carrierId, group_id: scenario === "long-name" ? "group-ec" : null,
      summary_title: "豊中", daily_lease: 0, max_drivers: 2, uses_cycles: scenario === "cycle-fields" || scenario === "save-error", course_cycles: scenario === "cycle-fields" || scenario === "save-error" ? [
        { cycle_no: 1, label: "C1", active: true, max_drivers: 1 }, { cycle_no: 2, label: "C2", active: true, max_drivers: 1 },
      ] : [],
    }, ...(scenario === "cycle-fields" ? [{ id: "preview-four", name: "4便サンプル", color: "#94a3b8", sort_order: 1, carrier_id: carrierId,
      summary_title: "4便", daily_lease: 0, max_drivers: 1, uses_cycles: false, course_cycles: [] }] : [])],
    billing: {}, reportFields: {
      "preview-course-1": scenario === "cycle-fields" ? [
        { cycleNo: 1, unitId: "unit-delivery", fieldKey: "am_mochidashi" },
        { cycleNo: 1, unitId: "unit-delivery", fieldKey: "am_completed" },
        { cycleNo: 2, unitId: "unit-delivery", fieldKey: "pm_mochidashi" },
        { cycleNo: 2, unitId: "unit-delivery", fieldKey: "pm_completed" },
      ] : [],
    }, scenario,
  };
  },
  read: (state, { path, params }) => {
    if (path === "/api/admin/courses") return { courses: state.courses.map((course) => ({ ...course, group_name: state.groups.find((group) => group.id === course.group_id)?.name ?? null })), groups: state.groups };
    if (path === "/api/admin/users") return { drivers: [] };
    if (path === "/api/admin/invoice-addresses") return { addresses: [] };
    if (path === "/api/admin/carriers") return { carriers: [{ id: carrierId, name: "サンプル配送", code: "SAMPLE" }] };
    if (path === "/api/admin/shift-slots") return { slots: [] };
    if (path === "/api/admin/course-report-fields") {
      const course = state.courses.find(c => c.id === params.get("course_id"));
      return { usesCycles: course?.uses_cycles ?? false, cycles: (course?.course_cycles ?? []).map(c => ({ cycleNo: c.cycle_no, label: c.label })),
        units: reportUnits, selected: state.reportFields[course?.id ?? ""] ?? [] };
    }
    if (path === "/api/admin/course-billing") {
      if (state.scenario === "no-pricing") throw new Error("権限がありません");
      const course = state.courses.find((item) => item.id === params.get("course_id"));
      return state.billing[course?.id ?? ""] ?? blankBilling(course?.name ?? "新規コース");
    }
    return undefined;
  },
  write: (state, { path, method, body, params }, { role }) => {
    if (role !== "admin") throw new Error("この操作の権限がありません");
    if (path === "/api/admin/course-groups" && method === "POST") {
      const name = String(body.name ?? "").trim();
      if (state.groups.some((group) => group.name === name && group.id !== body.id)) throw new Error("同じ名前の区分があります");
      const id = String(body.id ?? `group-${Date.now()}`);
      const current = state.groups.find((group) => group.id === id);
      if (current) current.name = name; else state.groups.push({ id, carrier_id: String(body.carrierId), name });
      for (const course of state.courses) {
        if ((body.removeCourseIds as string[]).includes(course.id)) course.group_id = null;
        if ((body.addCourseIds as string[]).includes(course.id)) course.group_id = id;
      }
      return { id };
    }
    if (path === "/api/admin/course-groups" && method === "DELETE") {
      const id = params.get("id");
      if (id === "group-retail") throw new Error("会社のルールで使っている区分です。先に「外部連携」でルールを削除してください");
      state.groups = state.groups.filter((group) => group.id !== id);
      for (const course of state.courses) if (course.group_id === id) course.group_id = null;
      return { ok: true };
    }
    const edited = method === "PUT" ? state.courses.find((course) => path === `/api/admin/courses/${course.id}`) : undefined;
    if (edited) { Object.assign(edited, body); return { ok: true }; }
    if (path === "/api/admin/courses" && method === "POST") {
      const course: Course = {
        id: `preview-course-${state.courses.length + 1}`, name: String(body.name ?? "新規コース"),
        color: String(body.color ?? "#fbbf24"), sort_order: state.courses.length,
        carrier_id: String(body.carrier_id ?? carrierId), group_id: body.group_id == null ? null : String(body.group_id), summary_title: body.summary_title == null ? null : String(body.summary_title),
        daily_lease: Number(body.daily_lease ?? 0), max_drivers: Number(body.max_drivers ?? 1),
        uses_cycles: false, course_cycles: [],
      };
      state.courses.push(course);
      return { course };
    }
    if (path === "/api/admin/course-report-fields" && method === "PUT") {
      if (state.scenario === "save-error") throw new Error("保存に失敗しました。入力を残してもう一度お試しください。");
      const id = String(body.course_id ?? "");
      state.reportFields[id] = (body.selected as { cycle_no: number; unit_id: string; field_key: string }[]).map(s => ({ cycleNo: s.cycle_no, unitId: s.unit_id, fieldKey: s.field_key }));
      return { ok: true };
    }
    if (path === "/api/admin/course-billing" && (method === "PUT" || method === "POST")) {
      if (state.scenario === "no-pricing") throw new Error("権限がありません");
      const courseId = String(body.courseId ?? body.course_id ?? "");
      const course = state.courses.find((item) => item.id === courseId);
      if (!course) throw new Error("コースが見つかりません");
      state.billing[courseId] = { ...blankBilling(course.name), ...body, courseName: course.name, carrierId: carrierId } as CourseRatePreviewData;
      return { ok: true };
    }
    return undefined;
  },
};
