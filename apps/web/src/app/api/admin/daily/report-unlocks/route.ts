import { NextRequest, NextResponse } from "next/server";
import { requirePermission, isAuthError } from "@/server/auth";
import { resolveOrgId } from "@/server/db/tenant";
import { supabase } from "@/server/db/client";
import { isDateOnly, isUuid } from "@/server/db/adminResourceScope";
import { closeUnlock, isPastReportDate } from "@/server/reports/entryUnlocks";
import { dispatchNotifications } from "@/server/notifications/dispatch";
import { formatMonthDayWeekdayJP } from "@repo/core/logic/calendar";

export const dynamic = "force-dynamic";

/** 開けている過去の日。?dates=a,b（最大200日）。 */
export async function GET(req: NextRequest) {
  const actor = await requirePermission(req, "can_view_reports");
  if (isAuthError(actor)) return actor;
  const dates = (req.nextUrl.searchParams.get("dates") ?? "").split(",").filter(Boolean);
  if (!dates.length || dates.length > 200 || !dates.every(isDateOnly)) return NextResponse.json({ error: "日付を確認してください" }, { status: 400 });
  const orgId = await resolveOrgId(actor.driverId);
  const { data, error } = await supabase.from("report_entry_unlocks").select("driver_id,report_date")
    .eq("org_id", orgId).in("report_date", dates).is("closed_at", null);
  if (error) return NextResponse.json({ error: "読み込めませんでした" }, { status: 500 });
  return NextResponse.json({ unlocks: (data ?? []).map(row => ({ driverId: row.driver_id, date: row.report_date })) }, { headers: { "Cache-Control": "no-store" } });
}

async function readTarget(req: NextRequest, actor: { driverId: string }) {
  const body = await req.json().catch(() => null);
  if (!isUuid(body?.driverId) || !isDateOnly(body?.date)) return { response: NextResponse.json({ error: "内容を確認してください" }, { status: 400 }) };
  if (!isPastReportDate(body.date)) return { response: NextResponse.json({ error: "今日の日報はそのまま送れます" }, { status: 400 }) };
  const orgId = await resolveOrgId(actor.driverId);
  const { data: driver, error } = await supabase.from("drivers").select("id,identity_id").eq("org_id", orgId).eq("id", body.driverId).maybeSingle();
  if (error) return { response: NextResponse.json({ error: "読み込めませんでした" }, { status: 500 }) };
  if (!driver) return { response: NextResponse.json({ error: "ドライバーが見つかりません" }, { status: 404 }) };
  return { orgId, driver, date: body.date as string };
}

/** 過去の日を開け、本人に知らせる。 */
export async function POST(req: NextRequest) {
  const actor = await requirePermission(req, "can_edit_reports");
  if (isAuthError(actor)) return actor;
  const target = await readTarget(req, actor);
  if ("response" in target) return target.response;
  const { orgId, driver, date } = target;
  const { error } = await supabase.from("report_entry_unlocks").insert({ org_id: orgId, driver_id: driver.id, report_date: date, opened_by: actor.driverId });
  // 既に開いている（同時に押した等）なら、そのまま開いている扱い。
  if (error && error.code !== "23505") return NextResponse.json({ error: "開けませんでした。もう一度お試しください" }, { status: 500 });
  let notified = false;
  if (!error && driver.identity_id) {
    const label = formatMonthDayWeekdayJP(date);
    try {
      const result = await dispatchNotifications(orgId, [{
        driverId: driver.id, identityId: driver.identity_id, kind: "report_unlock",
        title: `${label}の日報を送ってください`,
        body: "日報の画面から送れます",
        payload: { date },
      }]);
      notified = result.created > 0;
    } catch { notified = false; }
  }
  return NextResponse.json({ ok: true, notified });
}

/** 開けた日を閉じる。 */
export async function DELETE(req: NextRequest) {
  const actor = await requirePermission(req, "can_edit_reports");
  if (isAuthError(actor)) return actor;
  const target = await readTarget(req, actor);
  if ("response" in target) return target.response;
  try { await closeUnlock(target.orgId, target.driver.id, target.date, "cancelled", actor.driverId); }
  catch { return NextResponse.json({ error: "閉じられませんでした。もう一度お試しください" }, { status: 500 }); }
  return NextResponse.json({ ok: true });
}
