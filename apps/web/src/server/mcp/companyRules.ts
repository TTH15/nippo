// 会社のルール。運営者の誰がどのAIを使っても、同じ前提を渡す。
import { supabase } from "@/server/db/client";
import { todayJST } from "@/lib/date";
import type { Entity } from "@/lib/entity";
import { parseRuleText, plainRuleText } from "@/lib/mcp/ruleText";
import type { McpRuleRow } from "@/lib/mcp/types";
import { assertScope, McpToolError, type ActorContext } from "./actor";
import { SCHEMA_VERSION } from "./businessData";
import { loadEntities, nameOf } from "./entities";
import { toWriteError } from "./writes";

export type RuleCheck = { kind: "driver_not_on_course"; driverIds: string[]; courseIds?: string[]; groupIds?: string[] } | { kind: "vehicle_only_for"; vehicleIds: string[]; driverIds: string[] };
export type RuleInput = { ruleId?: string; version?: number; body: string; strength: "must" | "prefer"; validUntil?: string | null; check?: RuleCheck | null };
type Row = {
  id: string; body: string; strength: "must" | "prefer"; check_kind: RuleCheck["kind"] | null; driver_ids: string[]; course_ids: string[]; group_ids: string[]; vehicle_ids: string[];
  valid_until: string | null; version: number; updated_at: string; updated_by: string | null;
};

/** 期限が切れたルールは渡さない。件数は保存時に100件までに抑えている。 */
async function loadRows(orgId: string): Promise<Row[]> {
  const { data, error } = await supabase.from("org_operating_rules")
    .select("id, body, strength, check_kind, driver_ids, course_ids, group_ids, vehicle_ids, valid_until, version, updated_at, updated_by")
    .eq("org_id", orgId).is("deleted_at", null).or(`valid_until.is.null,valid_until.gte.${todayJST()}`).order("created_at").order("id").limit(200);
  if (error) throw error;
  return (data ?? []) as Row[];
}

const checkOf = (row: Row): RuleCheck | null => row.check_kind === "driver_not_on_course" ? { kind: row.check_kind, driverIds: row.driver_ids, courseIds: row.course_ids, groupIds: row.group_ids }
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
  if (input.check?.kind === "driver_not_on_course" && !input.check.courseIds?.length && !input.check.groupIds?.length) throw new McpToolError("VALIDATION_ERROR", "コースか区分を指定してください");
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

type Snapshot = { body: string; strength: "must" | "prefer"; valid_until: string | null } | null;
const MAX_HISTORY = 50;
/** 誰がいつ作り、直し、消したか。新しい順。消したルールも含む。 */
export async function getRuleHistory(actor: ActorContext, ruleId?: string) {
  assertScope(actor, "rules:write");
  let query = supabase.from("org_operating_rule_logs").select("rule_id, created_at, actor_driver_id, before, after").eq("org_id", actor.orgId);
  if (ruleId) query = query.eq("rule_id", ruleId);
  const { data, error } = await query.order("id", { ascending: false }).limit(MAX_HISTORY + 1);
  if (error) throw error;
  const rows = (data ?? []) as { rule_id: string; created_at: string; actor_driver_id: string | null; before: Snapshot; after: Snapshot }[];
  const entities = await loadEntities(actor.orgId, { drivers: rows.map(row => row.actor_driver_id), courses: [], vehicles: [] }, false);
  const value = (snapshot: Snapshot) => snapshot && { body: plainRuleText(snapshot.body), strength: snapshot.strength, validUntil: snapshot.valid_until };
  return {
    schemaVersion: SCHEMA_VERSION, truncated: rows.length > MAX_HISTORY,
    items: rows.slice(0, MAX_HISTORY).map(row => ({
      at: row.created_at, by: nameOf(entities, row.actor_driver_id) || null, ruleId: row.rule_id, action: !row.before ? "created" : row.after ? "updated" : "deleted",
      before: value(row.before), after: value(row.after),
    })),
  };
}

/** 画面用。人・コース・区分・車両は、チップやナンバープレートで描ける形に直す。 */
export async function loadRuleRows(orgId: string, withPhotos: boolean): Promise<McpRuleRow[]> {
  const rows = (await loadRows(orgId)).map(row => ({ row, parts: parseRuleText(row.body) }));
  if (!rows.length) return [];
  const mentioned = (type: "driver" | "course" | "group" | "vehicle") => rows.flatMap(({ parts }) => parts.flatMap(part => part.type === type ? [part.id] : []));
  const entities = await loadEntities(orgId, {
    drivers: [...mentioned("driver"), ...rows.map(({ row }) => row.updated_by)],
    courses: mentioned("course"), groups: mentioned("group"), vehicles: mentioned("vehicle"),
  }, withPhotos);
  return rows.map(({ row, parts }) => ({
    id: row.id, version: row.version, must: row.strength === "must", validUntil: row.valid_until, updatedAt: row.updated_at, memberName: nameOf(entities, row.updated_by),
    body: parts.map((part): Entity => (part.type === "text" ? undefined : entities.get(part.id)) ?? { type: "text", text: part.text }),
  }));
}
