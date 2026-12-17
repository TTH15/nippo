import { NextRequest, NextResponse } from "next/server";
import { isAuthError, requirePermission } from "@/server/auth";
import { isUuid } from "@/server/db/adminResourceScope";
import { supabase } from "@/server/db/client";

export const dynamic = "force-dynamic";

/** 会社のルールを消す。追加と変更は、AIアプリとの会話から行う。 */
export async function DELETE(req: NextRequest) {
  const user = await requirePermission(req, "can_manage_shifts");
  if (isAuthError(user)) return user;
  const id = req.nextUrl.searchParams.get("id");
  const version = Number(req.nextUrl.searchParams.get("version"));
  if (!isUuid(id) || !Number.isSafeInteger(version) || version < 1) return NextResponse.json({ error: "対象のルールが見つかりません" }, { status: 404 });
  const { error } = await supabase.rpc("mcp_delete_rule", { p_org: user.orgId, p_actor: user.driverId, p_connection: null, p_request: null, p_rule: id, p_version: version });
  if (!error) return NextResponse.json({ ok: true });
  if (error.code === "MCP01") return NextResponse.json({ error: "対象のルールが見つかりません" }, { status: 404 });
  if (error.code === "40001") return NextResponse.json({ error: "ルールが変更されています。内容を確認してから、もう一度削除してください" }, { status: 409 });
  console.error("[mcp] delete rule", error.code);
  return NextResponse.json({ error: "削除できませんでした。もう一度お試しください" }, { status: 503 });
}
