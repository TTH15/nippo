import type { PreviewFixture } from "@/lib/preview/fixtureStore";
import type { MemberCandidate, SpotJob } from "@/app/(admin)/admin/(ops)/spot-jobs/types";
import { currentMonthJST } from "@/lib/date";

type State = { jobs: SpotJob[]; failNext?: boolean };
export const SPOT_JOBS_PATH = "/api/admin/spot-jobs";
const plate = (n: number, number: string, brand: string) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, number_prefix: "大阪", number_class: "480", number_hiragana: "り", number_numeric: number, plate_color: "black", manufacturer: "", brand });
const sampleVehicles = [plate(901, "1201", "エブリイ"), plate(902, "2792", "ハイゼット")];

/** 単発案件の保存・削除・ゲスト登録。シフト表のプレビューと共有する。 */
export function writeSpotJobs(state: State & { guests?: MemberCandidate[] }, path: string, method: string, body: Record<string, unknown>, capabilities: string[]) {
  if (!path.startsWith(SPOT_JOBS_PATH)) return undefined;
  if (!capabilities.includes("can_manage_shifts")) throw new Error("権限がありません");
  if (path === `${SPOT_JOBS_PATH}/guests`) {
    const driver = { id: `guest-${Date.now()}`, name: String(body.name), isGuest: true };
    state.guests = [...state.guests ?? [], driver];
    return { driver };
  }
  if (state.failNext) { state.failNext = false; throw new Error("案件を保存できませんでした。入力を残して再試行してください"); }
  const withIds = (members: SpotJob["members"] = []) => members.map((m, i) => ({ ...m, id: m.id ?? `member-${Date.now()}-${i}` }));
  if (path === SPOT_JOBS_PATH) {
    const job = { ...body, id: `job-${Date.now()}`, updatedAt: new Date().toISOString(), members: withIds(body.members as SpotJob["members"]) } as SpotJob;
    state.jobs = [...state.jobs, job];
    return { job };
  }
  const old = state.jobs.find(job => path === `${SPOT_JOBS_PATH}/${job.id}`);
  if (!old) return undefined;
  if (method === "DELETE") { state.jobs = state.jobs.filter(job => job !== old); return { ok: true }; }
  const next = { ...old, ...body, updatedAt: new Date().toISOString(),
    members: withIds(body.members as SpotJob["members"]).map(m => ({ ...old.members.find(o => o.id === m.id), ...m })) } as SpotJob;
  state.jobs = state.jobs.map(job => job === old ? next : job);
  return { job: next };
}

export const spotJobsFixture: PreviewFixture<State> = {
  id: "spot-jobs", title: "単発案件", pathname: "/admin/spot-jobs",
  scenarios: {
    normal: { label: "通常", description: "架空の案件と金額" },
    "no-pricing": { label: "金額権限なし", description: "配車担当の表示" },
    "sales-only": { label: "売上のみ", description: "売上を個別追加した配車担当" },
  },
  createState: ({ scenario, driver }) => {
    if (scenario === "no-pricing" || scenario === "sales-only") {
      driver.capabilities = driver.capabilities.filter(c => c !== "can_view_sales" && c !== "can_view_profit");
      if (scenario === "sales-only") driver.capabilities.push("can_view_sales");
    }
    return { jobs: [{ id: "job-1", updatedAt: "2026-11-16T10:00:00Z", title: "配送応援", jobDate: `${currentMonthJST()}-15`, meetingPlace: "サンプルセンター",
      meetingTime: "09:00", endTime: "17:00", clientName: "サンプル運輸", billingAmount: 30000,
      note: null, status: "planned", members: [{ id: "member-1", driverId: "driver-1", displayName: null, payAmount: 18000, vehicleId: sampleVehicles[0].id }] }] };
  },
  read: (state, { path, params }, { driver }) => {
    if (path === "/api/admin/vehicles/unavailability") return { periods: [] };
    if (path !== "/api/admin/spot-jobs") return undefined;
    const sales = driver.capabilities.includes("can_view_sales");
    const profit = driver.capabilities.includes("can_view_profit");
    return { jobs: state.jobs.filter(job => !params.get("month") || job.jobDate.startsWith(params.get("month")!)).map(job => ({
      ...job, billingAmount: sales ? job.billingAmount : null,
      members: job.members.map(member => ({ ...member, payAmount: sales && profit ? member.payAmount : null })),
    })), drivers: [{ id: "driver-1", name: "サンプル担当", isGuest: false }], vehicles: sampleVehicles };
  },
  write: (state, { path, method, body }, { driver }) => {
    if (!driver.capabilities.includes("can_manage_shifts")) throw new Error("権限がありません");
    if (path === "/api/admin/spot-jobs" && method === "POST") {
      const job = { ...body, id: `job-${state.jobs.length + 1}`, members: (body.members as SpotJob["members"]) ?? [] } as SpotJob;
      state.jobs.push(job);
      return { job };
    }
    const id = path.match(/^\/api\/admin\/spot-jobs\/([^/]+)$/)?.[1];
    const index = state.jobs.findIndex(job => job.id === id);
    if (index < 0) return undefined;
    if (method === "DELETE") { state.jobs.splice(index, 1); return { ok: true }; }
    if (method === "PATCH") {
      const old = state.jobs[index];
      const next = { ...old, ...body, updatedAt: new Date().toISOString(), members: (body.members as SpotJob["members"]).map(member => ({ ...old.members.find(m => m.id === member.id), ...member })) } as SpotJob;
      state.jobs[index] = next;
      const sales = driver.capabilities.includes("can_view_sales"), profit = driver.capabilities.includes("can_view_profit");
      return { job: { ...next, billingAmount: sales ? next.billingAmount : null, members: next.members.map(m => ({ ...m, payAmount: sales && profit ? m.payAmount : null })) } };
    }
    return undefined;
  },
};
