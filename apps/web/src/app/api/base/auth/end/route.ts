import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/server/db/client";
import { baseSessionEnded, baseUnavailable, verifyBaseToken } from "@/server/auth/base";

export const dynamic = "force-dynamic";

// POST: 担当者の交代・ログアウト。権限を失った後でも自分のログインは終了できる
export async function POST(req: NextRequest) {
  const operator = await verifyBaseToken(req);
  if (!operator) return baseSessionEnded();
  const body = await req.json().catch(() => null);
  const { error } = await supabase.rpc("end_base_session", {
    p_session: operator.sessionId, p_org: operator.orgId, p_driver: operator.driverId,
    p_reason: body?.reason === "switched" ? "switched" : "signed_out",
  });
  if (error) return baseUnavailable();
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
