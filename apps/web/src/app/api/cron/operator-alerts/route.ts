import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/server/db/client";
import { fetchAllRows } from "@/server/aggregation/pagination";
import { retryOperatorAlerts, sendOperatorAlerts } from "@/server/notifications/operatorAlert";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const CONCURRENCY = 5;

// GET: 出勤していない人・駐車の記録がない人を、会社ごとに選んだ運営へ知らせる（10分ごと）。
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET が未設定です" }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let rows: Record<string, unknown>[];
  try {
    rows = await fetchAllRows<Record<string, unknown>>((from, to) => supabase
      .from("org_notification_settings")
      // tenant-scope-ok: cron は全会社を走査する（会社ごとに sendOperatorAlerts で範囲を閉じる）
      .select("*, organizations!inner(status)")
      .eq("organizations.status", "active")
      .or("alert_check_in_enabled.eq.true,alert_parking_enabled.eq.true")
      .order("org_id").range(from, to));
  } catch (error) {
    console.error("[cron/operator-alerts] 設定の取得に失敗", error);
    return NextResponse.json({ error: "設定の取得に失敗しました" }, { status: 500 });
  }

  // 1社の失敗で他社を止めない。知らせられなかった分は次の回でもう一度確認する
  const results: Record<string, unknown>[] = [];
  const check = async (row: Record<string, unknown>) => {
    const orgId = row.org_id as string;
    try {
      const retried = await retryOperatorAlerts(orgId);
      results.push({ orgId, retried, ...(await sendOperatorAlerts(orgId, row)) });
    } catch (e) {
      console.error(`[cron/operator-alerts] org=${orgId} の確認に失敗`, e);
      results.push({ orgId, reason: "error" });
    }
  };
  // 会社が増えてもDBへ一度に押し寄せないよう、同時に見る数を決める
  const queue = [...rows];
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => { for (let row = queue.shift(); row; row = queue.shift()) await check(row); }));
  return NextResponse.json({ results }, { status: results.some((r) => r.reason === "error") ? 500 : 200 });
}
