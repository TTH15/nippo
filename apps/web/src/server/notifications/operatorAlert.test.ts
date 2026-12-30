// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const mock = vi.hoisted(() => ({ rows: {} as Record<string, Row[]>, fail: "", filters: [] as unknown[][], dispatch: vi.fn() }));
vi.mock("@/server/db/client", () => ({ supabase: { from: (table: string) => {
  const tests: ((r: Row) => boolean)[] = [];
  const q: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve(mock.fail === table ? { data: null, error: { message: "x" } } : { data: (mock.rows[table] ?? []).filter(r => tests.every(t => t(r))), error: null }).then(done) };
  for (const m of ["select", "eq", "neq", "in", "not", "is", "gte", "order", "range"]) q[m] = (...args: unknown[]) => {
    mock.filters.push([table, m, ...args]);
    const [key, value] = args as [string, unknown];
    // 入れ子の条件は記録だけ、直下の列は実際に絞る
    if (m === "eq") tests.push(r => !(key in r) || r[key] === value);
    if (m === "in") tests.push(r => !(key in r) || (value as unknown[]).includes(r[key]));
    if (m === "gte") tests.push(r => !(key in r) || String(r[key]) >= String(value));
    return q;
  };
  return q;
} } }));
vi.mock("@/server/notifications/dispatch", () => ({ dispatchNotifications: mock.dispatch }));
import { loadAlertCandidates, operatorAlertColumns, operatorAlertFromRow, sendOperatorAlerts } from "./operatorAlert";
import { OPERATOR_ALERT_CHOICES, OPERATOR_ALERT_DEFAULTS } from "@/lib/notifications/operatorAlert";

const person = (id: string, patch: Row = {}) => ({ id, name: id, display_name: null, identity_id: `i-${id}`, role: "DRIVER", role_id: null, org_id: "org", status: "active", ...patch });
const shift = (driver_id: string) => ({ driver_id, shift_date: "2026-12-30", cycle_no: 1, meeting_time: null, end_time: null, courses: { name: "見本コース", summary_title: null, meeting_time: "08:00:00", end_time: "17:00:00", course_cycles: [] } });
const session = (recorded_by: string, started_at: string, status = "closed") => ({ id: `s-${recorded_by}-${started_at}`, org_id: "org", purpose: "work", recorded_by, started_at, status });
const settings = { alert_check_in_enabled: true, alert_parking_enabled: true, alert_recipient_ids: ["boss"] };
const at = (iso: string) => Date.parse(`${iso}+09:00`);
const morning = at("2026-12-30T08:20:00");
beforeEach(() => {
  mock.fail = ""; mock.filters.length = 0; mock.dispatch.mockReset().mockResolvedValue({});
  mock.rows = {
    drivers: [person("boss", { role: "ADMIN" }), person("taro"), person("jiro")],
    shifts: [shift("taro"), shift("jiro")],
    vehicle_sessions: [session("taro", "2026-12-20T00:00:00.000Z"), session("jiro", "2026-12-20T00:00:00.000Z")],
  };
});

it("遅れている人を1通にまとめ、選んだ運営だけに届ける", async () => {
  expect(await sendOperatorAlerts("org", settings, morning)).toEqual({ checkIn: 2, parking: 0 });
  expect(mock.dispatch).toHaveBeenCalledTimes(1);
  const [org, inputs] = mock.dispatch.mock.calls[0];
  expect(org).toBe("org");
  expect(inputs).toHaveLength(1);
  expect(inputs[0]).toMatchObject({ driverId: "boss", identityId: "i-boss", kind: "alert_check_in", body: "taro（見本コース・8:00集合）\njiro（見本コース・8:00集合）", payload: { subjects: ["taro:2026-12-30", "jiro:2026-12-30"] } });
  for (const filter of [["shifts", "eq", "courses.org_id", "org"], ["spot_job_members", "eq", "spot_jobs.org_id", "org"], ["vehicle_sessions", "eq", "org_id", "org"], ["notifications", "eq", "org_id", "org"], ["drivers", "eq", "org_id", "org"]]) expect(mock.filters).toContainEqual(filter);
});
it("知らせた人は二度送らず、新しく遅れた人だけを送る", async () => {
  mock.rows.notifications = [{ kind: "alert_check_in", org_id: "org", payload: { subjects: ["taro:2026-12-30"] } }];
  await sendOperatorAlerts("org", settings, morning);
  expect(mock.dispatch.mock.calls[0][1][0].payload.subjects).toEqual(["jiro:2026-12-30"]);
  mock.rows.notifications.push({ kind: "alert_check_in", org_id: "org", payload: { subjects: ["jiro:2026-12-30"] } });
  mock.dispatch.mockClear();
  expect(await sendOperatorAlerts("org", settings, morning)).toEqual({ checkIn: 0, parking: 0 });
  expect(mock.dispatch).not.toHaveBeenCalled();
});
it("一度も出勤したことがない初出勤の人でも鳴らす", async () => {
  mock.rows.vehicle_sessions = [];
  expect(await sendOperatorAlerts("org", settings, morning)).toEqual({ checkIn: 2, parking: 0 });
});
it("鳴らさない人は、出勤でも駐車でも対象にしない", async () => {
  mock.rows.vehicle_sessions = [session("taro", "2026-12-29T00:00:00.000Z", "open")];
  expect(await sendOperatorAlerts("org", settings, morning)).toEqual({ checkIn: 1, parking: 1 });
  mock.dispatch.mockClear();
  expect(await sendOperatorAlerts("org", { ...settings, alert_muted_driver_ids: ["taro"] }, morning)).toEqual({ checkIn: 1, parking: 0 });
  expect(mock.dispatch.mock.calls[0][1][0].body).toBe("jiro（見本コース・8:00集合）");
  mock.dispatch.mockClear();
  expect(await sendOperatorAlerts("org", { ...settings, alert_muted_driver_ids: ["taro", "jiro"] }, morning)).toEqual({ checkIn: 0, parking: 0 });
  expect(mock.dispatch).not.toHaveBeenCalled();
});
it("駐車の記録がない人は、前日からの稼働なら日付も出す", async () => {
  mock.rows.shifts = [];
  mock.rows.vehicle_sessions = [session("taro", "2026-12-29T00:00:00.000Z", "open")];
  expect(await sendOperatorAlerts("org", settings, morning)).toEqual({ checkIn: 0, parking: 1 });
  expect(mock.dispatch.mock.calls[0][1][0]).toMatchObject({ kind: "alert_parking", body: "taro（12月29日(火) 9:00に出勤）" });
});
it("届ける人がいない・権限をなくした人だけのときは送らない", async () => {
  expect(await sendOperatorAlerts("org", { ...settings, alert_recipient_ids: [] }, morning)).toMatchObject({ reason: "no_recipients" });
  expect(await sendOperatorAlerts("org", { ...settings, alert_recipient_ids: ["taro"] }, morning)).toMatchObject({ reason: "no_recipients" });
  expect(mock.dispatch).not.toHaveBeenCalled();
});
it("読めなければ送らずに失敗を返し、次の回に残す", async () => {
  for (const table of ["shifts", "spot_job_members", "vehicle_sessions", "notifications", "drivers"]) { mock.fail = table; await expect(sendOperatorAlerts("org", settings, morning)).rejects.toBeTruthy(); }
  expect(mock.dispatch).not.toHaveBeenCalled();
});
it("届けられる人は、ロールか個別の権限で車両を見られる人だけ", async () => {
  mock.rows.drivers = [person("admin", { role: "ADMIN" }), person("byRole", { role_id: "r1" }), person("byGrant"), person("driver"), person("noRole", { role: "ADMIN", role_id: "r2" })];
  mock.rows.role_capabilities = [{ role_id: "r1", capability: "can_view_vehicles" }];
  mock.rows.member_capability_grants = [{ driver_id: "byGrant", capability: "can_view_vehicles" }];
  mock.rows.identities = [{ id: "i-admin" }];
  expect((await loadAlertCandidates("org")).map(c => [c.id, c.lineLinked])).toEqual([["admin", true], ["byRole", false], ["byGrant", false]]);
});
it("選べる値と既定値は DB の制約と同じで、不正な値は保存しない", () => {
  const sql = readFileSync(new URL("../../../../../supabase/migrations/20261230090000_operator_alert_settings.sql", import.meta.url), "utf8");
  for (const [key, values] of Object.entries(OPERATOR_ALERT_CHOICES)) {
    const column = Object.keys(operatorAlertColumns({ [key]: values[0] })!)[0];
    expect(sql).toContain(`${column} IN (${values.join(", ")})`);
    expect(sql).toContain(`${column} smallint NOT NULL DEFAULT ${OPERATOR_ALERT_DEFAULTS[key as keyof typeof OPERATOR_ALERT_CHOICES]}`);
  }
  expect(operatorAlertColumns({ alertCheckInMinutes: 7 })).toBeNull();
  expect(operatorAlertColumns({ alertParkingEnabled: "yes" } as never)).toBeNull();
  expect(operatorAlertFromRow(null)).toEqual(OPERATOR_ALERT_DEFAULTS);
});
