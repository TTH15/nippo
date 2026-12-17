// 「誰が変えたか」に答えるための履歴。画面からの変更もAIからの変更も、同じ shift_change_logs に残っている。
import { supabase } from "@/server/db/client";
import { entityText } from "@/lib/entity";
import { assertScope, canSeeVehicles, type ActorContext } from "./actor";
import { SCHEMA_VERSION } from "./businessData";
import { loadEntities, nameOf } from "./entities";

const MAX_ROWS = 50;
const DRIVER = ["assign_driver", "clear_driver"], VEHICLE = ["assign_vehicle", "correct_vehicle"];
// driver_id は、シフトメモの反映が残す形。
type Value = { driverId?: string | null; driver_id?: string | null; vehicleId?: string | null; usesExternalVehicle?: boolean; label?: string; state?: string | null; requiredCount?: number | null };
type LogRow = { created_at: string; actor_driver_id: string | null; action: string; shift_date: string | null; course_id: string | null; cycle_no: number | null; slot: number | null; before: Value | null; after: Value | null };

const requirementLabel = (value: Value | null) => value?.state === "working" ? `${value.requiredCount}人`
  : value?.state === "closed" ? "休業" : value?.state === "undecided" ? "未確定" : "指定なし";

/** シフトを管理する人だけ。車両を見られない接続には配車を含めない。 */
export async function getShiftChangeHistory(actor: ActorContext, input: { from?: string; to?: string; courseId?: string }) {
  assertScope(actor, "shifts:write");
  let query = supabase.from("shift_change_logs").select("created_at, actor_driver_id, action, shift_date, course_id, cycle_no, slot, before, after")
    .eq("org_id", actor.orgId).in("action", [...DRIVER, "set_requirement", ...(canSeeVehicles(actor) ? VEHICLE : [])]);
  if (input.from) query = query.gte("shift_date", input.from);
  if (input.to) query = query.lte("shift_date", input.to);
  if (input.courseId) query = query.eq("course_id", input.courseId);
  const { data, error } = await query.order("created_at", { ascending: false }).order("id").limit(MAX_ROWS + 1);
  if (error) throw error;
  const rows = (data ?? []) as LogRow[];
  const values = rows.flatMap(row => [row.before, row.after]);
  const entities = await loadEntities(actor.orgId, {
    drivers: [...rows.map(row => row.actor_driver_id), ...values.map(value => value?.driverId ?? value?.driver_id)], courses: rows.map(row => row.course_id), vehicles: values.map(value => value?.vehicleId),
  }, false);
  const named = (id: string | null | undefined, none: string) => { const found = id ? entities.get(id) : undefined; return found ? entityText(found) : id ? "不明" : none; };
  const label = (action: string, value: Value | null) => action === "set_requirement" ? requirementLabel(value)
    : VEHICLE.includes(action) ? value?.usesExternalVehicle || value?.label === "他社車両" ? "他社車両" : named(value?.vehicleId, "車両なし")
      : named(value?.driverId ?? value?.driver_id, "担当なし");
  return {
    schemaVersion: SCHEMA_VERSION, truncated: rows.length > MAX_ROWS,
    items: rows.slice(0, MAX_ROWS).map(row => ({
      at: row.created_at, by: nameOf(entities, row.actor_driver_id) || null, date: row.shift_date, course: named(row.course_id, "コースなし"), cycleNo: row.cycle_no ?? 0, slot: row.slot,
      what: row.action === "set_requirement" ? "必要人数" : VEHICLE.includes(row.action) ? "車両" : "担当者", before: label(row.action, row.before), after: label(row.action, row.after),
    })),
  };
}
