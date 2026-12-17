// 外部AIへ渡す業務データの読み取り。DBの行をそのまま返さず、必要な項目だけのDTOに詰め替える。
// 会社はActorContextから決め、引数では受け取らない。
import { LOAN_REASON, loanReason } from "@/lib/vehicleUnavailability";
import { fetchAllRows, IN_CLAUSE_BATCH_SIZE } from "@/server/aggregation/pagination";
import { supabase } from "@/server/db/client";
import { loadSpotVehicleUse } from "@/server/spotJobs";
import { isMemberInPeriod, type DriverMembershipPeriod } from "@/lib/drivers/activePeriod";
import { todayJST } from "@/lib/date";
import { datesBetween, framesOf, loadReadiness, loadReadinessSettings } from "@/server/shifts/readinessData";
import { resolveStaffing, shiftDate, type StaffingBaseline, type StaffingRequirement } from "@/server/shifts/readiness";
import { assertScope, assertVehicleAccess, canSeeVehicles, McpToolError, type ActorContext } from "./actor";

export const SCHEMA_VERSION = "1";
export const MAX_DAYS = 31;
const MAX_ASSIGNMENTS = 3000;

type CourseRow = Parameters<typeof framesOf>[0][number] & { group_id: string | null };
type DriverRow = DriverMembershipPeriod & {
  id: string; name: string | null; display_name: string | null; works_as_driver: boolean | null; role: string | null;
  driver_identities: { driver_courses: { course_id: string; cycle_no: number | null }[] | null }[] | null;
};
type VehicleRow = {
  id: string; number_prefix: string | null; number_class: string | null; number_hiragana: string | null; number_numeric: string | null;
  manufacturer: string | null; brand: string | null; is_disposed: boolean | null; is_unavailable: boolean | null;
};
type AssignmentRow = {
  id: string; shift_date: string; course_id: string; cycle_no: number | null; slot: number | null; driver_id: string | null;
  vehicle_id: string | null; uses_external_vehicle: boolean | null;
};

const envelope = () => ({ schemaVersion: SCHEMA_VERSION, timezone: "Asia/Tokyo", asOf: new Date().toISOString() });
const driverName = (driver: Pick<DriverRow, "name" | "display_name">) => (driver.name || driver.display_name || "").trim();
const worksAsDriver = (driver: DriverRow) => driver.works_as_driver === true || driver.role === "DRIVER";
export const plateOf = (vehicle: Pick<VehicleRow, "number_prefix" | "number_class" | "number_hiragana" | "number_numeric">) => [vehicle.number_prefix, vehicle.number_class, vehicle.number_hiragana, vehicle.number_numeric].filter(Boolean).join(" ");
const modelOf = (vehicle: VehicleRow) => [vehicle.manufacturer, vehicle.brand].filter(Boolean).join(" ") || null;

const isDate = (value: string) => {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  return !!parsed && !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
};
export function assertPeriod(from: string, to: string) {
  if (!isDate(from) || !isDate(to)) throw new McpToolError("VALIDATION_ERROR", "日付は YYYY-MM-DD で指定してください");
  if (from > to) throw new McpToolError("VALIDATION_ERROR", "開始日は終了日以前にしてください");
  if (to > shiftDate(from, MAX_DAYS - 1)) throw new McpToolError("VALIDATION_ERROR", `期間は${MAX_DAYS}日以内で指定してください`);
}

export async function byIds<T>(ids: string[], query: (ids: string[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += IN_CLAUSE_BATCH_SIZE) {
    const slice = ids.slice(i, i + IN_CLAUSE_BATCH_SIZE);
    rows.push(...await fetchAllRows<T>((from, to) => query(slice, from, to)));
  }
  return rows;
}

const loadCourses = (orgId: string) => fetchAllRows<CourseRow>((from, to) => supabase.from("courses")
  .select("id, name, group_id, uses_cycles, archived_at, meeting_place, meeting_time, arrival_time, end_time, course_cycles(cycle_no, label, meeting_place, meeting_time, arrival_time, end_time, active)")
  .eq("org_id", orgId).order("id").range(from, to));
const loadGroups = (orgId: string) => fetchAllRows<{ id: string; name: string; carriers: { name: string } | { name: string }[] | null }>((from, to) => supabase.from("course_groups")
  .select("id, name, carriers(name)").eq("org_id", orgId).order("id").range(from, to));
const carrierName = (group: { carriers: { name: string } | { name: string }[] | null }) => (Array.isArray(group.carriers) ? group.carriers[0] : group.carriers)?.name ?? null;
const loadDrivers = (orgId: string) => fetchAllRows<DriverRow>((from, to) => supabase.from("drivers")
  .select("id, name, display_name, role, status, works_as_driver, active_from_month, active_until_month, created_at, driver_identities(driver_courses(course_id, cycle_no))")
  .eq("org_id", orgId).order("id").range(from, to));
const loadVehicles = (orgId: string) => fetchAllRows<VehicleRow>((from, to) => supabase.from("vehicles")
  .select("id, number_prefix, number_class, number_hiragana, number_numeric, manufacturer, brand, is_disposed, is_unavailable")
  .eq("owner_org_id", orgId).order("id").range(from, to));
const loadAssignments = (courseIds: string[], start: string, end: string) => byIds<AssignmentRow>(courseIds, (slice, from, to) => supabase
  // tenant-scope-ok: courseIds は呼び出し元が自社の courses（org_id）から作った集合
  .from("shifts").select("id, shift_date, course_id, cycle_no, slot, driver_id, vehicle_id, uses_external_vehicle")
  .in("course_id", slice).gte("shift_date", start).lte("shift_date", end).order("shift_date").order("id").range(from, to));

export async function getShiftContext(actor: ActorContext, input: { from: string; to: string; courseIds?: string[] }) {
  assertScope(actor, "shifts:read");
  assertPeriod(input.from, input.to);
  const [allCourses, allDrivers, groups] = await Promise.all([loadCourses(actor.orgId), loadDrivers(actor.orgId), loadGroups(actor.orgId)]);
  const wanted = input.courseIds ? new Set(input.courseIds) : null;
  const courses = wanted ? allCourses.filter(course => wanted.has(course.id)) : allCourses;
  // 他社のコースIDも、存在しないIDと同じ扱いにする。
  if (wanted && courses.length !== wanted.size) throw new McpToolError("VALIDATION_ERROR", "対象のコースが見つかりません");
  const courseIds = courses.map(course => course.id);
  const courseSet = new Set(courseIds);
  const driverById = new Map(allDrivers.map(driver => [driver.id, driver]));

  const [assignmentRows, baselineRows, requirementRows] = await Promise.all([
    loadAssignments(courseIds, input.from, input.to),
    fetchAllRows<{ course_id: string; cycle_no: number; weekday: number; state: StaffingBaseline["state"]; required_count: number | null }>((from, to) =>
      supabase.from("shift_staffing_baselines").select("course_id, cycle_no, weekday, state, required_count").eq("org_id", actor.orgId).order("id").range(from, to)),
    fetchAllRows<{ shift_date: string; course_id: string; cycle_no: number; state: StaffingRequirement["state"]; required_count: number | null }>((from, to) =>
      supabase.from("shift_staffing_requirements").select("shift_date, course_id, cycle_no, state, required_count").eq("org_id", actor.orgId)
        .gte("shift_date", input.from).lte("shift_date", input.to).order("shift_date").order("id").range(from, to)),
  ]);
  // 他社の人を指す壊れた行は渡さない。
  const assignments = assignmentRows.filter(row => !row.driver_id || driverById.has(row.driver_id));
  if (assignments.length > MAX_ASSIGNMENTS) throw new McpToolError("VALIDATION_ERROR", "件数が多すぎます。期間かコースを絞ってください");

  const assignedDrivers = new Set(assignments.map(row => row.driver_id));
  const drivers = allDrivers.filter(driver => worksAsDriver(driver) && (isMemberInPeriod(driver, input.from, input.to) || assignedDrivers.has(driver.id)));
  const requests = await byIds<{ driver_id: string; request_date: string; slot_id: string | null }>(drivers.map(driver => driver.id), (slice, from, to) => supabase
    // tenant-scope-ok: slice は自社の drivers（org_id）から作った集合
    .from("shift_requests").select("id, driver_id, request_date, slot_id").in("driver_id", slice)
    .gte("request_date", input.from).lte("request_date", input.to).order("request_date").order("id").range(from, to));
  const slotIds = [...new Set(requests.flatMap(request => request.slot_id ? [request.slot_id] : []))];
  const slots = new Map((await byIds<{ id: string; name: string }>(slotIds, (slice, from, to) => supabase
    // tenant-scope-ok: 自社の希望休が参照する便の名前だけ。便は共有マスタ
    .from("shift_request_slots").select("id, name").in("id", slice).order("id").range(from, to))).map(slot => [slot.id, slot.name]));

  const assignedCourses = new Set(assignments.map(row => row.course_id));
  const frames = framesOf(courses);
  // 鍵の形は resolveStaffing の参照に合わせる。
  const baselines = new Map(baselineRows.map((row): [string, StaffingBaseline] => [`${row.course_id}|${row.cycle_no ?? 0}|${row.weekday}`,
    { courseId: row.course_id, cycleNo: row.cycle_no ?? 0, weekday: row.weekday, state: row.state, requiredCount: row.required_count }]));
  const requirements = new Map(requirementRows.map((row): [string, StaffingRequirement] => [`${row.shift_date}|${row.course_id}|${row.cycle_no ?? 0}`,
    { date: row.shift_date, courseId: row.course_id, cycleNo: row.cycle_no ?? 0, state: row.state, requiredCount: row.required_count }]));
  const showVehicles = canSeeVehicles(actor);
  const ownVehicles = new Set(showVehicles ? (await loadVehicles(actor.orgId)).map(vehicle => vehicle.id) : []);

  return {
    ...envelope(),
    period: { from: input.from, to: input.to },
    courseGroups: groups.map(group => ({ id: group.id, name: group.name, carrier: carrierName(group) })),
    courses: courses.filter(course => !course.archived_at || assignedCourses.has(course.id)).map(course => ({
      id: course.id, name: course.name ?? "", groupId: course.group_id, archived: !!course.archived_at,
      cycles: frames.filter(frame => frame.courseId === course.id).map(frame => ({ cycleNo: frame.cycleNo, label: frame.cycleLabel })),
    })),
    drivers: drivers.map(driver => ({
      id: driver.id, name: driverName(driver),
      eligibleCourses: (driver.driver_identities ?? []).flatMap(identity => identity.driver_courses ?? [])
        .filter(link => courseSet.has(link.course_id)).map(link => ({ courseId: link.course_id, cycleNo: link.cycle_no ?? 0 })),
    })),
    requirements: datesBetween(input.from, input.to).flatMap(date => frames.map(frame => {
      const staffing = resolveStaffing(date, frame.courseId, frame.cycleNo, requirements, baselines);
      // 未登録を「未確定」や「0人」に丸めない。
      return { date, courseId: frame.courseId, cycleNo: frame.cycleNo, state: staffing.from === "none" ? "unset" as const : staffing.state, requiredCount: staffing.requiredCount,
        source: staffing.from };
    })),
    assignments: assignments.map(row => ({
      date: row.shift_date, courseId: row.course_id, cycleNo: row.cycle_no ?? 0, slot: row.slot ?? 1, driverId: row.driver_id,
      ...(showVehicles ? { vehicleId: !row.uses_external_vehicle && row.vehicle_id && ownVehicles.has(row.vehicle_id) ? row.vehicle_id : null, usesExternalVehicle: row.uses_external_vehicle === true } : {}),
    })),
    dayOffRequests: requests.map(request => ({
      date: request.request_date, driverId: request.driver_id, allDay: !request.slot_id, slotName: request.slot_id ? slots.get(request.slot_id) ?? null : null,
    })),
  };
}

export async function getOperationSummary(actor: ActorContext, input: { from?: string; to?: string }) {
  assertScope(actor, "shifts:read");
  const today = todayJST();
  const settings = await loadReadinessSettings(supabase, actor.orgId);
  const from = input.from ?? today;
  const to = input.to ?? shiftDate(from, Math.min(settings.horizonDays, MAX_DAYS - 1));
  assertPeriod(from, to);
  if (from < today) throw new McpToolError("VALIDATION_ERROR", "当日以降の日付を指定してください");
  const result = await loadReadiness(supabase, { orgId: actor.orgId, start: from, end: to, settings });
  if (result.unavailable) throw new McpToolError("UNAVAILABLE", "不足・未配車の状況を取得できませんでした");
  const counts: Record<string, number> = {};
  for (const item of result.items) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
  return {
    ...envelope(), period: { from, to }, counts,
    items: result.items.map(item => ({
      kind: item.kind, severity: item.severity, date: item.date, dueDate: item.dueDate, detail: item.detail,
      courseId: item.courseId, courseName: item.courseId ? result.courseNames[item.courseId] ?? null : null,
      cycleNo: item.cycleNo, cycleLabel: result.cycleLabels[`${item.courseId}|${item.cycleNo}`] ?? null,
      driverId: item.driverId, driverName: item.driverId ? result.driverNames[item.driverId] ?? null : null,
    })),
  };
}

export async function getVehicleAvailability(actor: ActorContext, input: { date: string }) {
  assertVehicleAccess(actor);
  assertPeriod(input.date, input.date);
  const [courses, allVehicles] = await Promise.all([loadCourses(actor.orgId), loadVehicles(actor.orgId)]);
  const vehicles = allVehicles.filter(vehicle => !vehicle.is_disposed);
  const [assignments, spotUse, loans] = await Promise.all([
    loadAssignments(courses.map(course => course.id), input.date, input.date),
    loadSpotVehicleUse(actor.orgId, { start: input.date, end: input.date }),
    byIds<{ vehicle_id: string; note: string | null }>(vehicles.map(vehicle => vehicle.id), (slice, from, to) => supabase.from("vehicle_loans")
      // tenant-scope-ok: slice は自社の vehicles（owner_org_id）から作った集合
      .select("id, vehicle_id, note").in("vehicle_id", slice).eq("loan_date", input.date).order("id").range(from, to)),
  ]);
  const loaned = new Set(loans.filter(loan => loanReason(loan.note) === LOAN_REASON).map(loan => loan.vehicle_id));
  const stopped = new Set(loans.filter(loan => loanReason(loan.note) !== LOAN_REASON).map(loan => loan.vehicle_id));
  const usedInSpotJobs = new Set(spotUse.map(use => use.vehicleId));
  const courseNames = new Map(courses.map(course => [course.id, course.name ?? ""]));
  const showShifts = actor.scopes.has("shifts:read");
  return {
    ...envelope(), date: input.date,
    vehicles: vehicles.map(vehicle => {
      const assigned = assignments.filter(row => row.vehicle_id === vehicle.id && !row.uses_external_vehicle);
      return {
        id: vehicle.id, plate: plateOf(vehicle), model: modelOf(vehicle),
        status: vehicle.is_unavailable || stopped.has(vehicle.id) ? "unavailable" : loaned.has(vehicle.id) ? "loaned" : assigned.length || usedInSpotJobs.has(vehicle.id) ? "assigned" : "available",
        // 同じ日の別の便で同じ車を使うことはある。割当済み＝使えない、とは限らない。
        assignments: showShifts ? assigned.map(row => ({ courseId: row.course_id, courseName: courseNames.get(row.course_id) ?? "", cycleNo: row.cycle_no ?? 0, slot: row.slot ?? 1 })) : undefined,
      };
    }),
  };
}

const normalize = (value: string) => value.normalize("NFKC").replace(/[\s・･\-ー]/g, "").toLowerCase();
export function matchEntities(query: string, candidates: { id: string; names: string[] }[]) {
  const needle = normalize(query);
  if (!needle) return { status: "not_found" as const, candidates: [] };
  const exact = candidates.filter(candidate => candidate.names.some(name => normalize(name) === needle));
  const found = exact.length ? exact : candidates.filter(candidate => candidate.names.some(name => normalize(name).includes(needle)));
  // 部分一致は1件でも確定とみなさない。
  const status = !found.length ? "not_found" as const : exact.length === 1 ? "matched" as const : "ambiguous" as const;
  return { status, candidates: found.slice(0, 10).map(candidate => ({ id: candidate.id, name: candidate.names[0] })) };
}

export async function resolveEntities(actor: ActorContext, input: { type: "driver" | "course" | "course_group" | "vehicle"; queries: string[] }) {
  if (input.type === "vehicle") assertVehicleAccess(actor); else assertScope(actor, "shifts:read");
  let candidates: { id: string; names: string[] }[];
  if (input.type === "driver") {
    const today = todayJST();
    candidates = (await loadDrivers(actor.orgId)).filter(driver => worksAsDriver(driver) && driver.status === "active" && isMemberInPeriod(driver, today, today))
      .map(driver => ({ id: driver.id, names: [driverName(driver), driver.display_name?.trim() ?? ""].filter(Boolean) }));
  } else if (input.type === "course") {
    candidates = (await loadCourses(actor.orgId)).filter(course => !course.archived_at).map(course => ({ id: course.id, names: [course.name ?? ""].filter(Boolean) }));
  } else if (input.type === "course_group") {
    candidates = (await loadGroups(actor.orgId)).map(group => ({ id: group.id, names: [group.name, [carrierName(group), group.name].filter(Boolean).join(" ")] }));
  } else {
    candidates = (await loadVehicles(actor.orgId)).filter(vehicle => !vehicle.is_disposed)
      .map(vehicle => ({ id: vehicle.id, names: [plateOf(vehicle), vehicle.number_numeric ?? ""].filter(Boolean) }));
  }
  return { ...envelope(), type: input.type, results: input.queries.map(query => ({ query, ...matchEntities(query, candidates) })) };
}

export type AssignmentWarning = {
  kind: "day_off" | "same_day_assignment" | "not_eligible" | "outside_membership" | "vehicle_shared";
  date: string; courseId: string; cycleNo: number; slot?: number; driverId?: string; vehicleId?: string; slotName?: string | null;
};
type SavedAssignment = { date: string; courseId: string; cycleNo: number; slot?: number; before: Record<string, unknown>; after: Record<string, unknown> };

/** 保存した割当のうち、人が見直したほうがよい点。保存は止めない。 */
export async function loadAssignmentWarnings(actor: ActorContext, saved: SavedAssignment[]): Promise<AssignmentWarning[]> {
  assertScope(actor, "shifts:read");
  const text = (value: unknown) => typeof value === "string" ? value : null;
  const assigned = saved.filter(item => text(item.after.driverId) && item.after.driverId !== item.before.driverId);
  const dispatched = saved.filter(item => text(item.after.vehicleId) && item.after.vehicleId !== item.before.vehicleId);
  if (!assigned.length && !dispatched.length) return [];
  // 離れた日付の間まで読まない。変更は1回50件までなので日付も50個以内。
  const dates = [...new Set([...assigned, ...dispatched].map(item => item.date))];
  const [courses, drivers] = await Promise.all([loadCourses(actor.orgId), loadDrivers(actor.orgId)]);
  const driverById = new Map(drivers.map(driver => [driver.id, driver]));
  const driverIds = [...new Set(assigned.map(item => text(item.after.driverId)!))].filter(id => driverById.has(id));
  const sortedDates = [...dates].sort();
  const [assignments, spotUse, requests] = await Promise.all([
    byIds<AssignmentRow>(courses.map(course => course.id), (slice, from, to) => supabase
      // tenant-scope-ok: slice は自社の courses（org_id）から作った集合
      .from("shifts").select("id, shift_date, course_id, cycle_no, slot, driver_id, vehicle_id, uses_external_vehicle")
      .in("course_id", slice).in("shift_date", dates).order("id").range(from, to)),
    dispatched.length ? loadSpotVehicleUse(actor.orgId, { start: sortedDates[0], end: sortedDates[sortedDates.length - 1] }) : [],
    byIds<{ driver_id: string; request_date: string; slot_id: string | null; shift_request_slots: { name: string } | { name: string }[] | null }>(driverIds, (slice, from, to) => supabase
      // tenant-scope-ok: slice は自社の drivers（org_id）に含まれるものだけ
      .from("shift_requests").select("id, driver_id, request_date, slot_id, shift_request_slots(name)").in("driver_id", slice)
      .in("request_date", dates).order("id").range(from, to)),
  ]);
  const warnings: AssignmentWarning[] = [];
  const same = (row: AssignmentRow, item: SavedAssignment) => row.course_id === item.courseId && (row.cycle_no ?? 0) === item.cycleNo && (row.slot ?? 1) === item.slot;
  for (const item of assigned) {
    const driverId = text(item.after.driverId)!;
    const driver = driverById.get(driverId);
    const at = { date: item.date, courseId: item.courseId, cycleNo: item.cycleNo, slot: item.slot, driverId };
    for (const request of requests) if (request.driver_id === driverId && request.request_date === item.date) {
      const slot = Array.isArray(request.shift_request_slots) ? request.shift_request_slots[0] : request.shift_request_slots;
      warnings.push({ kind: "day_off", ...at, slotName: request.slot_id ? slot?.name ?? null : null });
    }
    // 同じコースの別の便は通常の働き方なので、別コースか同じ便の重なりだけを知らせる。
    if (assignments.some(row => row.shift_date === item.date && row.driver_id === driverId && !same(row, item)
      && (row.course_id !== item.courseId || (row.cycle_no ?? 0) === item.cycleNo))) warnings.push({ kind: "same_day_assignment", ...at });
    const eligible = (driver?.driver_identities ?? []).flatMap(identity => identity.driver_courses ?? []);
    if (!eligible.some(link => link.course_id === item.courseId && ((link.cycle_no ?? 0) === 0 || link.cycle_no === item.cycleNo))) warnings.push({ kind: "not_eligible", ...at });
    if (driver && !isMemberInPeriod(driver, item.date, item.date)) warnings.push({ kind: "outside_membership", ...at });
  }
  for (const item of dispatched) {
    const vehicleId = text(item.after.vehicleId)!;
    // 同じ人が単発案件でも同じ車に乗る日は、重なりとして知らせない
    const driverId = assignments.find(row => row.shift_date === item.date && same(row, item))?.driver_id;
    if (assignments.some(row => row.shift_date === item.date && row.vehicle_id === vehicleId && !same(row, item))
      || spotUse.some(use => use.date === item.date && use.vehicleId === vehicleId && (!use.driverId || use.driverId !== driverId))) {
      warnings.push({ kind: "vehicle_shared", date: item.date, courseId: item.courseId, cycleNo: item.cycleNo, slot: item.slot, vehicleId });
    }
  }
  return warnings;
}
