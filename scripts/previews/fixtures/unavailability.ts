// 「使えない期間」の架空API。判定は本番APIと同じ lib/vehicleUnavailability を使う。
import { todayJST } from "@/lib/date";
import { daysBetween, unavailablePeriods, type UnavailableConflict } from "@/lib/vehicleUnavailability";

export type PreviewLoan = { vehicle_id: string; loan_date: string; note: string | null };
type Vehicle = { id: string; is_disposed?: boolean; is_unavailable: boolean; unavailable_reason?: string | null };
type Range = { start: string | null; end: string | null };
type State = { vehicles: Vehicle[]; loans: PreviewLoan[]; failNext?: boolean };

export const UNAVAILABILITY_PATH = "/api/admin/vehicles/unavailability";

export const loanDays = (vehicleId: string, start: string, end: string, note: string | null): PreviewLoan[] =>
  daysBetween(start, end).map(loan_date => ({ vehicle_id: vehicleId, loan_date, note }));

export const readUnavailability = (state: State) => ({ periods: unavailablePeriods(state.loans, state.vehicles, todayJST()) });

export function writeUnavailability(state: State, body: Record<string, unknown>, options: {
  canDetach: boolean;
  conflicts?: (inRange: (date: string) => boolean) => UnavailableConflict[];
  detach?: (inRange: (date: string) => boolean) => void;
}) {
  if (state.failNext) { state.failNext = false; throw new Error("保存できませんでした。もう一度保存してください。"); }
  const vehicle = state.vehicles.find(v => v.id === body.vehicleId);
  if (!vehicle) throw new Error("車両が見つかりません。");
  const today = todayJST();
  const period = body.period as Range | null, replace = body.replace as Range | undefined;
  if (period) {
    const inRange = (date: string) => date >= today && (period.start === null || date >= period.start) && (period.end === null || date <= period.end);
    const conflicts = options.conflicts?.(inRange) ?? [];
    if (conflicts.length && !(body.detach && options.canDetach)) return { ok: false, canDetach: options.canDetach, conflicts };
    if (conflicts.length) options.detach?.(inRange);
  }
  if (replace?.start && replace.end) state.loans = state.loans.filter(l => l.vehicle_id !== vehicle.id || l.loan_date < today || l.loan_date < replace.start! || l.loan_date > replace.end!);
  if (replace && replace.end === null) Object.assign(vehicle, { is_unavailable: false, unavailable_reason: null });
  if (period?.start && period.end) {
    const added = loanDays(vehicle.id, period.start, period.end, String(body.reason)).filter(l => l.loan_date >= today);
    const days = new Set(added.map(l => l.loan_date));
    state.loans = [...state.loans.filter(l => l.vehicle_id !== vehicle.id || !days.has(l.loan_date)), ...added];
  } else if (period) Object.assign(vehicle, { is_unavailable: true, unavailable_reason: String(body.reason) });
  return { ok: true };
}
