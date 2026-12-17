import { NextRequest, NextResponse } from "next/server";
import { requirePermission, isAuthError } from "@/server/auth";
import { resolveOrgId } from "@/server/db/tenant";
import { loadAttachmentDetail, loadAttachmentSummaries } from "@/server/daily/attachments";

export const dynamic = "force-dynamic";

const MAX_DATES = 200;
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

// 日報の承認で見る返却場所と写真。
//   ?dates=a,b,c            … 一覧用。返却場所と写真の枚数だけ
//   ?driverId=…&date=…      … 1人1日の写真（短時間だけ有効なURL）
export async function GET(req: NextRequest) {
  const user = await requirePermission(req, "can_view_reports");
  if (isAuthError(user)) return user;
  const orgId = user.orgId ?? (await resolveOrgId(user.driverId));
  const params = req.nextUrl.searchParams;
  const driverId = params.get("driverId");
  try {
    if (driverId) {
      const date = params.get("date") ?? "";
      if (!/^[0-9a-f-]{36}$/i.test(driverId) || !isDate(date)) return NextResponse.json({ error: "対象の日報を確認してください" }, { status: 400 });
      return NextResponse.json(await loadAttachmentDetail(orgId, driverId, date), { headers: { "Cache-Control": "no-store" } });
    }
    const dates = [...new Set((params.get("dates") ?? "").split(",").filter(Boolean))];
    if (!dates.length || dates.length > MAX_DATES || !dates.every(isDate)) return NextResponse.json({ error: "対象日を確認してください" }, { status: 400 });
    return NextResponse.json({ items: await loadAttachmentSummaries(orgId, dates) });
  } catch (error) {
    console.error("[admin/daily/attachments] load error", error);
    return NextResponse.json({ error: "返却場所と写真を読み込めませんでした" }, { status: 500 });
  }
}
