import { NextRequest, NextResponse } from "next/server";
import { baseError, isUuid, requireBase } from "@/server/auth/base";
import { supabase } from "@/server/db/client";
import { handoffFailure } from "@/server/base/handoffs";

export const dynamic = "force-dynamic";

// POST: 傷を台帳から外す { damage: 傷のid, as: "repaired"（直した） | "mistake"（付け間違い） }
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const operator = await requireBase(req);
  if (operator instanceof NextResponse) return operator;
  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (!isUuid(id) || !isUuid(body?.damage) || !["repaired", "mistake"].includes(body?.as)) return baseError(400, "内容を確認してください", "BASE_INVALID");
  const { data, error } = await supabase.rpc("close_vehicle_damage", {
    p_org: operator.orgId, p_operator: operator.driverId, p_vehicle: id, p_damage: body.damage, p_as: body.as,
  });
  if (error) return handoffFailure(error);
  return NextResponse.json({ id: data }, { headers: { "Cache-Control": "no-store" } });
}
