import { supabase } from "@/server/db/client";
import { settingColumns, settingsFromRow } from "@/server/notifications/settingColumns";
import { effectiveTime } from "@/server/shifts/planVersion";
import { PARKING_NOTICE_CHOICES, PARKING_NOTICE_DEFAULTS, parkingReminderTimes, workDatesAround, type ParkingNoticeSettings, type PlannedWork } from "@/lib/notifications/parkingNotice";

const COLUMNS = {
  parkingArrivalEnabled: "parking_arrival_enabled",
  parkingArrivalMinutes: "parking_arrival_minutes",
  parkingReminderEnabled: "parking_reminder_enabled",
  parkingReminderMinutes: "parking_reminder_minutes",
  parkingReminderWorkHours: "parking_reminder_work_hours",
  parkingReminderRepeatMinutes: "parking_reminder_repeat_minutes",
} as const satisfies Record<keyof ParkingNoticeSettings, string>;

export const parkingNoticeFromRow = (row: Record<string, unknown> | null) => settingsFromRow(COLUMNS, PARKING_NOTICE_DEFAULTS, row);
export const parkingNoticeColumns = (input: Partial<ParkingNoticeSettings>) => settingColumns<ParkingNoticeSettings>(COLUMNS, PARKING_NOTICE_CHOICES, input);

export type ParkingNotice = { arrivalMinutes: number | null; remindAt: string[] };
type Times = { meeting_time: string | null; end_time: string | null };
const one = <T,>(value: T | T[] | null): T | null => Array.isArray(value) ? value[0] ?? null : value;

/** 稼働中のアプリに渡す通知の内容。読めなければ null（アプリは前回の予約を残す）。 */
export async function loadParkingNotice(input: { orgId: string; driverId: string; startedAt: string }): Promise<ParkingNotice | null> {
  const dates = workDatesAround(input.startedAt);
  const [settingsRes, shiftsRes, jobsRes] = await Promise.all([
    supabase.from("org_notification_settings").select("*").eq("org_id", input.orgId).maybeSingle(),
    supabase
      // tenant-scope-ok: courses!inner + .eq("courses.org_id", orgId) で会社を絞り、本人のシフトだけを読む
      .from("shifts")
      .select("shift_date, cycle_no, meeting_time, end_time, courses!inner(org_id, meeting_time, end_time, course_cycles(cycle_no, meeting_time, end_time))")
      .eq("driver_id", input.driverId).in("shift_date", dates).eq("courses.org_id", input.orgId),
    supabase
      // tenant-scope-ok: spot_jobs!inner + .eq("spot_jobs.org_id", orgId) で会社を絞り、本人の参加分だけを読む
      .from("spot_job_members")
      .select("spot_jobs!inner(org_id, job_date, status, meeting_time, end_time)")
      .eq("driver_id", input.driverId).eq("spot_jobs.org_id", input.orgId).in("spot_jobs.job_date", dates).neq("spot_jobs.status", "cancelled"),
  ]);
  const error = settingsRes.error ?? shiftsRes.error ?? jobsRes.error;
  if (error) {
    console.error("[parking-notice] 読み込みに失敗", error);
    return null;
  }
  const settings = parkingNoticeFromRow(settingsRes.data);
  const works: PlannedWork[] = [];
  for (const shift of shiftsRes.data ?? []) {
    const course = one(shift.courses as unknown as (Times & { course_cycles?: (Times & { cycle_no: number })[] }) | null);
    const cycle = course?.course_cycles?.find(c => c.cycle_no === shift.cycle_no);
    works.push({
      date: shift.shift_date as string,
      startTime: effectiveTime(shift.meeting_time, cycle?.meeting_time, course?.meeting_time),
      endTime: effectiveTime(shift.end_time, cycle?.end_time, course?.end_time),
    });
  }
  for (const member of jobsRes.data ?? []) {
    const job = one(member.spot_jobs as unknown as (Times & { job_date: string }) | null);
    if (job) works.push({ date: job.job_date, startTime: job.meeting_time, endTime: job.end_time });
  }
  return {
    arrivalMinutes: settings.parkingArrivalEnabled ? settings.parkingArrivalMinutes : null,
    remindAt: parkingReminderTimes(settings, input.startedAt, works),
  };
}
