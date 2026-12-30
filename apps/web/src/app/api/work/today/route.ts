import { NextRequest, NextResponse } from "next/server";
import { requireTenant } from "@/server/db/tenant";
import { supabase } from "@/server/db/client";
import { todayJST } from "@/lib/date";
import { findPostInspection } from "@/server/vehicleQr/postInspection";
import { loadParkingNotice } from "@/server/notifications/parkingNotice";

export const dynamic = "force-dynamic";

// GET: ドライバーの当日の業務状態。アプリ復帰時の同期に使う。
// open=稼働中セッション（あれば退勤へ誘導）、today=本日のセッション一覧。
// awaitingParking=点検写真は送信済みで、駐車を記録すれば業務が終わる状態。
// parkingNotice=アプリが端末内で予約する通知（会社の設定とその日の終了予定から決める）。null は読めなかったとき。
export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req, "DRIVER"); // テナント整合（孤児セッションは401）
  if (ctx instanceof NextResponse) return ctx;
  const { user, orgId } = ctx;

  const startOfDayJst = `${todayJST()}T00:00:00+09:00`;

  const [openRes, todayRes] = await Promise.all([
    supabase
      .from("vehicle_sessions") // tenant-scope-ok: 本人（recorded_by = user.driverId）のセッションのみ＝org をまたがない
      .select("*")
      .eq("recorded_by", user.driverId)
      .eq("status", "open")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("vehicle_sessions") // tenant-scope-ok: 上と同じく本人のセッションのみ
      .select("*")
      .eq("recorded_by", user.driverId)
      .gte("started_at", startOfDayJst)
      .order("started_at", { ascending: false }),
  ]);

  const open = openRes.data;
  const [inspection, parkingNotice] = open?.purpose === "work"
    ? await Promise.all([
        findPostInspection({ orgId, driverId: user.driverId, sessionId: open.id as string }),
        // 通知の都合で、業務の状態を返せなくしない
        loadParkingNotice({ orgId, driverId: user.driverId, startedAt: open.started_at as string }).catch(() => null),
      ])
    : [null, null];

  return NextResponse.json({
    open: open ?? null,
    awaitingParking: !!inspection,
    parkingNotice,
    today: todayRes.data ?? [],
  });
}
