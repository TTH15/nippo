import { NextRequest, NextResponse } from "next/server";
import { baseError, requireBase } from "@/server/auth/base";
import { supabase } from "@/server/db/client";
import { handoffFailure, parseHandoff } from "@/server/base/handoffs";

export const dynamic = "force-dynamic";

// POST: 受渡しの記録。訂正・取り消しも correctsId を付けた新しい記録として送る
export async function POST(req: NextRequest) {
  const operator = await requireBase(req);
  if (operator instanceof NextResponse) return operator;
  const input = parseHandoff(await req.json().catch(() => null));
  if (!input) return baseError(400, "内容を確認してください", "BASE_INVALID");
  const { data, error } = await supabase.rpc("record_vehicle_handoff", {
    p_org: operator.orgId, p_operator: operator.driverId, p_session: operator.sessionId, p_input: input,
  });
  if (error) return handoffFailure(error);
  return NextResponse.json({ id: data }, { headers: { "Cache-Control": "no-store" } });
}
