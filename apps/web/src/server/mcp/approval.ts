import type { IncomingMessage, ServerResponse } from "node:http";
import { NextRequest, NextResponse } from "next/server";
import { isAuthError, requireAuth, resolveCapabilities } from "@/server/auth";
import { requireRecentAuth } from "@/server/auth/recentAuth";
import { isInteractionId } from "@/lib/mcp/connectReturn";
import { grantableScopes, isMcpScope, MCP_SCOPES, requiredScope, type McpScope } from "@/lib/mcp/scopes";
import { supabase } from "@/server/db/client";
import { mcpConfig } from "./config";
import { CONNECTION_DAYS, isOrgEnabled } from "./connections";
import { oauthProvider } from "./oauthProvider";

type Reply = { status: number; body: unknown };
const fail = (status: number, error: string, code?: string): Reply => ({ status, body: { error, ...(code ? { code } : {}) } });
const expired = () => fail(410, "接続の有効時間が過ぎました。連携元のアプリから、もう一度接続してください", "INTERACTION_EXPIRED");

/** 既存の運営認証をそのまま使うための変換。認証に必要なヘッダーだけ渡す。 */
function authRequest(req: IncomingMessage): NextRequest {
  const headers = new Headers();
  for (const name of ["authorization", "x-reauth-token"]) {
    const value = req.headers[name];
    if (typeof value === "string") headers.set(name, value);
  }
  return new NextRequest(new URL("/api/oauth/interaction", mcpConfig().origin), { headers, method: req.method });
}

const fromResponse = async (response: NextResponse): Promise<Reply> => ({ status: response.status, body: await response.json().catch(() => ({ error: "確認できませんでした" })) });

async function readJson(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  if (!req.headers["content-type"]?.startsWith("application/json")) return null;
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4096) return null;
  }
  try {
    const parsed: unknown = JSON.parse(body || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}

/**
 * 許可画面の読み取りと決定。
 * 接続を始めたブラウザのCookieと、運営ログイン中の本人の両方がそろわないと進めない。
 */
export async function handleApproval(req: IncomingMessage, res: ServerResponse, uid: string, action: string): Promise<Reply> {
  const expectedMethod = action === "details" ? "GET" : action === "approve" || action === "deny" ? "POST" : null;
  if (!isInteractionId(uid) || !expectedMethod) return fail(404, "Not found");
  if (req.method !== expectedMethod) return fail(405, "Method not allowed");

  const request = authRequest(req);
  const user = await requireAuth(request);
  if (isAuthError(user)) return fromResponse(user);
  if (user.purpose !== "admin") return fail(401, "管理画面にログインし直してください", "ADMIN_SESSION_REQUIRED");
  const { orgId, identityId, driverId } = user;
  if (!orgId || !identityId) return fail(401, "ログインし直してください");

  const provider = oauthProvider();
  let interaction: Awaited<ReturnType<typeof provider.interactionDetails>>;
  try { interaction = await provider.interactionDetails(req, res); }
  catch (error) {
    if ((error as { error?: string })?.error === "invalid_request") return expired();
    throw error;
  }
  if (interaction.uid !== uid) return expired();

  const clientId = String(interaction.params.client_id ?? "");
  const client = await provider.Client.find(clientId);
  if (!client) return expired();
  const requested = String(interaction.params.scope ?? "").split(" ").filter(isMcpScope);
  const clientName = (client.clientName || "名称未設定のアプリ").replace(/[\p{C}]/gu, "").trim().slice(0, 80) || "名称未設定のアプリ";

  if (action === "deny") {
    return { status: 200, body: { location: await provider.interactionResult(req, res, { error: "access_denied", error_description: "denied by user" }, { mergeWithLastSubmission: false }) } };
  }

  const available = grantableScopes(requested, await resolveCapabilities(driverId, user.role));
  if (action === "details") {
    const { data: org, error } = await supabase.from("organizations").select("name").eq("id", orgId).maybeSingle();
    if (error || !org) throw error ?? new Error("Organization not found");
    const redirect = new URL(String(interaction.params.redirect_uri));
    return { status: 200, body: {
      clientName,
      // 名前は連携先の自己申告なので、戻り先のホストも必ず見せる。
      clientHost: redirect.hostname,
      organizationName: org.name, enabled: await isOrgEnabled(orgId), days: CONNECTION_DAYS,
      scopes: requested.map(scope => ({ scope, label: MCP_SCOPES[scope].label, write: MCP_SCOPES[scope].write, available: available.includes(scope) })),
    } };
  }

  if (!await isOrgEnabled(orgId)) return fail(403, "この会社では外部連携が無効です", "INTEGRATION_DISABLED");
  const recent = await requireRecentAuth(request, user);
  if (recent) return fromResponse(recent);
  const body = await readJson(req);
  const chosen = Array.isArray(body?.scopes) ? [...new Set(body.scopes)] : [];
  if (!chosen.length || !chosen.every((scope): scope is McpScope => typeof scope === "string" && (available as string[]).includes(scope))
    || chosen.some(scope => { const needed = requiredScope(scope); return !!needed && !(chosen as string[]).includes(needed); })) {
    return fail(400, "許可する範囲を選んでください");
  }

  const { resource } = mcpConfig();
  const grant = new provider.Grant({ accountId: driverId, clientId });
  grant.addResourceScope(resource, chosen.join(" "));
  const declined = requested.filter(scope => !chosen.includes(scope));
  if (declined.length) grant.rejectResourceScope(resource, declined.join(" "));
  const grantId = await grant.save();
  const { error } = await supabase.rpc("mcp_create_connection", {
    p_org: orgId, p_driver: driverId, p_identity: identityId, p_version: user.tokenVersion ?? 0, p_grant_id: grantId,
    p_client_id: clientId, p_client_name: clientName, p_scopes: chosen, p_expires_at: new Date(Date.now() + CONNECTION_DAYS * 86_400_000).toISOString(),
  });
  if (error) {
    await grant.destroy().catch(() => console.error("[mcp] grant cleanup failed"));
    throw error;
  }
  const location = await provider.interactionResult(req, res, { login: { accountId: driverId, remember: false }, consent: { grantId } }, { mergeWithLastSubmission: false });
  return { status: 200, body: { location } };
}
