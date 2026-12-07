// 本番のドライバー画面 (user)/shifts を架空データで操作する。
// 月カレンダー・日別詳細・希望休提出を試せるようにする。
import type { MeShift, ShiftRequest } from "@repo/core/types";
import type { PreviewFixture } from "@/lib/preview/fixtureStore";

const toKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const day = (offset: number) => new Date(Date.now() + 9 * 3600_000 + offset * 86400_000).toISOString().slice(0, 10);

type ConfirmationDay = {
  date: string;
  planVersion: string;
  response: "confirmed" | "unavailable" | null;
  staleResponse: "confirmed" | "unavailable" | null;
  note: string;
  respondedAt: string | null;
};

function createData(scenario: string) {
  const base = (date: string, over: Partial<ConfirmationDay> = {}): ConfirmationDay => ({
    date, planVersion: `v-${date}`, response: null, staleResponse: null, note: "", respondedAt: null, ...over,
  });
  const days: ConfirmationDay[] =
    ["none", "empty"].includes(scenario) ? []
    : scenario === "done" ? [base(day(1), { response: "confirmed" }), base(day(2), { response: "confirmed" })]
    : scenario === "changed" ? [base(day(1), { staleResponse: "confirmed" }), base(day(3))]
    : [base(day(1)), base(day(2), { response: "confirmed" }), base(day(3), { response: "unavailable" }), base(day(5))];
  return { days, shifts: [] as MeShift[], requests: {} as Record<string, ShiftRequest[]>, failNext: scenario === "save-error" };
}

export type MyShiftsFixtureState = ReturnType<typeof createData>;

function requestsForMonth(state: MyShiftsFixtureState, month: string) {
  if (!state.requests[month]) {
    state.requests[month] = state.days.length ? [5, 19].map(day => ({
      id: `sample-${month}-${day}`, driver_id: "sample-driver", request_type: "OFF", slot_id: null,
      request_date: `${month}-${String(day).padStart(2, "0")}`,
    })) : [];
  }
  return state.requests[month];
}

export const myShiftsFixture: PreviewFixture<MyShiftsFixtureState> = {
  id: "my-shifts", title: "ドライバーのシフト確認", pathname: "/shifts",
  scenarios: {
    normal: { label: "通常", description: "複数便・希望休・車両なしを確認" },
    "long-name": { label: "長いコース名", description: "長い名称と集合場所を確認" },
    "course-colors": { label: "コース色", description: "白・黒・黄・高彩度の色と文字の読みやすさを確認" },
    empty: { label: "未登録", description: "稼働の割当が無い月" },
    large: { label: "複数便", description: "一日に複数の便がある月" },
    none: { label: "予定なし", description: "確認する予定が無い" },
  },
  createState: ({ scenario }) => createData(scenario),
  read(state, { path, params }, { scenario }) {
    if (path === "/api/me/shift-confirmations") return { days: state.days, unavailable: false };
    if (path === "/api/me/shifts") {
      const start = params.get("start")!, end = params.get("end")!;
      const shifts: MeShift[] = [];
      if (state.days.length) {
        for (let date = new Date(start + "T12:00:00"); toKey(date) <= end; date.setDate(date.getDate() + 1)) {
          const key = toKey(date), day = date.getDate();
          if (![5, 19].includes(day) && date.getDay() !== 0) {
            const base: MeShift = { shift_date: key, course_name: "豊中", course_full_name: "豊中エリア 集配コース",
              course_color: "#f59e0b", slot: 1, cycle_label: "C1", meeting_time: "07:30", end_time: "12:30",
              meeting_place: "豊中センター 南側入口", vehicle: { id: "sample-van", number_prefix: "京都",
                number_class: "480", number_hiragana: "り", number_numeric: "12-34", plate_color: "black", manufacturer: "サンプル", brand: "軽バン" } };
            if (["long-name", "course-colors"].includes(scenario)) {
              base.course_name = day % 3 === 0 ? "物集女R" : day % 2 === 0 ? "吹田集配" : "河原町七条";
              base.course_full_name = `${base.course_name} 午前午後の集荷配送コース（サンプル）`;
              base.meeting_place = "大阪府豊中市サンプル町1丁目 サンプル配送センター第2倉庫 南側の来客用入口";
            }
            if (scenario === "course-colors") {
              base.course_color = ["#2563eb", "#ffffff", "#000000", "#ffff00", "#7c3aed", "#ef4444", "#00ff00"][day % 7];
            }
            shifts.push(base);
            if (day % 3 === 0 || scenario === "large") shifts.push({ ...base, slot: 2, cycle_label: "C2", meeting_time: "13:00", end_time: "18:00",
              vehicle: day % 2 === 0 ? { ...base.vehicle!, id: "sample-van-2", number_prefix: "大阪", number_numeric: "56-78" } : base.vehicle });
            if (day === 9) { base.vehicle = null; base.vehicle_unavailable = true; }
            if (day === 12) { base.vehicle = null; base.uses_external_vehicle = true; }
          }
        }
      }
      state.shifts = shifts;
      const requested = requestsForMonth(state, start.slice(0, 7));
      return { shifts, rest_days: requested.map(request => ({ date: request.request_date, kind: "requested" })), rest_days_unavailable: false };
    }
    if (path === "/api/shifts/requests") return { requests: requestsForMonth(state, params.get("month") ?? ""), slots: [] };
    if (path === "/api/shifts/deadlines") return { periods: [] };
    // 月の切り替えでキーが変わっても同じ結果を返す
    if (path.startsWith("/api/me/shifts") && params.get("start")) return { shifts: state.shifts };
    return undefined;
  },
  write(state, { path, body }) {
    if (path === "/api/shifts/requests") {
      state.requests[String(body.month)] = (body.offEntries as { date: string; slotId?: string | null }[]).map((item, index) => ({
        id: "sample-" + index, driver_id: "sample-driver", request_date: item.date, request_type: "OFF", slot_id: item.slotId ?? null,
      }));
      return { ok: true };
    }
    if (path !== "/api/me/shift-confirmations") return undefined;
    if (state.failNext) { state.failNext = false; throw new Error("確認を送れませんでした。もう一度お試しください。"); }
    const target = state.days.find((d) => d.date === body.date);
    if (!target) throw new Error("その日の予定がありません");
    if (target.planVersion !== body.planVersion) throw new Error("予定が変わりました。最新の予定を開いて確認してください");
    target.response = body.response as "confirmed" | "unavailable";
    target.staleResponse = null;
    target.respondedAt = new Date().toISOString();
    return { ok: true, planVersion: target.planVersion };
  },
};
