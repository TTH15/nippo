// 日報を送れる日: 業務日の当日（午前3時切替）と、運営が開けた過去の日だけ。
import { supabase } from "@/server/db/client";
import { reportDateDefaultJST, todayJST } from "@/lib/date";

/** ドライバーが日付を選ばずに送れる日。午前0〜3時は前日の業務日と暦の当日の両方。 */
export function currentReportDates(): string[] {
  return [...new Set([reportDateDefaultJST(), todayJST()])];
}

export function isPastReportDate(date: string): boolean {
  return date < reportDateDefaultJST();
}

export async function loadOpenUnlockDates(orgId: string, driverId: string): Promise<string[]> {
  const { data, error } = await supabase.from("report_entry_unlocks").select("report_date")
    .eq("org_id", orgId).eq("driver_id", driverId).is("closed_at", null).order("report_date");
  if (error) throw error;
  return (data ?? []).map(row => row.report_date as string).filter(date => isPastReportDate(date));
}

export async function hasOpenUnlock(orgId: string, driverId: string, date: string): Promise<boolean> {
  const { data, error } = await supabase.from("report_entry_unlocks").select("id")
    .eq("org_id", orgId).eq("driver_id", driverId).eq("report_date", date).is("closed_at", null).maybeSingle();
  if (error) throw error;
  return !!data;
}

export async function closeUnlock(orgId: string, driverId: string, date: string, reason: "submitted" | "cancelled", actorId: string | null) {
  const { error } = await supabase.from("report_entry_unlocks")
    .update({ closed_at: new Date().toISOString(), closed_reason: reason, closed_by: actorId })
    .eq("org_id", orgId).eq("driver_id", driverId).eq("report_date", date).is("closed_at", null);
  if (error) throw error;
}
