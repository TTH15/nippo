"use client";

import { useMemo, useState } from "react";
import type { MeShift, MeShiftsResponse } from "@repo/core/types";
import { getDaysInMonth, toLocalDateStr } from "@repo/core/logic/calendar";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronLeft, faChevronRight, faLocationDot, faCar } from "@fortawesome/free-solid-svg-icons";
import { MonthYearPicker } from "@/lib/components/MonthYearPicker";
import { VehiclePlate } from "@/lib/components/VehiclePlate";
import { Skeleton } from "@/lib/components/Skeleton";
import { todayJST } from "@/lib/date";
import { formatDateSlashWeekdayJP } from "@repo/core/logic/calendar";
import { cn } from "@/lib/ui/utils";

const weekdays = ["日", "月", "火", "水", "木", "金", "土"];
const timeLabel = (time?: string | null) => time?.slice(0, 5) || "未設定";

export function DriverShiftCalendar({ month, onMonthChange, data, loading, error, onRetry }: {
  month: { year: number; month: number }; onMonthChange(month: { year: number; month: number }): void;
  data?: MeShiftsResponse; loading: boolean; error: boolean; onRetry(): void;
}) {
  const today = todayJST();
  const days = useMemo(() => getDaysInMonth(month.year, month.month - 1), [month.year, month.month]);
  const byDate = useMemo(() => {
    const rows = new Map<string, MeShift[]>();
    for (const shift of data?.shifts ?? []) rows.set(shift.shift_date, [...(rows.get(shift.shift_date) ?? []), shift]);
    for (const shifts of rows.values()) shifts.sort((a, b) => (a.meeting_time || "99:99").localeCompare(b.meeting_time || "99:99") || a.slot - b.slot);
    return rows;
  }, [data]);
  const restKnown = Array.isArray(data?.rest_days) && !data?.rest_days_unavailable;
  const rests = data?.rest_days ?? [];
  const defaultDay = days.find(date => toLocalDateStr(date) === today) ?? days[0];
  const [selection, setSelection] = useState(toLocalDateStr(defaultDay));
  const dayShifts = byDate.get(selection) ?? [];
  const selectedRests = rests.filter(rest => rest.date === selection);
  const restSummary = (date: string) => {
    const requested = rests.filter(rest => rest.date === date);
    if (requested.some(rest => !rest.slot_label)) return requested.some(rest => rest.kind === "requested") ? "希望休" : "休";
    if (requested.length) return "一部休";
    if (!byDate.has(date)) return restKnown ? "休" : "割当なし";
    return "";
  };
  const stepMonth = (delta: number) => {
    const date = new Date(month.year, month.month - 1 + delta, 1, 12);
    onMonthChange({ year: date.getFullYear(), month: date.getMonth() + 1 });
  };

  return <section aria-label="自分のシフト" className="space-y-4">
    <div className="flex items-center gap-2">
      <button type="button" aria-label="前月のシフト" onClick={() => stepMonth(-1)} className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600"><FontAwesomeIcon icon={faChevronLeft} /></button>
      <MonthYearPicker value={month} onChange={onMonthChange} className="h-11 min-w-0 flex-1 justify-center border-slate-200 bg-white px-2 text-sm font-semibold" />
      <button type="button" aria-label="翌月のシフト" onClick={() => stepMonth(1)} className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600"><FontAwesomeIcon icon={faChevronRight} /></button>
      <button type="button" className="min-h-11 shrink-0 px-2 text-xs font-semibold text-slate-600" onClick={() => {
        const date = new Date(today + "T12:00:00");
        onMonthChange({ year: date.getFullYear(), month: date.getMonth() + 1 });
        setSelection(today);
      }}>今日</button>
    </div>

    {error ? <div role="alert" className="rounded-lg border border-red-200 bg-white p-4 text-sm text-red-700">
      シフトを取得できませんでした。
      <button type="button" className="ml-2 min-h-11 font-semibold underline" onClick={onRetry}>再読み込み</button>
    </div> : <>
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50">
          {weekdays.map((day, i) => <span key={day} className={cn("py-2 text-center text-xs font-medium", i === 0 ? "text-red-700" : i === 6 ? "text-blue-700" : "text-slate-500")}>{day}</span>)}
        </div>
        <div role="group" aria-label="日付を選択" className="grid grid-cols-7 gap-px bg-slate-200">
          {Array.from({ length: days[0].getDay() }, (_, i) => <div key={"empty-" + i} aria-hidden className="min-h-20 bg-slate-50" />)}
          {days.map(date => {
            const key = toLocalDateStr(date), shifts = byDate.get(key) ?? [], rest = restSummary(key);
            const vehicles = new Map<string, { shift: MeShift; cycles: string[] }>();
            for (const shift of shifts) {
              const vehicleKey = shift.vehicle?.id ?? (shift.uses_external_vehicle ? "external" : shift.vehicle_unavailable ? "unavailable" : "none");
              const entry = vehicles.get(vehicleKey);
              const cycle = shift.cycle_label || shift.slot + "便";
              if (entry) entry.cycles.push(cycle);
              else vehicles.set(vehicleKey, { shift, cycles: [cycle] });
            }
            const label = formatDateSlashWeekdayJP(key) + "、" + (shifts.length ? shifts.map(s => [s.course_name, s.cycle_label].filter(Boolean).join(" ")).join("、") : rest);
            return <button key={key} type="button" aria-label={label} aria-pressed={selection === key} disabled={loading}
              onClick={() => setSelection(key)}
              className={cn("relative flex min-h-20 min-w-0 flex-col items-center gap-1 bg-white px-0.5 py-2 text-xs focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-500",
                selection === key && "z-[1] bg-amber-50 ring-2 ring-inset ring-amber-400",
                date.getDay() === 0 ? "text-red-700" : date.getDay() === 6 ? "text-blue-700" : "text-slate-800")}>
              <span className={cn("flex size-6 items-center justify-center rounded-full text-sm tabular-nums", key === today && "bg-slate-900 font-bold text-white")}>{date.getDate()}</span>
              {loading ? <Skeleton className="mt-1 h-3 w-7" /> : shifts.length ? <>
                <span className="flex w-full min-w-0 items-center justify-center gap-1 text-slate-700">
                  <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: shifts[0].course_color || "#64748b" }} />
                  <span className="truncate text-[11px]">{shifts[0].course_name || "稼働"}</span>
                </span>
                {shifts.length > 1 && <span className="text-[10px] text-slate-500">{shifts.length}便</span>}
                <span className="mt-0.5 grid w-full min-w-0 gap-1">
                  {[...vehicles].map(([vehicleKey, { shift, cycles }]) => <span key={vehicleKey} className="block min-w-0">
                    {vehicles.size > 1 && <span className="block truncate text-[9px] leading-4 text-slate-500">{cycles.join("・")}</span>}
                    {shift.vehicle ? <span className="block w-full" role="img"
                      aria-label={[shift.vehicle.number_prefix, shift.vehicle.number_class, shift.vehicle.number_hiragana, shift.vehicle.number_numeric].filter(Boolean).join(" ")}>
                      <VehiclePlate vehicle={shift.vehicle} compact glow={false} showDefaults={false}
                        className="w-full !max-w-none min-w-0 pointer-events-none" />
                    </span> :
                      <span className="flex min-h-6 items-center justify-center rounded border border-slate-200 bg-slate-100 text-[10px] leading-3 text-slate-600">
                        {shift.uses_external_vehicle ? "他社" : shift.vehicle_unavailable ? "取得失敗" : "未割当"}
                      </span>}
                  </span>)}
                </span>
                {rest && <span className="text-[10px] font-semibold text-amber-800">{restKnown || rests.some(r => r.date === key) ? rest : "—"}</span>}
              </> : <span className={cn("mt-1 text-[11px]", rest === "希望休" ? "font-semibold text-amber-800" : "text-slate-400")}>{restKnown || rests.some(r => r.date === key) ? rest : "—"}</span>}
            </button>;
          })}
          {Array.from({ length: (7 - (days[0].getDay() + days.length) % 7) % 7 }, (_, i) =>
            <div key={"trailing-" + i} aria-hidden className="min-h-20 bg-slate-50" />)}
        </div>
      </div>

      {loading ? <Skeleton className="h-44 w-full rounded-xl" /> : <section aria-label="選択日の予定" className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900">{formatDateSlashWeekdayJP(selection)}</h2>
          <span className="text-xs text-slate-500">{dayShifts.length ? dayShifts.length + "便" : restSummary(selection)}</span>
        </div>
        {selectedRests.map((rest, i) => <p key={i} className="mb-3 text-sm font-semibold text-amber-800">
          {rest.kind === "requested" ? "希望休" : "休"}{rest.slot_label ? "（" + rest.slot_label + "）" : ""}
        </p>)}
        {!!dayShifts.length && selectedRests.some(rest => !rest.slot_label) && <p role="alert" className="mb-3 text-sm text-amber-800">希望休と稼働が重なっています。管理者に確認してください。</p>}
        {!dayShifts.length && <p className="text-sm text-slate-500">{restSummary(selection) === "希望休" ? "この日は希望休です。" : restKnown ? "この日の稼働はありません。" : "シフトの割当はありません。"}</p>}
        <div className="divide-y divide-slate-200">
          {dayShifts.map((shift, i) => <article key={i} className="space-y-3 py-4 first:pt-0 last:pb-0">
            <div className="border-l-[3px] pl-3" style={{ borderColor: shift.course_color || "#64748b" }}>
              <h3 className="break-words text-sm font-semibold leading-6 text-slate-900">{shift.course_full_name || shift.course_name || "コース未設定"}</h3>
              <p className="text-xs text-slate-500">{shift.cycle_label || shift.slot + "便"}</p>
            </div>
            <dl className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3">
              <div><dt className="text-xs text-slate-500">集合</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-slate-900">{timeLabel(shift.meeting_time)}</dd></div>
              <div><dt className="text-xs text-slate-500">終了予定</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-slate-900">{timeLabel(shift.end_time)}</dd></div>
            </dl>
            <p className="flex items-start gap-2 text-sm leading-6 text-slate-700"><FontAwesomeIcon icon={faLocationDot} className="mt-1 shrink-0 text-slate-400" /><span className="min-w-0 break-words">{shift.meeting_place || "集合場所は未設定です。"}</span></p>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 text-xs text-slate-500"><FontAwesomeIcon icon={faCar} />使用車両</span>
              {shift.vehicle ? <span className="block w-36 max-w-full" role="img" aria-label={[shift.vehicle.number_prefix, shift.vehicle.number_class, shift.vehicle.number_hiragana, shift.vehicle.number_numeric].filter(Boolean).join(" ")}>
                <VehiclePlate vehicle={shift.vehicle} compact glow={false} className="w-full !max-w-none" />
              </span> : <span className="text-sm text-slate-600">{shift.uses_external_vehicle ? "他社車両" : shift.vehicle_unavailable ? "車両情報を取得できません" : "車両なし"}</span>}
            </div>
            {shift.vehicle?.is_unavailable && <p role="alert" className="text-sm text-red-700">この車両は利用停止中です。{shift.vehicle.unavailable_reason || "管理者に確認してください。"}</p>}
          </article>)}
        </div>
        {data?.rest_days_unavailable && <p role="alert" className="mt-3 text-xs text-amber-800">希望休の情報を取得できませんでした。</p>}
      </section>}
    </>}
  </section>;
}
