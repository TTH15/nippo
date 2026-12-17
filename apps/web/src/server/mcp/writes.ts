// 外部AIからの変更。権限を持つ本人の操作として、その場で保存する。
// 競合の検知・複数件の一括確定・履歴は DB の mcp_apply_changes が1トランザクションで行う。
import { supabase } from "@/server/db/client";
import { assertScope, canSeeVehicles, McpToolError, type ActorContext } from "./actor";
import { loadAssignmentWarnings, SCHEMA_VERSION } from "./businessData";

export const MAX_CHANGES = 50;
export type WriteAction = "update_shifts" | "assign_vehicles" | "set_staffing_requirements";
type Frame = { date: string; courseId: string; cycleNo: number };
export type ShiftChange = Frame & { slot: number; driverId: string | null; expectedDriverId: string | null };
export type VehicleChange = Frame & { slot: number; vehicleId: string | null; usesExternalVehicle?: boolean; expectedDriverId: string; expectedVehicleId: string | null; expectedUsesExternalVehicle?: boolean };
export type RequirementChange = Frame & { state: "working" | "closed" | "undecided" | null; requiredCount?: number | null; expectedState: "working" | "closed" | "undecided" | null; expectedRequiredCount?: number | null };
/** 保存したが、会社のルールと違う点。strength が must のものは利用者が例外として認めた。 */
export type RuleNotice = Frame & { slot: number; ruleId: string; body: string; strength: "must" | "prefer" };
export type AppliedChange = Frame & { slot?: number; changed: boolean; vehicleCleared?: boolean; before: Record<string, unknown>; after: Record<string, unknown> };

const CONFLICT = new Set(["40001", "40P01", "55P03"]);
const positionOf = (details: unknown) => {
  const found = typeof details === "string" ? /^change:(\d+)$/.exec(details) : null;
  return found ? Number(found[1]) : undefined;
};

/** 保存できなかった理由を、AIが次の行動を選べる形に直す。DBの文面は MCP01 だけ通す。 */
export function toWriteError(error: { code?: string; message?: string; details?: string | null }): McpToolError {
  const position = positionOf(error.details);
  if (error.code && CONFLICT.has(error.code)) return new McpToolError("CONFLICT", "別の変更が先に保存されています。1件も保存していません。最新の状態を読み直し、利用者に確認してください", position);
  if (error.code === "MCP01") return new McpToolError("VALIDATION_ERROR", `${error.message}。1件も保存していません`, position);
  if (error.code === "MCP02") {
    let rules: unknown[] = [];
    try { rules = JSON.parse(error.details ?? "[]"); } catch { /* 文面だけ返す */ }
    return new McpToolError("RULE_VIOLATION", "会社のルールに反するため、1件も保存していません。ルールを利用者に示し、例外として進めるか確認してください", undefined, rules);
  }
  if (error.code === "P0001") return new McpToolError("FORBIDDEN", "この接続では変更できません。1件も保存していません");
  if (error.code && /^(P0002|22|23)/.test(error.code)) return new McpToolError("VALIDATION_ERROR", "変更の内容を確認してください。1件も保存していません", position);
  console.error("[mcp] write failed", error.code);
  // 応答だけが届かなかった可能性があるので、失敗と言い切らない。
  return new McpToolError("UNAVAILABLE", "保存できたか確認できませんでした。最新の状態を読み直して確認してください");
}

const frameKey = (change: Frame & { slot?: number }) => [change.date, change.courseId.toLowerCase(), change.cycleNo, change.slot ?? ""].join("|");

type Applied = { items: AppliedChange[]; rules: RuleNotice[] };

async function apply(actor: ActorContext, action: WriteAction, changes: (Frame & { slot?: number })[], allowedRuleIds: string[] = []): Promise<Applied> {
  const keys = changes.map(frameKey);
  const repeated = keys.findIndex((key, index) => keys.indexOf(key) !== index);
  if (repeated >= 0) throw new McpToolError("VALIDATION_ERROR", "同じ枠が重複しています", repeated);
  const { data, error } = await supabase.rpc("mcp_apply_changes_with_rules", {
    p_org: actor.orgId, p_actor: actor.driverId, p_connection: actor.connectionId, p_request: actor.requestId, p_action: action, p_changes: changes, p_allowed: allowedRuleIds,
  });
  if (error) throw toWriteError(error);
  const { items, rules } = data as Applied;
  if (canSeeVehicles(actor)) return { items, rules };
  // 車両を見る範囲が無い接続には、変更の前後でも車両を渡さない。
  const hide = ({ vehicleId: _vehicle, usesExternalVehicle: _external, ...rest }: Record<string, unknown>) => rest;
  return { rules, items: items.map(item => ({ ...item, before: hide(item.before), after: hide(item.after) })) };
}

const saved = (items: AppliedChange[], extra: Record<string, unknown> = {}) => ({
  schemaVersion: SCHEMA_VERSION, timezone: "Asia/Tokyo", changedCount: items.filter(item => item.changed).length, items, ...extra,
});

/** 保存は済んでいるので、注意点を調べられなくても失敗にはしない。 */
async function withWarnings(actor: ActorContext, { items, rules }: Applied) {
  try { return saved(items, { ruleNotices: rules, warnings: await loadAssignmentWarnings(actor, items.filter(item => item.changed)) }); }
  catch (error) {
    console.error("[mcp] warnings unavailable", error instanceof Error ? error.message : (error as { code?: string })?.code);
    return saved(items, { ruleNotices: rules, warnings: null });
  }
}

export async function updateShifts(actor: ActorContext, changes: ShiftChange[], allowedRuleIds?: string[]) {
  assertScope(actor, "shifts:write");
  return withWarnings(actor, await apply(actor, "update_shifts", changes, allowedRuleIds));
}

export async function assignVehicles(actor: ActorContext, changes: VehicleChange[], allowedRuleIds?: string[]) {
  assertScope(actor, "dispatch:write");
  return withWarnings(actor, await apply(actor, "assign_vehicles", changes, allowedRuleIds));
}

export async function setStaffingRequirements(actor: ActorContext, changes: RequirementChange[]) {
  assertScope(actor, "shifts:write");
  const invalid = changes.findIndex(change => (change.state === "working") !== (change.requiredCount != null));
  if (invalid >= 0) throw new McpToolError("VALIDATION_ERROR", "人数は state が working のときだけ指定してください", invalid);
  return saved((await apply(actor, "set_staffing_requirements", changes)).items);
}
