"use client";
import { useState } from "react";
import { EditorModal } from "@/lib/components/EditorModal";
import { SmoothCollapse } from "@/lib/components/SmoothCollapse";
import { apiFetch } from "@/lib/api";
import { useApi } from "@/lib/useApi";

type Assignment = { id: string; label: string; value: string };
type Option = { value: string; label: string; disabled?: boolean };
type HistoryItem = { id: string; at: string; actor: string; title: string; detail: string };
const stamp = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const control = "min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm";

export function ShiftCorrectionHistory({ date, driverId }: { date: string; driverId: string }) {
  const [open,setOpen] = useState(false);
  const { data,error,mutate } = useApi<{rows: HistoryItem[]}>(open ? `/api/admin/shifts/corrections/history?driverId=${driverId}&date=${date}` : null, { keepPreviousData: false });
  return <section className="min-w-0">
    <button type="button" className="min-h-11 text-sm font-semibold text-slate-700 underline underline-offset-4" aria-expanded={open} aria-controls="shift-correction-history" onClick={() => setOpen(!open)}>修正履歴</button>
    <SmoothCollapse open={open} id="shift-correction-history">
      {error ? <button type="button" className={control} onClick={() => void mutate()}>履歴を再読み込み</button>
        : !data ? <p role="status">読み込み中…</p> : data.rows.length === 0 ? <p className="text-sm text-slate-600">修正履歴はありません。</p>
        : <ol className="max-h-64 overflow-y-auto divide-y divide-slate-200">{data.rows.map(r => <li key={r.id} className="py-2 text-sm">
          <p className="font-semibold">{r.title}</p>{r.detail && <p>{r.detail}</p>}
          <p className="text-xs text-slate-600">{stamp.format(new Date(r.at))}　{r.actor}</p>
        </li>)}</ol>}
    </SmoothCollapse>
  </section>;
}

export function ShiftCorrectionDialog({ driverId, driverName, date, canUnlock, unavailable = false, assignments = [], options = [], onClose, onOpened, onVehicleSaved }: {
  driverId: string; driverName: string; date: string; canUnlock: boolean; unavailable?: boolean;
  assignments?: Assignment[]; options?: Option[]; onClose: () => void; onOpened: () => Promise<unknown>; onVehicleSaved?: () => Promise<unknown>;
}) {
  const [mode,setMode] = useState<"vehicle"|"shift"|null>(null);
  const [shiftId,setShiftId] = useState(assignments[0]?.id ?? "");
  const row = assignments.find(a => a.id === shiftId);
  const [expected,setExpected] = useState(row?.value ?? "");
  const [value,setValue] = useState(row?.value ?? "");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const submit = async () => {
    setBusy(true); setError("");
    try {
      if (mode === "vehicle" && row) {
        await apiFetch("/api/admin/shifts/corrections/vehicle", { method: "POST", body: JSON.stringify({
          driverId,date,shiftId,vehicleId: value && value !== "external" ? value : null, external: value === "external",
          expected: expected && expected !== "external" ? expected : null, expectedExternal: expected === "external",
        }) });
        await onVehicleSaved?.();
      } else if (mode === "shift") {
        await apiFetch("/api/admin/shifts/corrections", { method: "POST", body: JSON.stringify({ driverId,date }) });
        await onOpened();
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存できませんでした");
      if (mode === "vehicle") { setMode(null); await onVehicleSaved?.(); }
    } finally { setBusy(false); }
  };
  const day = new Intl.DateTimeFormat("ja-JP",{ month:"long",day:"numeric",weekday:"short",timeZone:"Asia/Tokyo" }).format(new Date(date));
  return <EditorModal title={day+"　"+driverName} variant="shift" onClose={() => { if (!busy) onClose(); }}>
    <div className="max-h-[70dvh] space-y-4 overflow-y-auto px-4 py-4">
      {unavailable ? <button type="button" className={control} onClick={() => void onOpened()}>確定状態を再読み込み</button> : <>
        {canUnlock ? <div className="flex flex-wrap gap-2">
          {onVehicleSaved && assignments.length > 0 && <button type="button" className={control} disabled={busy} aria-pressed={mode==="vehicle"} onClick={() => { setMode("vehicle"); setExpected(row?.value ?? ""); setValue(row?.value ?? ""); setError(""); }}>車両のみ訂正</button>}
          <button type="button" className={control} disabled={busy} aria-pressed={mode==="shift"} onClick={() => { setMode("shift"); setError(""); }}>シフトを修正</button>
        </div> : <p className="text-sm text-slate-600">管理者に修正を依頼してください。</p>}
        {mode==="vehicle" && row && <div className="space-y-3">
          <p className="text-sm">日報の承認・確定を維持します。</p>
          <label className="grid gap-1 text-sm">コース・便<select disabled={busy} className={control} value={shiftId} onChange={e => {
            const original = assignments.find(a => a.id===e.target.value)?.value ?? "";
            setShiftId(e.target.value); setExpected(original); setValue(original);
          }}>{assignments.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
          <label className="grid gap-1 text-sm">訂正後の車両<select disabled={busy} className={control} value={value} onChange={e => setValue(e.target.value)}>
            <option value="">車両なし</option><option value="external">他社車両</option>
            {row.value && row.value!=="external" && !options.some(o=>o.value===expected) && <option value={row.value} disabled>現在の登録車両</option>}
            {options.map(o => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
          </select></label>
        </div>}
        {mode==="shift" && <p className="text-sm text-amber-900">この日の承認と確定を解除します。修正後に日報の再承認が必要です。</p>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {mode && <button type="button" onClick={() => void submit()} disabled={busy || (mode==="vehicle" && (!row || value===expected))} className="min-h-11 rounded-lg bg-slate-800 px-4 text-sm font-semibold text-white disabled:opacity-50">{mode==="vehicle" ? "車両を保存" : "承認を解除して修正を開始"}</button>}
      </>}
      <ShiftCorrectionHistory date={date} driverId={driverId}/>
    </div>
  </EditorModal>;
}
