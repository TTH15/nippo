// 会社のルール。運営者の誰がどのAIを使っても、同じ前提を渡す。
import { supabase } from "@/server/db/client";
import { todayJST } from "@/lib/date";
import type { Entity } from "@/lib/components/EntityLabel";
import { parseRuleText, plainRuleText } from "@/lib/mcp/ruleText";
import type { McpRuleRow } from "@/lib/mcp/types";
import { assertScope, McpToolError, type ActorContext } from "./actor";
import { byIds, SCHEMA_VERSION } from "./businessData";
import { loadEntities, nameOf } from "./entities";
import { toWriteError } from "./writes";

export type RuleCheck = { kind: "driver_not_on_course"; driverIds: string[]; courseIds: string[] } | { kind: "vehicle_only_for"; vehicleIds: string[]; driverIds: string[] };
export type RuleInput = { ruleId?: string; version?: number; body: string; strength: "must" | "prefer"; validUntil?: string | null; check?: RuleCheck | null };
type Row = {
  id: string; body: string; strength: "must" | "prefer"; check_kind: RuleCheck["kind"] | null; driver_ids: string[]; course_ids: string[]; vehicle_ids: string[];
  valid_until: string | null; version: number;
};

/** 期限が切れたルールは渡さない。件数は保存時に100件までに抑えている。 */
async function loadRows(orgId: string): Promise<Row[]> {
  const { data, error } = await supabase.from("org_operating_rules")
    .select("id, body, strength, check_kind, driver_ids, course_ids, vehicle_ids, valid_until, version")
    .eq("org_id", orgId).is("deleted_at", null).or(`valid_until.is.null,valid_until.gte.${todayJST()}`).order("created_at").order("id").limit(200);
  if (error) throw error;
  return (data ?? []) as Row[];
}

const checkOf = (row: Row): RuleCheck | null => row.check_kind === "driver_not_on_course" ? { kind: row.check_kind, driverIds: row.driver_ids, courseIds: row.course_ids }
  : row.check_kind === "vehicle_only_for" ? { kind: row.check_kind, vehicleIds: row.vehicle_ids, driverIds: row.driver_ids } : null;

export async function loadCompanyRules(actor: ActorContext) {
  assertScope(actor, "shifts:read");
  return (await loadRows(actor.orgId)).map(row => ({
    ruleId: row.id, version: row.version, body: row.body, strength: row.strength, validUntil: row.valid_until, check: checkOf(row),
  }));
}

export async function saveCompanyRule(actor: ActorContext, input: RuleInput) {
  assertScope(actor, "rules:write");
  if (!input.ruleId !== (input.version === undefined)) throw new McpToolError("VALIDATION_ERROR", "直すときは ruleId と version の両方を指定してください");
  if (plainRuleText(input.body).length > 200) throw new McpToolError("VALIDATION_ERROR", "ルールは200文字以内の1文にしてください");
  const { kind, ...targets } = input.check ?? { kind: null };
  const { data, error } = await supabase.rpc("mcp_save_rule", {
    p_org: actor.orgId, p_actor: actor.driverId, p_connection: actor.connectionId, p_request: actor.requestId, p_rule: input.ruleId ?? null, p_version: input.version ?? null,
    p_value: { body: input.body, strength: input.strength, validUntil: input.validUntil ?? null, checkKind: kind, ...targets },
  });
  if (error) throw toWriteError(error);
  const saved = data as { id: string; version: number };
  return { schemaVersion: SCHEMA_VERSION, saved: { ruleId: saved.id, version: saved.version, body: input.body, strength: input.strength, validUntil: input.validUntil ?? null, enforced: !!input.check } };
}

export async function deleteCompanyRule(actor: ActorContext, input: { ruleId: string; version: number }) {
  assertScope(actor, "rules:write");
  const { error } = await supabase.rpc("mcp_delete_rule", {
    p_org: actor.orgId, p_actor: actor.driverId, p_connection: actor.connectionId, p_request: actor.requestId, p_rule: input.ruleId, p_version: input.version,
  });
  if (error) throw toWriteError(error);
  return { schemaVersion: SCHEMA_VERSION, deleted: { ruleId: input.ruleId } };
}

type LogRow = { id: number; rule_id: string; created_at: string; actor_driver_id: string | null; previous: string | null; mcp_connections: { client_name: string } | { client_name: string }[] | null };
const loadLogs = (orgId: string, ruleIds: string[]) => byIds<LogRow>(ruleIds, (slice, from, to) => supabase.from("org_operating_rule_logs")
  .select("id, rule_id, created_at, actor_driver_id, previous:before->>version, mcp_connections(client_name)").eq("org_id", orgId).in("rule_id", slice).order("id", { ascending: false }).range(from, to));

/** 画面用。人・コース・車両は、チップやナンバープレートで描ける形に直す。 */
export async function loadRuleRows(orgId: string, withPhotos: boolean): Promise<McpRuleRow[]> {
  const rows = (await loadRows(orgId)).map(row => ({ row, parts: parseRuleText(row.body) }));
  if (!rows.length) return [];
  const logs = await loadLogs(orgId, rows.map(({ row }) => row.id));
  const mentioned = (type: "driver" | "course" | "vehicle") => rows.flatMap(({ parts }) => parts.flatMap(part => part.type === type ? [part.id] : []));
  const entities = await loadEntities(orgId, {
    drivers: [...mentioned("driver"), ...rows.flatMap(({ row }) => row.driver_ids), ...logs.map(log => log.actor_driver_id)],
    courses: [...mentioned("course"), ...rows.flatMap(({ row }) => row.course_ids)], vehicles: [...mentioned("vehicle"), ...rows.flatMap(({ row }) => row.vehicle_ids)],
  }, withPhotos);
  const list = (ids: string[]): Entity[] => ids.map(id => entities.get(id) ?? { type: "text", text: "不明" });
  return rows.map(({ row, parts }) => ({
    id: row.id, version: row.version, must: row.strength === "must", validUntil: row.valid_until,
    history: logs.filter(log => log.rule_id === row.id).slice(0, 10).map(log => ({
      id: String(log.id), kind: log.previous === null ? "created" : "updated", at: log.created_at, memberName: nameOf(entities, log.actor_driver_id) || "不明",
      clientName: (Array.isArray(log.mcp_connections) ? log.mcp_connections[0] : log.mcp_connections)?.client_name ?? "",
    })),
    body: parts.map((part): Entity => (part.type === "text" ? undefined : entities.get(part.id)) ?? { type: "text", text: part.text }),
    check: row.check_kind === "driver_not_on_course" ? { kind: row.check_kind, subjects: list(row.driver_ids), targets: list(row.course_ids) }
      : row.check_kind === "vehicle_only_for" ? { kind: row.check_kind, subjects: list(row.vehicle_ids), targets: list(row.driver_ids) } : null,
  }));
}
