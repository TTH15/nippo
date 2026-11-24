import type { SupabaseClient } from "@supabase/supabase-js";

export type AdjustmentDateSource = {
  misc_report_id?: string | null;
  sales_log_entry_id?: string | null;
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function dateById<T extends { id: string }>(rows: T[] | null, getDate: (row: T) => string) {
  return new Map((rows ?? []).flatMap((row) => {
    const date = getDate(row);
    return DATE_ONLY.test(date) ? [[row.id, date] as const] : [];
  }));
}

/** Only resolve original dates for the already-authorized driver; retain older unstamped reports. */
export async function loadAdjustmentDates(
  supabase: SupabaseClient,
  orgId: string,
  driverId: string,
  rows: AdjustmentDateSource[],
) {
  const reportIds = [...new Set(rows.flatMap((row) => row.misc_report_id ? [row.misc_report_id] : []))];
  const salesIds = [...new Set(rows.flatMap((row) => row.sales_log_entry_id ? [row.sales_log_entry_id] : []))];
  const [reports, sales] = await Promise.all([
    reportIds.length > 0
      ? supabase
          // tenant-scope-ok: Same authorized driver, current org or legacy null, and linked IDs only.
          .from("oil_change_reports")
          .select("id, report_date")
          .eq("driver_id", driverId)
          .or(`org_id.eq.${orgId},org_id.is.null`)
          .in("id", reportIds)
      : { data: [], error: null },
    salesIds.length > 0
      ? supabase
          // tenant-scope-ok: Same authorized driver, current org or legacy null, and linked IDs only.
          .from("sales_log_entries")
          .select("id, log_date")
          .eq("target_driver_id", driverId)
          .or(`org_id.eq.${orgId},org_id.is.null`)
          .in("id", salesIds)
      : { data: [], error: null },
  ]);
  if (reports.error) console.error("[adjustment dates] expense report lookup failed", reports.error);
  if (sales.error) console.error("[adjustment dates] sales log lookup failed", sales.error);
  return {
    reports: dateById<{ id: string; report_date: string }>(reports.data, (row) => row.report_date),
    sales: dateById<{ id: string; log_date: string }>(sales.data, (row) => row.log_date),
  };
}

export function adjustmentDay(row: AdjustmentDateSource, dates: Awaited<ReturnType<typeof loadAdjustmentDates>>) {
  return (row.misc_report_id ? dates.reports.get(row.misc_report_id) : undefined)
    ?? (row.sales_log_entry_id ? dates.sales.get(row.sales_log_entry_id) : undefined);
}

export function adjustmentDisplayDate(actualDay: string | undefined, month: string) {
  return actualDay
    ? { log_date: actualDay }
    // Older native clients require YYYY-MM-DD. New callers use the precision flag, not the placeholder day.
    : { log_date: `${month}-01`, date_precision: "month" as const };
}
