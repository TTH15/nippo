import { supabase } from "@/server/db/client";
import { plateOf } from "./businessData";
import type { McpChangeRow } from "@/lib/mcp/types";

const MAX_ROWS = 50;
type LogRow = {
  id: string; created_at: string; actor_driver_id: string; mcp_connection_id: string; action: string;
  shift_date: string; course_id: string; cycle_no: number | null; slot: number | null; before: Value | null; after: Value | null;
};
type Value = { driverId?: string | null; vehicleId?: string | null; usesExternalVehicle?: boolean; state?: string | null; requiredCount?: number | null };

const weekday = new Intl.DateTimeFormat("ja-JP", { timeZone: "UTC", weekday: "short" });
const dateLabel = (date: string) => `${date.replaceAll("-", "/")}（${weekday.format(new Date(`${date}T00:00:00Z`))}）`;
const requirementLabel = (value: Value | null) => value?.state === "working" ? `${value.requiredCount}人`
  : value?.state === "closed" ? "休業" : value?.state === "undecided" ? "未確定" : "指定なし";

/** AIアプリからの変更を新しい順に返す。driverId を渡すと本人の接続からの変更だけ。 */
export async function loadRecentChanges(orgId: string, driverId: string | null): Promise<McpChangeRow[]> {
  let query = supabase.from("shift_change_logs")
    .select("id, created_at, actor_driver_id, mcp_connection_id, action, shift_date, course_id, cycle_no, slot, before, after")
    .eq("org_id", orgId).not("mcp_connection_id", "is", null);
  if (driverId) query = query.eq("actor_driver_id", driverId);
  const { data, error } = await query.order("created_at", { ascending: false }).order("id").limit(MAX_ROWS);
  if (error) throw error;
  const rows = (data ?? []) as LogRow[];
  if (!rows.length) return [];
  const unique = (values: (string | null | undefined)[]) => [...new Set(values.filter((value): value is string => !!value))];
  const values = rows.flatMap(row => [row.before, row.after]);
  const [drivers, courses, vehicles, connections] = await Promise.all([
    supabase.from("drivers").select("id, name").eq("org_id", orgId).in("id", unique([...rows.map(row => row.actor_driver_id), ...values.map(value => value?.driverId)])),
    supabase.from("courses").select("id, name").eq("org_id", orgId).in("id", unique(rows.map(row => row.course_id))),
    supabase.from("vehicles").select("id, number_prefix, number_class, number_hiragana, number_numeric").eq("owner_org_id", orgId).in("id", unique(values.map(value => value?.vehicleId))),
    supabase.from("mcp_connections").select("id, client_name").eq("org_id", orgId).in("id", unique(rows.map(row => row.mcp_connection_id))),
  ]);
  const failed = drivers.error ?? courses.error ?? vehicles.error ?? connections.error;
  if (failed) throw failed;
  const people = new Map((drivers.data ?? []).map(row => [row.id, row.name ?? ""]));
  const courseNames = new Map((courses.data ?? []).map(row => [row.id, row.name ?? ""]));
  const plates = new Map((vehicles.data ?? []).map(row => [row.id, plateOf(row)]));
  const clients = new Map((connections.data ?? []).map(row => [row.id, row.client_name]));
  const label = (action: string, value: Value | null) => action === "set_requirement" ? requirementLabel(value)
    : action === "assign_vehicle" ? value?.usesExternalVehicle ? "他社車両" : value?.vehicleId ? plates.get(value.vehicleId) ?? "不明な車両" : "車両なし"
      : value?.driverId ? people.get(value.driverId) ?? "不明な担当者" : "担当者なし";
  return rows.map(row => ({
    id: row.id, at: row.created_at, memberName: people.get(row.actor_driver_id) ?? "", clientName: clients.get(row.mcp_connection_id) ?? "",
    target: [dateLabel(row.shift_date), courseNames.get(row.course_id) ?? "", row.cycle_no ? `C${row.cycle_no}` : "", row.slot ? `枠${row.slot}` : "必要人数"].filter(Boolean).join(" "),
    detail: `${label(row.action, row.before)} → ${label(row.action, row.after)}`,
  }));
}
