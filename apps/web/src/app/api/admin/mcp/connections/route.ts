import { NextRequest, NextResponse } from "next/server";
import { hasCapabilityCached, isAuthError, requirePermission } from "@/server/auth";
import { isUuid } from "@/server/db/adminResourceScope";
import { requireRecentAuth } from "@/server/auth/recentAuth";
import { supabase } from "@/server/db/client";
import { isMcpScope, MCP_SCOPES } from "@/lib/mcp/scopes";
import type { McpConnectionsView } from "@/lib/mcp/types";
import { isMcpEnabled, mcpConfig } from "@/server/mcp/config";
import { isOrgEnabled } from "@/server/mcp/connections";
import { loadRecentChanges } from "@/server/mcp/changeHistory";
import { loadRuleRows } from "@/server/mcp/companyRules";

export const dynamic = "force-dynamic";
const failure = (error: unknown) => {
  console.error("[mcp] connections", error instanceof Error ? error.message : (error as { code?: string })?.code);
  return NextResponse.json({ error: "外部連携を確認できませんでした。時間をおいてもう一度お試しください" }, { status: 503 });
};

/** 会社設定の管理者には全員分、それ以外の閲覧者には本人の接続だけを返す。 */
export async function GET(req: NextRequest) {
  const user = await requirePermission(req, "can_view_shifts");
  if (isAuthError(user)) return user;
  if (!isMcpEnabled()) return NextResponse.json({ available: false } satisfies McpConnectionsView);
  try {
    const manage = await hasCapabilityCached(user, "can_manage_org_settings");
    // 顔写真は名簿と同じ条件で見せる。
    const photos = await hasCapabilityCached(user, "can_view_members");
    let query = supabase.from("mcp_connections")
      .select("id, driver_id, client_name, scopes, activated_at, last_used_at, expires_at")
      .eq("org_id", user.orgId).is("revoked_at", null).not("activated_at", "is", null).gt("expires_at", new Date().toISOString());
    if (!manage) query = query.eq("driver_id", user.driverId);
    const { data, error } = await query.order("created_at", { ascending: false }).order("id").limit(200);
    if (error) throw error;
    const ids = [...new Set((data ?? []).map(row => row.driver_id as string))];
    const { data: members, error: memberError } = ids.length
      ? await supabase.from("drivers").select("id, name").eq("org_id", user.orgId).in("id", ids)
      : { data: [], error: null };
    if (memberError) throw memberError;
    const names = new Map((members ?? []).map(member => [member.id, member.name]));
    return NextResponse.json({
      available: true, enabled: await isOrgEnabled(user.orgId!), canManage: manage, url: mcpConfig().resource,
      connections: (data ?? []).map(row => ({
        id: row.id, clientName: row.client_name, memberName: names.get(row.driver_id) ?? "", own: row.driver_id === user.driverId,
        scopes: (row.scopes as string[]).filter(isMcpScope).map(scope => ({ label: MCP_SCOPES[scope].short, write: MCP_SCOPES[scope].write })),
        connectedAt: row.activated_at, lastUsedAt: row.last_used_at, expiresAt: row.expires_at,
      })),
      changes: await loadRecentChanges(user.orgId!, manage ? null : user.driverId, photos),
      rules: await loadRuleRows(user.orgId!, photos), canManageRules: await hasCapabilityCached(user, "can_manage_shifts"),
    } satisfies McpConnectionsView, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}

/** 会社全体の連携可否。有効にするときだけ直前の本人確認を求め、停止はすぐ行える。 */
export async function PUT(req: NextRequest) {
  const user = await requirePermission(req, "can_manage_org_settings");
  if (isAuthError(user)) return user;
  if (!isMcpEnabled()) return NextResponse.json({ error: "外部連携は準備中です" }, { status: 404 });
  const body = await req.json().catch(() => null) as { enabled?: unknown } | null;
  if (typeof body?.enabled !== "boolean") return NextResponse.json({ error: "設定を確認してください" }, { status: 400 });
  if (body.enabled) {
    const recent = await requireRecentAuth(req, user);
    if (recent) return recent;
  }
  const { error } = await supabase.rpc("mcp_set_org_enabled", { p_org: user.orgId, p_actor: user.driverId, p_enabled: body.enabled });
  return error ? failure(error) : NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const user = await requirePermission(req, "can_view_shifts");
  if (isAuthError(user)) return user;
  const id = req.nextUrl.searchParams.get("id");
  if (!isUuid(id)) return NextResponse.json({ error: "対象の連携が見つかりません" }, { status: 404 });
  const manage = await hasCapabilityCached(user, "can_manage_org_settings");
  const { data, error } = await supabase.rpc("mcp_revoke_connection", { p_org: user.orgId, p_actor: user.driverId, p_connection: id, p_own_only: !manage });
  if (error) return failure(error);
  return data === true ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "対象の連携が見つかりません" }, { status: 404 });
}
