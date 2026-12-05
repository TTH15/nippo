import { NextRequest, NextResponse } from "next/server";
import { requirePermission, isAuthError } from "@/server/auth";
import { supabase } from "@/server/db/client";
import { isDateOnly, isUuid } from "@/server/db/adminResourceScope";

export async function POST(req: NextRequest) {
  const actor = await requirePermission(req, "can_dispatch");
  if (isAuthError(actor)) return actor;
  if (!actor.orgId || !actor.capabilities?.has("can_manage_members") || !actor.capabilities.has("can_manage_shifts") || !actor.capabilities.has("can_edit_reports")) {
    return NextResponse.json({ error: "過去の配車を訂正する権限がありません" }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  if (!isUuid(body?.shiftId) || !isUuid(body.driverId) || !isDateOnly(body.date)
    || !(body.vehicleId === null || isUuid(body.vehicleId)) || !(body.expected === null || isUuid(body.expected))
    || typeof body.expectedExternal !== "boolean" || typeof body.external !== "boolean" || (body.external && body.vehicleId)) {
    return NextResponse.json({ error: "対象の配車を確認してください" }, { status: 400 });
  }
  const { error } = await supabase.rpc("correct_shift_vehicle", {
    p_org: actor.orgId, p_actor: actor.driverId, p_driver: body.driverId, p_shift: body.shiftId, p_date: body.date,
    p_vehicle: body.vehicleId, p_external: body.external, p_expected: body.expected, p_expected_external: body.expectedExternal,
  });
  if (error) {
    const conflict = ["40001","23514","55P03"].includes(error.code);
    return NextResponse.json({ error: conflict ? "車両の状態が変わりました。配車を確認し直してください。" : "車両を訂正できませんでした" }, { status: conflict ? 409 : 500 });
  }
  return NextResponse.json({ ok: true });
}
