import { NextRequest, NextResponse } from "next/server";
import { baseUnavailable, requireBase } from "@/server/auth/base";
import { supabase } from "@/server/db/client";

export const dynamic = "force-dynamic";

// GET: ログイン中の担当者を確かめる
export async function GET(req: NextRequest) {
  const operator = await requireBase(req);
  if (operator instanceof NextResponse) return operator;
  const { data, error } = await supabase
    .from("drivers")
    .select("id, name")
    .eq("id", operator.driverId)
    .eq("org_id", operator.orgId)
    .maybeSingle();
  if (error || !data) return baseUnavailable();
  return NextResponse.json({ operator: { id: data.id, name: data.name } }, { headers: { "Cache-Control": "no-store" } });
}
