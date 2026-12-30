import { createHash } from "node:crypto";
import { supabase } from "@/server/db/client";
import { fetchAllRows, IN_CLAUSE_BATCH_SIZE } from "@/server/aggregation/pagination";
import { DEFAULT_ROLE_CAPABILITIES, expandCapabilities, type Capability } from "@/server/auth/capabilities";
import { dispatchNotifications } from "@/server/notifications/dispatch";
import { settingColumns, settingsFromRow } from "@/server/notifications/settingColumns";
import { effectiveTime } from "@/server/shifts/planVersion";
import { lateCheckIns, missingParking, OPERATOR_ALERT_CHOICES, OPERATOR_ALERT_DEFAULTS, type AlertCandidate, type AlertPerson, type AlertSession, type AlertSubject, type AlertWork, type OperatorAlertSettings } from "@/lib/notifications/operatorAlert";
import { formatMonthDayWeekdayJP } from "@repo/core/logic/calendar";

const COLUMNS = {
  alertCheckInEnabled: "alert_check_in_enabled",
  alertCheckInMinutes: "alert_check_in_minutes",
  alertParkingEnabled: "alert_parking_enabled",
  alertParkingMinutes: "alert_parking_minutes",
  alertParkingWorkHours: "alert_parking_work_hours",
} as const satisfies Record<keyof OperatorAlertSettings, string>;

export const operatorAlertFromRow = (row: Record<string, unknown> | null) => settingsFromRow(COLUMNS, OPERATOR_ALERT_DEFAULTS, row);
export const operatorAlertColumns = (input: Partial<OperatorAlertSettings>) => settingColumns<OperatorAlertSettings>(COLUMNS, OPERATOR_ALERT_CHOICES, input);

const HOUR = 3600_000;
const one = <T,>(value: T | T[] | null): T | null => Array.isArray(value) ? value[0] ?? null : value;
const chunks = <T,>(values: T[]) => Array.from({ length: Math.ceil(values.length / IN_CLAUSE_BATCH_SIZE) }, (_, i) => values.slice(i * IN_CLAUSE_BATCH_SIZE, (i + 1) * IN_CLAUSE_BATCH_SIZE));
const jstDate = (at: number) => new Date(at).toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
const jstTime = (at: number) => new Date(at).toLocaleTimeString("ja-JP", { timeZone: "Asia/Tokyo", hour: "numeric", minute: "2-digit" });

type Recipient = AlertCandidate & { identityId: string };

/** アラートを届けられる人。勤怠を見る権限（can_view_vehicles）を持つ在籍中の人だけ。 */
export async function loadAlertCandidates(orgId: string): Promise<Recipient[]> {
  const members = await fetchAllRows<{ id: string; name: string; display_name: string | null; identity_id: string; role: string | null; role_id: string | null }>((from, to) =>
    supabase.from("drivers").select("id, name, display_name, identity_id, role, role_id")
      .eq("org_id", orgId).eq("status", "active").not("identity_id", "is", null).order("name").order("id").range(from, to));
  const roleIds = [...new Set(members.map(m => m.role_id).filter((id): id is string => !!id))];
  const caps = new Map<string, Capability[]>();
  const add = (key: string, capability: unknown) => caps.set(key, [...(caps.get(key) ?? []), capability as Capability]);
  if (roleIds.length) {
    const { data, error } = await supabase.from("role_capabilities").select("role_id, capability").in("role_id", roleIds).eq("capability", "can_view_vehicles");
    if (error) throw error;
    for (const row of data ?? []) add(row.role_id as string, row.capability);
  }
  for (const ids of chunks(members.map(m => m.id))) {
    const { data, error } = await supabase.from("member_capability_grants").select("driver_id, capability").in("driver_id", ids).eq("capability", "can_view_vehicles");
    if (error) throw error;
    for (const row of data ?? []) add(row.driver_id as string, row.capability);
  }
  const allowed = members.filter(m => expandCapabilities([
    ...(m.role_id ? caps.get(m.role_id) ?? [] : DEFAULT_ROLE_CAPABILITIES[m.role ?? ""] ?? []),
    ...(caps.get(m.id) ?? []),
  ]).has("can_view_vehicles"));
  const linked = new Set<string>();
  for (const ids of chunks(allowed.map(m => m.identity_id))) {
    const { data, error } = await supabase.from("identities").select("id").in("id", ids).not("line_user_id", "is", null).is("line_blocked_at", null);
    if (error) throw error;
    for (const row of data ?? []) linked.add(row.id as string);
  }
  return allowed.map(m => ({ id: m.id, name: m.display_name?.trim() || m.name, identityId: m.identity_id, lineLinked: linked.has(m.identity_id) }));
}

/** 鳴らさない人に選べる人。在籍中の全員。 */
export async function loadAlertPeople(orgId: string): Promise<AlertPerson[]> {
  const rows = await fetchAllRows<{ id: string; name: string; display_name: string | null }>((from, to) =>
    supabase.from("drivers").select("id, name, display_name").eq("org_id", orgId).eq("status", "active").order("name").order("id").range(from, to));
  return rows.map(d => ({ id: d.id, name: d.display_name?.trim() || d.name }));
}

type Times = { meeting_time: string | null; end_time: string | null };

async function loadWorks(orgId: string, dates: string[]): Promise<AlertWork[]> {
  const [shifts, members] = await Promise.all([
    fetchAllRows<{ driver_id: string; shift_date: string; cycle_no: number | null; courses: unknown } & Times>((from, to) => supabase
      // tenant-scope-ok: courses!inner + .eq("courses.org_id", orgId) で結合先の会社を絞っている
      .from("shifts")
      .select("driver_id, shift_date, cycle_no, meeting_time, end_time, courses!inner(org_id, name, summary_title, meeting_time, end_time, course_cycles(cycle_no, meeting_time, end_time))")
      .in("shift_date", dates).eq("courses.org_id", orgId).not("driver_id", "is", null)
      .order("id").range(from, to)),
    fetchAllRows<{ driver_id: string; spot_jobs: unknown }>((from, to) => supabase
      // tenant-scope-ok: spot_jobs!inner + .eq("spot_jobs.org_id", orgId) で結合先の会社を絞っている
      .from("spot_job_members")
      .select("driver_id, spot_jobs!inner(org_id, title, job_date, status, meeting_time, end_time)")
      .in("spot_jobs.job_date", dates).eq("spot_jobs.org_id", orgId).neq("spot_jobs.status", "cancelled").not("driver_id", "is", null)
      .order("id").range(from, to)),
  ]);
  const works: AlertWork[] = [];
  for (const shift of shifts) {
    const course = one(shift.courses as (Times & { name: string; summary_title: string | null; course_cycles?: (Times & { cycle_no: number })[] }) | null);
    if (!course) continue;
    const cycle = course.course_cycles?.find(c => c.cycle_no === shift.cycle_no);
    works.push({
      driverId: shift.driver_id, date: shift.shift_date, label: course.summary_title?.trim() || course.name,
      startTime: effectiveTime(shift.meeting_time, cycle?.meeting_time, course.meeting_time),
      endTime: effectiveTime(shift.end_time, cycle?.end_time, course.end_time),
    });
  }
  for (const member of members) {
    const job = one(member.spot_jobs as (Times & { title: string; job_date: string }) | null);
    if (job) works.push({ driverId: member.driver_id, date: job.job_date, label: job.title, startTime: job.meeting_time, endTime: job.end_time });
  }
  return works;
}

type Kind = "alert_check_in" | "alert_parking";
const TITLE: Record<Kind, string> = { alert_check_in: "出勤していない人がいます", alert_parking: "駐車の記録がない人がいます" };
const MAX_LINES = 20;

/** 1社分を確認し、まだ知らせていない人だけを1通にまとめて届ける。 */
export async function sendOperatorAlerts(orgId: string, row: Record<string, unknown>, now = Date.now()): Promise<{ checkIn: number; parking: number; reason?: string }> {
  const settings = operatorAlertFromRow(row);
  const chosen = new Set((row.alert_recipient_ids as string[] | null) ?? []);
  if (!chosen.size) return { checkIn: 0, parking: 0, reason: "no_recipients" };

  const muted = new Set((row.alert_muted_driver_ids as string[] | null) ?? []);
  const heard = (subject: AlertSubject) => !muted.has(subject.driverId);
  const dates = [...new Set([48, 24, 0].map(hours => jstDate(now - hours * HOUR)))];
  const [works, rows] = await Promise.all([
    loadWorks(orgId, dates),
    fetchAllRows<{ id: string; recorded_by: string; started_at: string; status: string }>((from, to) => supabase
      .from("vehicle_sessions").select("id, recorded_by, started_at, status")
      .eq("org_id", orgId).eq("purpose", "work").not("recorded_by", "is", null)
      .gte("started_at", new Date(now - 72 * HOUR).toISOString()).order("id").range(from, to)),
  ]);
  const sessions: AlertSession[] = rows.map(s => ({ id: s.id, driverId: s.recorded_by, startedAt: s.started_at, open: s.status === "open" }));
  const found: Record<Kind, AlertSubject[]> = {
    alert_check_in: lateCheckIns(settings, works, sessions, now).filter(heard),
    alert_parking: missingParking(settings, works, sessions, now).filter(heard),
  };
  const result = { checkIn: 0, parking: 0 };
  if (!found.alert_check_in.length && !found.alert_parking.length) return result;

  const known = await fetchAllRows<{ kind: string; payload: { subjects?: string[] } | null }>((from, to) => supabase
    .from("notifications").select("id, kind, payload").eq("org_id", orgId).in("kind", Object.keys(TITLE))
    .gte("created_at", new Date(now - 72 * HOUR).toISOString()).order("id").range(from, to));
  const told = new Set(known.flatMap(n => (n.payload?.subjects ?? []).map(key => `${n.kind}:${key}`)));
  for (const kind of Object.keys(TITLE) as Kind[]) found[kind] = found[kind].filter(subject => !told.has(`${kind}:${subject.key}`));
  const subjects = [...found.alert_check_in, ...found.alert_parking];
  if (!subjects.length) return result;

  const recipients = (await loadAlertCandidates(orgId)).filter(candidate => chosen.has(candidate.id));
  if (!recipients.length) return { ...result, reason: "no_recipients" };
  const names = new Map<string, string>();
  for (const ids of chunks([...new Set(subjects.map(s => s.driverId))])) {
    // 退職した人はここで外れる
    const { data, error } = await supabase.from("drivers").select("id, name, display_name").eq("org_id", orgId).eq("status", "active").in("id", ids);
    if (error) throw error;
    for (const d of data ?? []) names.set(d.id as string, (d.display_name as string | null)?.trim() || (d.name as string));
  }

  for (const kind of Object.keys(TITLE) as Kind[]) {
    const people = found[kind].filter(subject => names.has(subject.driverId));
    if (!people.length) continue;
    const lines = people.slice(0, MAX_LINES).map(({ driverId, at, label }) => {
      const day = jstDate(at) === jstDate(now) ? "" : `${formatMonthDayWeekdayJP(jstDate(at))} `;
      return `${names.get(driverId)}（${label ? `${label}・${day}${jstTime(at)}集合` : `${day}${jstTime(at)}に出勤`}）`;
    });
    if (people.length > MAX_LINES) lines.push(`ほか${people.length - MAX_LINES}人`);
    const keys = people.map(subject => subject.key);
    const digest = createHash("sha256").update([...keys].sort().join("\n")).digest("hex").slice(0, 24);
    await dispatchNotifications(orgId, recipients.map(recipient => ({
      driverId: recipient.id, identityId: recipient.identityId, kind, title: TITLE[kind], body: lines.join("\n"),
      payload: { subjects: keys }, dedupeKey: `${orgId}:${kind}:${digest}:${recipient.id}`,
    })));
    result[kind === "alert_check_in" ? "checkIn" : "parking"] = people.length;
  }
  return result;
}
