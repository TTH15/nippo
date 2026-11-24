import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { adjustmentDay, adjustmentDisplayDate, loadAdjustmentDates } from "./adHocExpenseDates";

const reportRows: Record<string, string | null>[] = [
  // 9月27日 00:02 JST is still 9月26日 UTC. The saved civil date is authoritative.
  { id: "legacy", driver_id: "a-driver", org_id: null, report_date: "2026-09-27", occurred_at: "2026-09-26T15:02:00.000Z" },
  { id: "other-driver", driver_id: "another-driver", org_id: "a-org", report_date: "2026-09-02" },
  { id: "other-org", driver_id: "a-driver", org_id: "b-org", report_date: "2026-09-03" },
  { id: "unrequested", driver_id: "a-driver", org_id: "a-org", report_date: "2026-09-04" },
];
const salesRows = [
  { id: "sale", target_driver_id: "a-driver", org_id: "a-org", log_date: "2026-09-24" },
  { id: "sale-other", target_driver_id: "another-driver", org_id: "a-org", log_date: "2026-09-25" },
];

function fakeDb() {
  return {
    from: vi.fn((table: string) => {
      let rows: Record<string, string | null>[] = table === "oil_change_reports" ? reportRows : salesRows;
      const filters = {
        select: () => filters,
        eq: (key: string, value: string) => { rows = rows.filter((row) => row[key] === value); return filters; },
        or: (rule: string) => {
          expect(rule).toBe("org_id.eq.a-org,org_id.is.null");
          rows = rows.filter((row) => row.org_id === "a-org" || row.org_id === null);
          return filters;
        },
        in: (key: string, values: string[]) => {
          expect(new Set(values).size).toBe(values.length);
          return Promise.resolve({ data: rows.filter((row) => values.includes(row[key] ?? "")), error: null });
        },
      };
      return filters;
    }),
  };
}

describe("adjustment source dates", () => {
  it("uses the original Sep 27 report date, including unstamped rows, and actual sales dates", async () => {
    const db = fakeDb();
    const expense = { misc_report_id: "legacy" };
    const sale = { sales_log_entry_id: "sale" };
    const dates = await loadAdjustmentDates(db as unknown as SupabaseClient, "a-org", "a-driver", [expense, sale, expense]);
    expect(adjustmentDisplayDate(adjustmentDay(expense, dates), "2026-09")).toEqual({ log_date: "2026-09-27" });
    expect(adjustmentDisplayDate(adjustmentDay(sale, dates), "2026-09")).toEqual({ log_date: "2026-09-24" });
    expect(adjustmentDisplayDate(adjustmentDay({}, dates), "2026-09")).toEqual({ log_date: "2026-09-01", date_precision: "month" });
  });

  it("does not read dates from cross-account, cross-tenant or unrelated sources", async () => {
    const db = fakeDb();
    const blocked = [
      { misc_report_id: "other-driver" },
      { misc_report_id: "other-org" },
      { sales_log_entry_id: "sale-other" },
    ];
    const dates = await loadAdjustmentDates(db as unknown as SupabaseClient, "a-org", "a-driver", blocked);
    expect(dates.reports.size).toBe(0);
    expect(dates.sales.size).toBe(0);
    for (const row of blocked) expect(adjustmentDay(row, dates)).toBeUndefined();
  });

  it("does not request source tables for monthly-only adjustments", async () => {
    const db = fakeDb();
    await loadAdjustmentDates(db as unknown as SupabaseClient, "a-org", "a-driver", [{}]);
    expect(db.from).not.toHaveBeenCalled();
  });
});
