// 本番コース管理ページの隔離プレビュー。単価・請求先は架空値だけを使う。
import type { PreviewFixture } from "@/lib/preview/fixtureStore";
import type { CourseGroup } from "@/lib/courseGroups";
import type { CourseRatePreviewData } from "@/lib/components/CourseRateEditor";

type Course = {
  id: string; name: string; color: string; sort_order: number; carrier_id: string; group_id?: string | null;
  summary_title: string | null; daily_lease: number; max_drivers: number;
  counterparty_invoice_address_id?: string | null; archived_at?: string | null;
  uses_cycles: boolean; course_cycles: { cycle_no: number; label: string; active: boolean; max_drivers: number }[];
};
type Selection = { cycleNo: number; unitId: string; fieldKey: string };
type Person = { id: string; name: string; faceUrl: string | null; courseIds: string[] };
type Field = { id: string; unit_id: string; field_key: string; label: string; input_type: string; group_label: string | null; is_billable: boolean; required: boolean; sort_order: number };
type Unit = { id: string; carrier_id: string; name: string; code: string | null; billing_type: string; sort_order: number; active: boolean; fields: Field[] };
type Carrier = { id: string; name: string; code: string; sort_order: number; active: boolean; units: Unit[] };
type State = { carriers: Carrier[]; groups: CourseGroup[]; courses: Course[]; people: Person[]; billing: Record<string, CourseRatePreviewData>; reportFields: Record<string, Selection[]>; scenario: string };
const reportUnits = [{ id: "unit-delivery", name: "サンプル配送", fields: [
  ...["午前", "午後", "4便"].flatMap((groupLabel, i) => ["持出", "完了"].map((label, j) => ({
    fieldKey: `${["am", "pm", "four"][i]}_${j ? "completed" : "mochidashi"}`, label, groupLabel, inputType: "INT",
  }))),
] }];
const carrierId = "preview-carrier";
const groupedCourses: Course[] = [["北センター", "#f59e0b", "group-ec"], ["中央センター", "#2563eb", "group-ec"], ["東センター", "#16a34a", "group-retail"], ["南センター", "#db2777", null]].map(([name, color, group_id], index) => ({
  id: `preview-grouped-${index}`, name: name!, color: color!, sort_order: index, carrier_id: carrierId, group_id, summary_title: null, daily_lease: 0, max_drivers: 2, uses_cycles: false, course_cycles: [],
}));
// 通常: 実際の会社に近い量。3キャリア・16コース・12人。名前はすべて架空。
const carriers = [{ id: carrierId, name: "サンプル宅配", code: "YAMATO" }, { id: "preview-carrier-ec", name: "サンプル通販", code: "AMAZON" }, { id: "preview-carrier-spot", name: "地域スポット便", code: "SPOT" }];
const normalGroups: CourseGroup[] = [{ id: "group-ec", carrier_id: carrierId, name: "EC" }, { id: "group-retail", carrier_id: carrierId, name: "リテール" }];
const addresses = [{ id: "address-1", name: "サンプル宅配 大阪主管支店" }, { id: "address-2", name: "サンプル通販ロジスティクス" }, { id: "address-3", name: "架空食品株式会社" }];
const cycles = (...labels: string[]) => labels.map((label, index) => ({ id: `cycle-${label}`, cycle_no: index + 1, label, active: true, max_drivers: 1 }));
const normalCourses: Course[] = ([
  ["豊中", "#fbbf24", 0, "group-ec", 0, []], ["吹田", "#f97316", 0, "group-ec", 0, []], ["茨木", "#ef4444", 0, "group-ec", 0, ["C1", "C2"]], ["高槻", "#ec4899", 0, "group-ec", 0, []],
  ["横大路", "#22c55e", 0, "group-retail", 0, []], ["伏見", "#14b8a6", 0, "group-retail", 0, []], ["山科", "#84cc16", 0, "group-retail", null, []], ["ミッドナイト", "#64748b", 0, null, 0, []],
  ["堺北", "#3b82f6", 1, null, 1, ["午前", "午後"]], ["堺南", "#6366f1", 1, null, 1, ["午前", "午後"]], ["岸和田", "#8b5cf6", 1, null, 1, []], ["和泉中央", "#0ea5e9", 1, null, 1, []], ["泉大津", "#06b6d4", 1, null, 1, []],
  ["冷蔵チャーター", "#0f766e", 2, null, 2, []], ["朝市", "#eab308", 2, null, 2, []], ["緊急便", "#dc2626", 2, null, null, []],
] as const).map(([name, color, carrier, group_id, address, labels], index) => ({
  id: `preview-course-${index + 1}`, name, color, sort_order: index, carrier_id: carriers[carrier].id, group_id, summary_title: name, daily_lease: 0, max_drivers: 2,
  counterparty_invoice_address_id: address === null ? null : addresses[address].id, uses_cycles: labels.length > 0, course_cycles: cycles(...labels),
}));
const archivedCourse: Course = { id: "preview-course-archived", name: "旧枚方", color: "#94a3b8", sort_order: 99, carrier_id: carrierId, group_id: null, summary_title: "旧枚方", daily_lease: 0, max_drivers: 1, archived_at: "2026-10-31T00:00:00Z", uses_cycles: false, course_cycles: [] };
const face = (background: string, hair: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" fill="${background}"/><circle cx="24" cy="19" r="9" fill="${hair}"/><circle cx="24" cy="21" r="7.5" fill="#fcd9b6"/><path d="M6 48a18 16 0 0 1 36 0" fill="#1e3a5f"/></svg>`)}`;
const people: Person[] = ([
  ["佐藤 翔太", "#bfdbfe", [1, 2, 8]], ["田中 美咲", "#fecaca", [1, 3]], ["鈴木 大輔", null, [1, 4, 14]], ["高橋 健太", "#bbf7d0", [1, 2, 5]], ["伊藤 彩", "#fde68a", [1, 6]], ["渡辺 直樹", null, [3, 8]],
  ["山本 陽子", "#ddd6fe", [9, 10]], ["中村 亮", "#bae6fd", [9, 11]], ["小林 真由", null, [10, 12]], ["加藤 誠", "#fed7aa", [13, 15]], ["吉田 拓也", "#d9f99d", [14]], ["山田 花", "#fbcfe8", [5, 12]],
] as const).map(([name, background, courses], index) => ({ id: `preview-person-${index + 1}`, name, faceUrl: background && face(background, index % 2 ? "#1f2937" : "#78350f"), courseIds: courses.map(no => `preview-course-${no}`) }));
const units: CourseRatePreviewData["units"] = [{ id: "unit-parcel", name: "宅急便", code: "PARCEL", billing_type: "PER_PIECE" }];
const blankBilling = (courseName: string): CourseRatePreviewData => ({
  courseName, carrierId, units, unitRates: [],
  fixed: { fixed_revenue: 0, fixed_profit: 0, fixed_payout: 0 },
  revenueRateMode: "PER_PIECE", payoutRateMode: "PER_PIECE",
});

// キャリアの設定用。報告項目は各キャリア1型・2項目の架空値。
const withUnits = (list: { id: string; name: string; code: string }[]): Carrier[] => list.map((item, sort_order) => ({ ...item, sort_order, active: true, units: [{
  id: `unit-${item.id}`, carrier_id: item.id, name: "宅配", code: null, billing_type: "PER_PIECE", sort_order: 0, active: true,
  fields: [["completed", "完了個数", true], ["returned", "持戻個数", false]].map(([key, label, billable], index) => ({
    id: `field-${item.id}-${key}`, unit_id: `unit-${item.id}`, field_key: String(key), label: String(label), input_type: "INT", group_label: null, is_billable: Boolean(billable), required: Boolean(billable), sort_order: index,
  })),
}] }));

export const coursesFixture: PreviewFixture<State> = {
  id: "courses", title: "コース管理", pathname: "/admin/courses",
  scenarios: {
    "no-pricing": { label: "単価権限なし", description: "コースの編集権限があり、売上と利益の権限がない状態" },
    "cycle-fields": { label: "便と日報項目", description: "C1を午前、C2を午後に設定し、4便は別コースにする" },
    "save-error": { label: "保存失敗", description: "設定の入力を残して再試行する" },
    groups: { label: "区分あり", description: "ECとリテールに分けたコースを、見出し・絞り込み・編集で確認する" },
    normal: { label: "通常", description: "3キャリア・16コースで、一覧・並べ替え・担当・単価を操作する" },
    empty: { label: "0件", description: "コースがない状態から作成する" },
    "long-name": { label: "長い名前", description: "長いコース名で表示を確認する" },
  },
  createState: ({ scenario, driver }) => {
    if (scenario === "no-pricing") driver.capabilities = driver.capabilities.filter(cap => cap !== "can_view_sales" && cap !== "can_view_profit");
    return {
    carriers: withUnits(scenario === "normal" ? carriers : [{ id: carrierId, name: scenario === "long-name" ? "西日本広域共同配送サービスセンター大阪支店" : "サンプル配送", code: "SAMPLE" }]),
    people: scenario === "normal" ? people.map((person) => ({ ...person, courseIds: [...person.courseIds] })) : [],
    groups: scenario === "normal" ? normalGroups.map((group) => ({ ...group })) : scenario === "groups" ? [{ id: "group-ec", carrier_id: carrierId, name: "EC" }, { id: "group-retail", carrier_id: carrierId, name: "リテール" }]
      : scenario === "long-name" ? [{ id: "group-ec", carrier_id: carrierId, name: "宅急便以外の大型荷物と時間指定をまとめて扱うとても長い区分" }] : [],
    courses: scenario === "empty" ? [] : scenario === "normal" ? [...normalCourses, archivedCourse].map((course) => ({ ...course })) : scenario === "groups" ? groupedCourses.map((course) => ({ ...course })) : [{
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
    if (path === "/api/admin/users") return { drivers: state.people.map(({ courseIds, ...person }) => ({ ...person, role: "DRIVER", driver_courses: courseIds.map((course_id) => ({ course_id })) })) };
    if (path === "/api/admin/invoice-addresses") return { addresses: state.scenario === "normal" ? addresses : [] };
    if (path === "/api/admin/carriers") return { carriers: state.carriers };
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
      const groupCarrier = state.groups.find((group) => group.id === body.id)?.carrier_id ?? body.carrierId;
      if (state.groups.some((group) => group.name === name && group.carrier_id === groupCarrier && group.id !== body.id)) throw new Error("同じ名前の区分があります");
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
    if (edited) {
      const { archived, ...changes } = body;
      Object.assign(edited, changes, archived === undefined ? {} : { archived_at: archived ? new Date().toISOString() : null });
      return { ok: true };
    }
    if (method === "DELETE" && state.courses.some((course) => path === `/api/admin/courses/${course.id}`)) {
      state.courses = state.courses.filter((course) => path !== `/api/admin/courses/${course.id}`);
      return { ok: true };
    }
    const cycled = method === "PUT" ? state.courses.find((course) => path === `/api/admin/courses/${course.id}/cycles`) : undefined;
    if (cycled) {
      cycled.uses_cycles = Boolean(body.usesCycles);
      cycled.course_cycles = (body.cycles as { cycleNo: number; label: string | null; meetingPlace: string | null; meetingTime: string | null; arrivalTime: string | null; endTime: string | null; maxDrivers: number | null }[])
        .map((cycle) => ({ cycle_no: cycle.cycleNo, label: cycle.label ?? `C${cycle.cycleNo}`, active: true, max_drivers: cycle.maxDrivers ?? 1,
          meeting_place: cycle.meetingPlace, meeting_time: cycle.meetingTime, arrival_time: cycle.arrivalTime, end_time: cycle.endTime }));
      return { ok: true };
    }
    const assigned = path.match(/^\/api\/admin\/courses\/([^/]+)\/drivers$/)?.[1];
    if (assigned && method === "PUT") {
      for (const person of state.people) person.courseIds = [...person.courseIds.filter((id) => id !== assigned), ...((body.driverIds as string[]).includes(person.id) ? [assigned] : [])];
      return { ok: true };
    }
    if (path === "/api/admin/courses" && method === "PATCH") {
      const order = body.order as string[];
      state.courses.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      return { ok: true };
    }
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

/** キャリアの設定。区分はコース管理と同じデータを読み書きする。 */
export const carriersFixture: PreviewFixture<State> = {
  ...coursesFixture, id: "carriers", title: "キャリア", pathname: "/admin/carriers",
  scenarios: { normal: { label: "通常", description: "3キャリアの区分・型・報告項目を操作する" }, empty: { label: "0件" }, "long-name": { label: "長い名前" } },
  read: (state, request, context) => {
    if (request.path === "/api/admin/report-image-templates") return { templates: context.scenario === "empty" ? [] : [
      { id: "template-done", carrier_id: carrierId, name: "配完表", version: 2, status: "active" },
      { id: "template-summary", carrier_id: carrierId, name: "配達サマリー", version: 1, status: "draft" },
    ] };
    if (request.path === "/api/admin/carriers" && context.scenario === "empty") return { carriers: [] };
    return coursesFixture.read(state, request, context);
  },
  write: (state, request, context) => {
    const { path, method, body } = request;
    if (context.role !== "admin") throw new Error("この操作の権限がありません");
    const id = path.split("/").pop();
    const units = state.carriers.flatMap((carrier) => carrier.units);
    if (path === "/api/admin/carriers" && method === "POST") {
      const created: Carrier = { id: `carrier-${Date.now()}`, name: String(body.name), code: "OTHER", sort_order: state.carriers.length, active: true, units: [] };
      state.carriers.push(created);
      return { carrier: created };
    }
    const carrier = path.startsWith("/api/admin/carriers/") ? state.carriers.find((item) => item.id === id) : undefined;
    if (carrier && method === "PATCH") { carrier.name = String(body.name); return { carrier }; }
    if (carrier && method === "DELETE") {
      if (state.courses.some((course) => course.carrier_id === id)) throw new Error("コースで使っているキャリアは削除できません");
      state.carriers = state.carriers.filter((item) => item !== carrier);
      return { ok: true };
    }
    if (path === "/api/admin/units" && method === "POST") {
      const created: Carrier["units"][number] = { id: `unit-${crypto.randomUUID()}`, carrier_id: String(body.carrier_id), name: String(body.name), code: null, billing_type: String(body.billing_type), sort_order: 0, active: true, fields: [] };
      state.carriers.find((item) => item.id === body.carrier_id)?.units.push(created);
      return { unit: { ...created, fields: [] } };
    }
    const unit = path.startsWith("/api/admin/units/") ? units.find((item) => item.id === id) : undefined;
    if (unit && method === "PATCH") { Object.assign(unit, body); return { unit }; }
    if (unit && method === "DELETE") { for (const item of state.carriers) item.units = item.units.filter((own) => own !== unit); return { ok: true }; }
    if (path === "/api/admin/unit-fields" && method === "POST") {
      const key = `field-${crypto.randomUUID()}`;
      const target = units.find((item) => item.id === body.unit_id);
      const created = { id: key, field_key: key, sort_order: target?.fields.length ?? 0, ...body } as Field;
      target?.fields.push(created);
      return { field: created };
    }
    const owner = path.startsWith("/api/admin/unit-fields/") ? units.find((item) => item.fields.some((field) => field.id === id)) : undefined;
    const field = owner?.fields.find((item) => item.id === id);
    if (field && method === "PATCH") { Object.assign(field, body); return { field }; }
    if (owner && method === "DELETE") { owner.fields = owner.fields.filter((item) => item !== field); return { ok: true }; }
    return coursesFixture.write?.(state, request, context);
  },
};
