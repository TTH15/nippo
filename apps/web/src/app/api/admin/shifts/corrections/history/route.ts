import { NextRequest, NextResponse } from "next/server";
import { requirePermission, isAuthError } from "@/server/auth";
import { supabase } from "@/server/db/client";
import { isDateOnly, isUuid } from "@/server/db/adminResourceScope";
import { fetchAllRows } from "@/server/aggregation/pagination";

export async function GET(req: NextRequest) {
  const actor = await requirePermission(req, "can_view_shifts");
  if (isAuthError(actor)) return actor;
  const driver = req.nextUrl.searchParams.get("driverId"), date = req.nextUrl.searchParams.get("date");
  if (!actor.orgId || !isUuid(driver) || !isDateOnly(date)) return NextResponse.json({ error: "対象を確認してください" }, { status: 400 });
  const org = actor.orgId;
  try {
    const [sessions, changes] = await Promise.all([
      fetchAllRows((a,b) => supabase.from("shift_correction_sessions").select("id,opened_at,opened_by,closed_at,closed_by").eq("org_id",org).eq("driver_id",driver).eq("shift_date",date).order("id").range(a,b)),
      fetchAllRows((a,b) => supabase.from("shift_change_logs").select("id,created_at,actor_driver_id,cycle_no,before,after").eq("org_id",org).eq("shift_date",date).eq("action","correct_vehicle").eq("after->>driverId",driver).order("id").range(a,b)),
    ]);
    const rows = [
      ...sessions.flatMap(s => [
        { id: s.id+"-open", at: s.opened_at, actor: s.opened_by, title: "シフト修正を開始", detail: "" },
        ...(s.closed_at ? [{ id: s.id+"-close", at: s.closed_at, actor: s.closed_by, title: "シフト修正を完了", detail: "" }] : []),
      ]),
      ...changes.map(c => ({ id: c.id, at: c.created_at, actor: c.actor_driver_id, title: "車両を訂正",
        detail: [c.after?.course, c.cycle_no ? "C"+c.cycle_no : "", c.before?.label+" → "+c.after?.label].filter(Boolean).join("　") })),
    ].sort((a,b) => Date.parse(b.at)-Date.parse(a.at));
    const ids = [...new Set(rows.map(r => r.actor).filter(Boolean))];
    const names = new Map<string,string>();
    if (ids.length) {
      const { data, error } = await supabase.from("drivers").select("id,display_name,name").eq("org_id",org).in("id",ids);
      if (error) throw error;
      for (const d of data ?? []) names.set(d.id,d.display_name || d.name);
    }
    return NextResponse.json({ rows: rows.map(r => ({ ...r, actor: names.get(r.actor) ?? "担当者不明" })) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch { return NextResponse.json({ error: "修正履歴を読み込めませんでした" }, { status: 500 }); }
}
