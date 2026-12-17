import { randomUUID } from "node:crypto";
import { resolveGrants } from "@/server/auth";
import { AuthzUnavailableError } from "@/server/auth/authzError";
import { grantableScopes, MCP_SCOPE_NAMES, type McpScope } from "@/lib/mcp/scopes";
import { supabase } from "@/server/db/client";
import type { Connection } from "./connections";

/** 連携先からの呼び出しを表す唯一の入力。サーバーが作り、ツールの引数からは受け取らない。 */
export type ActorContext = Readonly<{
  channel: "mcp";
  requestId: string;
  connectionId: string;
  orgId: string;
  orgName: string;
  driverId: string;
  scopes: ReadonlySet<McpScope>;
  /** 使えない範囲と理由。本人の権限が無いのか、接続で許可していないだけかを区別する。 */
  denied: readonly { scope: McpScope; reason: "no_permission" | "not_allowed_in_connection" }[];
}>;

export type McpErrorCode = "FORBIDDEN" | "VALIDATION_ERROR" | "CONFLICT" | "RULE_VIOLATION" | "RATE_LIMITED" | "UNAVAILABLE";
export class McpToolError extends Error {
  /** position は、まとめて渡された変更のうち原因になったものの位置（0から）。 */
  constructor(readonly code: McpErrorCode, message: string, readonly position?: number, readonly rules?: unknown[]) { super(message); }
}

/** 実効範囲 = トークンの範囲 ∩ 接続で許可した範囲 ∩ 本人がいま持つ権限。 */
export async function resolveActor(connection: Connection, tokenScopes: Iterable<string>): Promise<ActorContext> {
  const { capabilities } = await resolveGrants(connection.driverId);
  const delegated = new Set(connection.scopes);
  const requested = [...tokenScopes].filter(scope => delegated.has(scope));
  const scopes = new Set(grantableScopes(requested, capabilities));
  const held = new Set(grantableScopes(MCP_SCOPE_NAMES, capabilities));
  return {
    channel: "mcp",
    requestId: randomUUID(),
    connectionId: connection.connectionId,
    orgId: connection.orgId,
    orgName: connection.orgName,
    driverId: connection.driverId,
    scopes,
    denied: MCP_SCOPE_NAMES.filter(scope => !scopes.has(scope)).map(scope => ({ scope, reason: held.has(scope) ? "not_allowed_in_connection" : "no_permission" })),
  };
}

export function assertScope(actor: ActorContext, scope: McpScope) {
  if (!actor.scopes.has(scope)) throw new McpToolError("FORBIDDEN", "この操作は許可されていません。ハコ虎の外部連携で範囲を確認してください");
}

/** 車両の情報。配車する人は、割り当てる車を選ぶために見る必要がある。 */
export const canSeeVehicles = (actor: ActorContext) => actor.scopes.has("vehicles:read") || actor.scopes.has("dispatch:write");
export function assertVehicleAccess(actor: ActorContext) {
  if (!canSeeVehicles(actor)) assertScope(actor, "vehicles:read");
}

export function toToolError(error: unknown): McpToolError {
  if (error instanceof McpToolError) return error;
  if (!(error instanceof AuthzUnavailableError)) console.error("[mcp] tool failed", error instanceof Error ? error.message : error);
  return new McpToolError("UNAVAILABLE", "ハコ虎から情報を取得できませんでした。時間をおいてもう一度お試しください");
}

/** 引数と応答の本文は残さない。記録できないときは結果も返さない。 */
export async function recordToolCall(actor: ActorContext, entry: { action: string; errorCode?: string; itemCount?: number; durationMs: number }) {
  const { error } = await supabase.from("mcp_audit_logs").insert({
    org_id: actor.orgId, actor_driver_id: actor.driverId, connection_id: actor.connectionId, request_id: actor.requestId,
    action: `tool.${entry.action}`, result: entry.errorCode ? "error" : "ok", error_code: entry.errorCode ?? null,
    item_count: entry.itemCount ?? null, duration_ms: entry.durationMs,
  });
  if (error) throw error;
}
