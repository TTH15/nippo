// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ rows: {} as Record<string, unknown>, fail: "", filters: [] as unknown[][] }));
vi.mock("@/server/db/client", () => ({ supabase: { from: (table: string) => {
  const q: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve(mock.fail === table ? { data: null, error: { message: "x" } } : { data: mock.rows[table] ?? null, error: null }).then(done) };
  for (const m of ["select", "eq", "neq", "in", "maybeSingle"]) q[m] = (...args: unknown[]) => { mock.filters.push([table, m, ...args]); return q; };
  return q;
} } }));
import { loadParkingNotice, parkingNoticeColumns, parkingNoticeFromRow } from "./parkingNotice";
import { PARKING_NOTICE_CHOICES, PARKING_NOTICE_DEFAULTS } from "@/lib/notifications/parkingNotice";

const load = () => loadParkingNotice({ orgId: "org", driverId: "me", startedAt: "2026-12-28T00:00:00Z" });
beforeEach(() => { mock.rows = {}; mock.fail = ""; mock.filters.length = 0; });

it("設定がない会社は既定値で、自社の自分の予定だけを読む", async () => {
  expect(await load()).toEqual({ arrivalMinutes: 5, remindAt: ["2026-12-28T10:00:00.000Z"] });
  for (const filter of [["org_notification_settings", "eq", "org_id", "org"], ["shifts", "eq", "driver_id", "me"], ["shifts", "eq", "courses.org_id", "org"], ["spot_job_members", "eq", "driver_id", "me"], ["spot_job_members", "eq", "spot_jobs.org_id", "org"]]) expect(mock.filters).toContainEqual(filter);
});
it("便・コースの終了予定と単発案件を合わせて決める", async () => {
  mock.rows.org_notification_settings = { parking_arrival_enabled: false, parking_reminder_minutes: 30 };
  mock.rows.shifts = [{ shift_date: "2026-12-28", cycle_no: 2, meeting_time: null, end_time: null, courses: { meeting_time: "08:00:00", end_time: "15:00:00", course_cycles: [{ shift_date: "2026-12-28", cycle_no: 2, meeting_time: "10:00:00", end_time: "17:00:00" }] } }];
  expect(await load()).toEqual({ arrivalMinutes: null, remindAt: ["2026-12-28T08:30:00.000Z"] });
  mock.rows.spot_job_members = [{ spot_jobs: { job_date: "2026-12-28", meeting_time: "18:00:00", end_time: "20:00:00" } }];
  expect((await load())?.remindAt).toEqual(["2026-12-28T11:30:00.000Z"]);
});
it("読めなかったときは null を返し、アプリの予約を消さない", async () => {
  for (const table of ["org_notification_settings", "shifts", "spot_job_members"]) { mock.fail = table; expect(await load()).toBeNull(); }
});
it("選べる値だけを保存し、送られていない項目には触れない", () => {
  expect(parkingNoticeColumns({})).toEqual({});
  expect(parkingNoticeColumns({ parkingReminderMinutes: 0, parkingArrivalEnabled: false })).toEqual({ parking_reminder_minutes: 0, parking_arrival_enabled: false });
  for (const bad of [{ parkingArrivalMinutes: 4 }, { parkingReminderEnabled: "yes" }, { parkingReminderWorkHours: null }]) expect(parkingNoticeColumns(bad as never)).toBeNull();
  expect(parkingNoticeFromRow(parkingNoticeColumns(PARKING_NOTICE_DEFAULTS))).toEqual(PARKING_NOTICE_DEFAULTS);
});
it("画面で選べる値と既定値は、DB の制約と同じ", () => {
  const sql = readFileSync(new URL("../../../../../supabase/migrations/20261229090000_parking_notice_settings.sql", import.meta.url), "utf8");
  for (const [key, values] of Object.entries(PARKING_NOTICE_CHOICES)) {
    const column = Object.keys(parkingNoticeColumns({ [key]: values[0] })!)[0];
    expect(sql).toContain(`${column} IN (${values.join(", ")})`);
    expect(sql).toContain(`${column} smallint NOT NULL DEFAULT ${PARKING_NOTICE_DEFAULTS[key as keyof typeof PARKING_NOTICE_CHOICES]}`);
  }
});
