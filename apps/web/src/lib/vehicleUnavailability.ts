// 車が使えない期間（貸出・故障・整備など）。画面・API・プレビューで共有する純粋ロジック。
// 保存先は2つ: 終わりが決まっている期間は vehicle_loans の1日1行（note=理由）、
// 終わりが未定のものは vehicles.is_unavailable（今日から有効）。

export const LOAN_REASON = "貸出";
export const UNAVAILABLE_REASONS = [LOAN_REASON, "故障", "整備"] as const;
export const REASON_MAX_LENGTH = 120;
export const PERIOD_MAX_DAYS = 366;

export type UnavailablePeriod = {
  vehicleId: string;
  reason: string;
  /** 終わりが未定のときは null（すでに使えない状態） */
  start: string | null;
  end: string | null;
};
export type UnavailableConflict = { date: string; driverName: string };

type LoanRow = { vehicle_id: string; loan_date: string; note?: string | null };
type VehicleRow = { id: string; is_disposed?: boolean | null; is_unavailable?: boolean | null; unavailable_reason?: string | null };

export const loanReason = (note: string | null | undefined): string => note?.trim() || LOAN_REASON;

export function nextDay(date: string, days = 1): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);
}

export function daysBetween(start: string, end: string): string[] {
  const days: string[] = [];
  for (let day = start; day <= end && days.length <= PERIOD_MAX_DAYS; day = nextDay(day)) days.push(day);
  return days;
}

/** 日ごとの行を、同じ車・同じ理由で続く期間にまとめる。今日より前に終わったものは出さない。 */
export function unavailablePeriods(loans: LoanRow[], vehicles: VehicleRow[], today: string): UnavailablePeriod[] {
  const periods: UnavailablePeriod[] = vehicles.filter(v => v.is_unavailable && !v.is_disposed)
    .map(v => ({ vehicleId: v.id, reason: v.unavailable_reason?.trim() || "使用不可", start: null, end: null }));
  const sorted = [...loans].sort((a, b) => a.vehicle_id.localeCompare(b.vehicle_id) || a.loan_date.localeCompare(b.loan_date));
  let current: UnavailablePeriod | null = null;
  const dated: UnavailablePeriod[] = [];
  for (const row of sorted) {
    const reason = loanReason(row.note);
    if (current?.end && current.vehicleId === row.vehicle_id && current.reason === reason && nextDay(current.end) === row.loan_date) {
      current.end = row.loan_date;
    } else {
      current = { vehicleId: row.vehicle_id, reason, start: row.loan_date, end: row.loan_date };
      dated.push(current);
    }
  }
  return [...periods, ...dated.filter(period => period.end! >= today)];
}

export const coversDate = (period: UnavailablePeriod, date: string): boolean =>
  (period.start === null || period.start <= date) && (period.end === null || date <= period.end);

const short = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

/** 「12/18〜12/25」「12/18」「未定まで」 */
export function periodLabel({ start, end }: Pick<UnavailablePeriod, "start" | "end">): string {
  if (!start || !end) return "終わり未定";
  return start === end ? short(start) : `${short(start)}〜${short(end)}`;
}
