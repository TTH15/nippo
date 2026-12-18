"use client";

import { formatDateSlashWeekdayJP } from "@repo/core/logic/calendar";
import type { ReportContentUnit } from "@/lib/reportContent";
import { AddRequestItem, rowActionPrimary, rowActionSecondary } from "./ReportCards";

export type CourseRequestItem = { id: string; courseName: string; courseColor?: string | null; cycleNo: number; content: ReportContentUnit[]; approved?: boolean };
export type CourseRequestDay = { driverId: string; driverName: string; date: string; revision: string; reports: CourseRequestItem[]; requests: CourseRequestItem[] };

/**
 * 追加申請は通常、日報一覧のその人・その日の行に並べる。
 * 一覧に出ていない日（表示範囲の外など）の申請だけ、ここで日報と一緒に見せる。
 */
export function CourseRequestCards({ days, canWrite, busy, onDecide }: {
  days: CourseRequestDay[]; canWrite: boolean; busy: boolean; onDecide: (day: CourseRequestDay, approve: boolean) => void;
}) {
  if (!days.length) return null;
  return <section className="mb-6 space-y-3" aria-label="コース・便の追加申請">
    <h2 className="text-sm font-semibold text-slate-700">コース・便の追加申請</h2>
    {days.map(day => <article key={`${day.driverId}:${day.date}`} className="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">{day.driverName}</h3><span className="text-xs text-slate-500">{formatDateSlashWeekdayJP(day.date)}</span></div>
      <div className="space-y-3">
        {day.reports.map(r => <AddRequestItem key={r.id} item={r} label={r.approved ? "承認済み" : "提出済み"} />)}
        {day.requests.map(r => <AddRequestItem key={r.id} item={r} />)}
      </div>
      {canWrite && <div className="flex gap-2 border-t border-slate-100 pt-3">
        <button type="button" disabled={busy} className={rowActionPrimary} onClick={() => onDecide(day, true)}>承認</button>
        <button type="button" disabled={busy} className={rowActionSecondary} onClick={() => onDecide(day, false)}>却下</button>
      </div>}
    </article>)}
  </section>;
}
