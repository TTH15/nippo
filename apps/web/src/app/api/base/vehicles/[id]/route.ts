import { NextRequest, NextResponse } from "next/server";
import { baseError, baseUnavailable, isUuid, requireBase } from "@/server/auth/base";
import { supabase } from "@/server/db/client";
import { canUseVehicle, withPhotoUrls } from "@/server/base/handoffs";
import { todayJST } from "@/lib/date";

export const dynamic = "force-dynamic";
const PAGE = 20;

// GET: 1台の受渡し履歴と車体写真。直していない傷と、いま持っている人の電話番号は最初のページだけに付ける。続きは ?before=<最後の行のid>
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const operator = await requireBase(req);
  if (operator instanceof NextResponse) return operator;
  const { id } = await params;
  const before = req.nextUrl.searchParams.get("before");
  if (!isUuid(id) || (before !== null && !isUuid(before))) return baseError(400, "内容を確認してください", "BASE_INVALID");
  try {
    if (!(await canUseVehicle(operator.orgId, id, todayJST()))) return baseError(404, "車両が見つかりません", "BASE_NOT_FOUND");
    const [{ data, error }, damages, contact] = await Promise.all([
      supabase.rpc("base_vehicle_history", { p_org: operator.orgId, p_vehicle: id, p_before: before, p_limit: PAGE }),
      before ? { data: [], error: null } : supabase.rpc("base_vehicle_damages", { p_org: operator.orgId, p_vehicle: id }),
      before ? { data: null, error: null } : supabase.rpc("base_vehicle_contact", { p_org: operator.orgId, p_vehicle: id }),
    ]);
    if (error || damages.error || contact.error || !Array.isArray(data) || !Array.isArray(damages.data)) return baseUnavailable();
    return NextResponse.json({ ...await withPhotoUrls(operator.orgId, data, damages.data), next: data.length === PAGE ? data[PAGE - 1].id : null, contact: contact.data ?? null },
      { headers: { "Cache-Control": "no-store" } });
  } catch {
    return baseUnavailable();
  }
}
