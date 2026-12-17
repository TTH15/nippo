import { supabase } from "@/server/db/client";
import type { Entity } from "@/lib/components/EntityLabel";
import { loadEntities, nameOf } from "./entities";
import type { McpChangeRow } from "@/lib/mcp/types";

const MAX_ROWS = 50;
type LogRow = {
  id: string; created_at: string; actor_driver_id: string; mcp_connection_id: string; action: string;
  shift_date: string; course_id: string; cycle_no: number | null; slot: number | null; before: Value | null; after: Value | null;
};
type Value = { driverId?: string | null; vehicleId?: string | null; usesExternalVehicle?: boolean; state?: string | null; requiredCount?: number | null };

const requirementLabel = (value: Value | null) => value?.state === "working" ? `${value.requiredCount}人`
  : value?.state === "closed" ? "休業" : value?.state === "undecided" ? "未確定" : "指定なし";

/** AIアプリからの変更を新しい順に返す。driverId を渡すと本人の接続からの変更だけ。 */
export async function loadRecentChanges(orgId: string, driverId: string | null, withPhotos: boolean): Promise<McpChangeRow[]> {
  let query = supabase.from("shift_change_logs")
    .select("id, created_at, actor_driver_id, mcp_connection_id, action, shift_date, course_id, cycle_no, slot, before, after")
    .eq("org_id", orgId).not("mcp_connection_id", "is", null);
  if (driverId) query = query.eq("actor_driver_id", driverId);
  const { data, error } = await query.order("created_at", { ascending: false }).order("id").limit(MAX_ROWS);
  if (error) throw error;
  const rows = (data ?? []) as LogRow[];
  if (!rows.length) return [];
  const values = rows.flatMap(row => [row.before, row.after]);
  const [entities, connections] = await Promise.all([
    loadEntities(orgId, { drivers: [...rows.map(row => row.actor_driver_id), ...values.map(value => value?.driverId)], courses: rows.map(row => row.course_id), vehicles: values.map(value => value?.vehicleId) }, withPhotos),
    supabase.from("mcp_connections").select("id, client_name").eq("org_id", orgId).in("id", [...new Set(rows.map(row => row.mcp_connection_id))]),
  ]);
  if (connections.error) throw connections.error;
  const clients = new Map((connections.data ?? []).map(row => [row.id, row.client_name]));
  const text = (value: string): Entity => ({ type: "text", text: value });
  const label = (action: string, value: Value | null): Entity => action === "set_requirement" ? text(requirementLabel(value))
    : action === "assign_vehicle" ? value?.usesExternalVehicle ? { type: "slot", of: "vehicle", text: "他社車両" } : value?.vehicleId ? entities.get(value.vehicleId) ?? text("不明な車両") : { type: "slot", of: "vehicle", text: "車両なし", dashed: true }
      : value?.driverId ? entities.get(value.driverId) ?? text("不明な担当者") : { type: "slot", of: "driver", text: "担当なし", dashed: true };
  return rows.map(row => ({
    id: row.id, at: row.created_at, memberName: nameOf(entities, row.actor_driver_id), clientName: clients.get(row.mcp_connection_id) ?? "",
    date: row.shift_date, course: entities.get(row.course_id) ?? text("不明なコース"),
    frame: [row.cycle_no ? `C${row.cycle_no}` : "", row.slot ? `枠${row.slot}` : "必要人数"].filter(Boolean).join(" "),
    before: label(row.action, row.before), after: label(row.action, row.after),
  }));
}
