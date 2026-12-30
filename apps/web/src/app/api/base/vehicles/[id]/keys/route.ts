import { NextRequest, NextResponse } from "next/server";
import { baseError, isUuid, requireBase } from "@/server/auth/base";
import { supabase } from "@/server/db/client";
import { handoffFailure } from "@/server/base/handoffs";

export const dynamic = "force-dynamic";

// POST: 鍵の追加 { label } または廃止 { retire: 鍵のid }
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const operator = await requireBase(req);
  if (operator instanceof NextResponse) return operator;
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const label = typeof body?.label === "string" ? body.label.trim() : "";
  const retire = body?.retire;
  if (!isUuid(id) || (retire === undefined ? !label || label.length > 20 : label !== "" || !isUuid(retire))) {
    return baseError(400, "内容を確認してください", "BASE_INVALID");
  }
  const { data, error } = await supabase.rpc("save_vehicle_key", { p_org: operator.orgId, p_vehicle: id, p_label: label || null, p_key: retire ?? null });
  if (error) return handoffFailure(error);
  return NextResponse.json({ id: data }, { headers: { "Cache-Control": "no-store" } });
}
