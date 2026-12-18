import { NextRequest, NextResponse } from "next/server";
import { requireAuth, isAuthError } from "@/server/auth";
import { resolveOrgId } from "@/server/db/tenant";
import { loadOpenUnlockDates } from "@/server/reports/entryUnlocks";

export const dynamic = "force-dynamic";

/** 運営が開けた、まだ送っていない過去の日。 */
export async function GET(req: NextRequest) {
  const user = await requireAuth(req, "DRIVER");
  if (isAuthError(user)) return user;
  const orgId = await resolveOrgId(user.driverId);
  try {
    return NextResponse.json({ dates: await loadOpenUnlockDates(orgId, user.driverId) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "未送信の日報を読み込めませんでした" }, { status: 500 });
  }
}
