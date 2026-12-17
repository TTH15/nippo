"use client";

import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronRight, faPlus } from "@fortawesome/free-solid-svg-icons";
import { formatDateSlashWeekdayJP } from "@repo/core/logic/calendar";
import { apiFetch } from "@/lib/api";
import { dateToReportDateStr, reportDateStrToDate, todayJST } from "@/lib/date";
import { cn } from "@/lib/ui/utils";
import { CheckboxField } from "@/lib/components/CheckboxField";
import { DatePicker } from "@/lib/components/DatePicker";
import {
  coversDate, LOAN_REASON, REASON_MAX_LENGTH, UNAVAILABLE_REASONS, periodLabel,
  type UnavailableConflict, type UnavailablePeriod,
} from "@/lib/vehicleUnavailability";

export const UNAVAILABILITY_KEY = "/api/admin/vehicles/unavailability";
const OTHER = "その他";
const CONFLICTS_SHOWN = 5;

type SaveResult = { ok: boolean; canDetach?: boolean; conflicts?: UnavailableConflict[] };

/** 理由の印。貸出は出払っているだけなので灰、故障・整備などは黄で分ける。 */
export function UnavailableReasonChip({ reason }: { reason: string }) {
  return <span title={reason} className={cn("inline-block max-w-48 shrink-0 truncate rounded px-2 py-1 text-xs font-semibold leading-none",
    reason === LOAN_REASON ? "bg-slate-200 text-slate-700" : "bg-amber-100 text-amber-900")}>{reason}</span>;
}

function PeriodForm({ vehicleId, initial, defaultDate, onSaved, onCancel }: {
  vehicleId: string;
  initial: UnavailablePeriod | null;
  defaultDate: string;
  onSaved: () => Promise<unknown> | void;
  onCancel?: () => void;
}) {
  const today = todayJST();
  const preset = !initial || (UNAVAILABLE_REASONS as readonly string[]).includes(initial.reason);
  const [choice, setChoice] = useState<string>(initial ? (preset ? initial.reason : OTHER) : LOAN_REASON);
  const [other, setOther] = useState(preset ? "" : initial?.reason ?? "");
  const [start, setStart] = useState(initial?.start ?? defaultDate);
  const [end, setEnd] = useState(initial?.end ?? initial?.start ?? defaultDate);
  const [openEnded, setOpenEnded] = useState(!!initial && initial.end === null);
  const [busy, setBusy] = useState<"save" | "release" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<SaveResult | null>(null);

  // 入力を変えたら、前の期間で調べた重なりは捨てる
  const edit = (change: () => void) => { change(); setConflict(null); setError(null); };
  const reason = choice === OTHER ? other.trim() : choice;

  const send = async (kind: "save" | "release", detach = false) => {
    if (kind === "save" && !reason) return setError("理由を入力してください。");
    setBusy(kind);
    setError(null);
    try {
      const result = await apiFetch<SaveResult>(UNAVAILABILITY_KEY, {
        method: "POST",
        body: JSON.stringify({
          vehicleId, detach,
          period: kind === "release" ? null : openEnded ? { start: null, end: null } : { start, end },
          ...(kind === "save" ? { reason } : {}),
          ...(initial ? { replace: { start: initial.start, end: initial.end } } : {}),
        }),
      });
      if (!result.ok) return setConflict(result);
      await onSaved();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "保存できませんでした。もう一度保存してください。");
    } finally {
      setBusy(null);
    }
  };

  const dateClass = "h-11 min-w-0 flex-1 px-2.5 text-sm tabular-nums";
  // 同じ日に複数の便があっても、人と日で1行にする
  const conflicts = [...new Map((conflict?.conflicts ?? []).map(row => [`${row.date}:${row.driverName}`, row])).values()];
  return (
    <div className="flex flex-col gap-3">
      <div role="radiogroup" aria-label="理由" className="grid grid-cols-4 gap-1.5">
        {[...UNAVAILABLE_REASONS, OTHER].map(name => (
          <button key={name} type="button" role="radio" aria-checked={choice === name} disabled={!!busy} onClick={() => edit(() => setChoice(name))}
            className={cn("h-11 whitespace-nowrap rounded-lg border text-sm transition-colors", choice === name
              ? "border-slate-800 bg-slate-800 font-medium text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50")}>{name}</button>
        ))}
      </div>
      {choice === OTHER && <input aria-label="理由の内容" autoFocus maxLength={REASON_MAX_LENGTH} value={other} disabled={!!busy} placeholder="例：車検"
        onChange={event => { const value = event.target.value; edit(() => setOther(value)); }}
        className="h-11 w-full rounded-lg border border-slate-300 px-3 text-base outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200 sm:text-sm" />}
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">{openEnded ? <span className="flex h-11 flex-1 items-center rounded-lg bg-slate-100 px-3 text-sm text-slate-700">今日から</span> : <>
          <DatePicker ariaLabel="開始日" displayFormat="M/d（E）" className={dateClass} value={reportDateStrToDate(start)} fromDate={reportDateStrToDate(today)}
            disabled={!!busy || start < today} onChange={date => { if (date) edit(() => { const next = dateToReportDateStr(date); setStart(next); if (end < next) setEnd(next); }); }} />
          <span aria-hidden="true" className="text-slate-400">〜</span>
          <DatePicker ariaLabel="終了日" displayFormat="M/d（E）" className={dateClass} value={reportDateStrToDate(end)} fromDate={reportDateStrToDate(start > today ? start : today)}
            disabled={!!busy} onChange={date => { if (date) edit(() => setEnd(dateToReportDateStr(date))); }} />
        </>}</div>
        <CheckboxField label="終わり未定" checked={openEnded} disabled={!!busy} onCheckedChange={checked => edit(() => setOpenEnded(checked))} className="-ml-3 shrink-0 whitespace-nowrap sm:ml-0" />
      </div>
      {conflict && <div role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
        <p className="font-semibold">配車が入っています</p>
        <ul className="mt-1.5 flex flex-col gap-1">
          {conflicts.slice(0, CONFLICTS_SHOWN).map((row, index) => <li key={index} className="flex gap-3"><span className="tabular-nums">{formatDateSlashWeekdayJP(row.date)}</span><span className="truncate">{row.driverName}</span></li>)}
          {conflicts.length > CONFLICTS_SHOWN && <li>ほか{conflicts.length - CONFLICTS_SHOWN}件</li>}
        </ul>
        {!conflict.canDetach && <p className="mt-2">配車の担当者に変更を依頼してください。</p>}
      </div>}
      {error && <p role="alert" className="text-balance text-sm font-medium text-red-600">{error}</p>}
      <div className="flex items-center justify-end gap-2">
        {initial && <button type="button" disabled={!!busy} onClick={() => void send("release")}
          className="mr-auto min-h-11 whitespace-nowrap rounded-lg border border-slate-300 px-4 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50">{busy === "release" ? "解除中…" : "解除"}</button>}
        {onCancel && <button type="button" disabled={!!busy} onClick={onCancel} className="min-h-11 whitespace-nowrap rounded-lg px-3 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-50">やめる</button>}
        {(!conflict || conflict.canDetach) && <button type="button" disabled={!!busy} aria-busy={busy === "save" || undefined} onClick={() => void send("save", !!conflict)}
          className="min-h-11 whitespace-nowrap rounded-lg bg-slate-800 px-5 text-sm font-medium text-white transition-colors hover:bg-slate-700 disabled:opacity-50">
          {busy === "save" ? "保存中…" : conflict ? "配車から外して保存" : "保存"}</button>}
      </div>
    </div>
  );
}

/** 1台分の「使えない期間」。車両管理の編集画面と、シフト表の車の一覧で同じものを使う。 */
export function VehicleUnavailabilityEditor({ vehicleId, periods, canEdit, defaultDate, openDirectly = false, onSaved }: {
  vehicleId: string;
  periods: UnavailablePeriod[];
  canEdit: boolean;
  /** 新しく足すときの初期日 */
  defaultDate?: string;
  /** 一覧を挟まず入力欄を開く。その日にかかる期間があればそれを、期間が1つも無ければ新規を出す */
  openDirectly?: boolean;
  onSaved: () => Promise<unknown> | void;
}) {
  const own = periods.filter(period => period.vehicleId === vehicleId);
  const [editing, setEditing] = useState<number | "new" | null>(() => {
    if (!openDirectly) return null;
    const current = own.findIndex(period => coversDate(period, defaultDate ?? todayJST()));
    return current >= 0 ? current : own.length === 0 ? "new" : null;
  });
  const saved = async () => { await onSaved(); setEditing(null); };
  return (
    <div className="flex flex-col gap-2">
      {own.map((period, index) => editing === index
        ? <PeriodForm key={index} vehicleId={vehicleId} initial={period} defaultDate={defaultDate ?? todayJST()} onSaved={saved} onCancel={openDirectly ? undefined : () => setEditing(null)} />
        : <button key={index} type="button" disabled={!canEdit} onClick={() => setEditing(index)}
            className="flex min-h-12 w-full items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 text-left text-sm transition-colors enabled:hover:bg-slate-50">
            <UnavailableReasonChip reason={period.reason} />
            <span className="whitespace-nowrap tabular-nums text-slate-700">{periodLabel(period)}</span>
            {canEdit && <FontAwesomeIcon icon={faChevronRight} className="ml-auto size-2.5 text-slate-300" aria-hidden="true" />}
          </button>)}
      {editing === "new" && <PeriodForm vehicleId={vehicleId} initial={null} defaultDate={defaultDate ?? todayJST()} onSaved={saved} onCancel={openDirectly && own.length === 0 ? undefined : () => setEditing(null)} />}
      {canEdit && editing === null && !own.some(period => period.end === null) && <button type="button" aria-label="使えない期間を追加" onClick={() => setEditing("new")}
        className="flex min-h-11 w-full items-center justify-center rounded-lg border border-dashed border-slate-300 text-slate-500 hover:bg-slate-50"><FontAwesomeIcon icon={faPlus} className="size-3.5" /></button>}
    </div>
  );
}
