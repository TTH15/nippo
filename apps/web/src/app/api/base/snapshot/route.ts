import { NextRequest, NextResponse } from "next/server";
import { baseUnavailable, requireBase } from "@/server/auth/base";
import { supabase } from "@/server/db/client";
import { withoutPhotoUrls } from "@/server/base/handoffs";
import { todayJST } from "@/lib/date";

export const dynamic = "force-dynamic";

// GET: 今日・車両・相手・駐車場所・最近の受渡しを、同じ時点の内容でまとめて返す
export async function GET(req: NextRequest) {
  const operator = await requireBase(req);
  if (operator instanceof NextResponse) return operator;
  const { data, error } = await supabase.rpc("base_snapshot", { p_org: operator.orgId, p_today: todayJST() });
  if (error || !data) return baseUnavailable();
  return NextResponse.json({ ...data, handoffs: withoutPhotoUrls(data.handoffs) }, { headers: { "Cache-Control": "no-store" } });
}
