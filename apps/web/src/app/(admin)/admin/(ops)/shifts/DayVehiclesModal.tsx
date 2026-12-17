"use client";

import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronDown } from "@fortawesome/free-solid-svg-icons";
import { formatDateSlashWeekdayJP } from "@repo/core/logic/calendar";
import { todayJST } from "@/lib/date";
import { useApi } from "@/lib/useApi";
import { cn } from "@/lib/ui/utils";
import { EditorModal } from "@/lib/components/EditorModal";
import { SmoothCollapse } from "@/lib/components/SmoothCollapse";
import { VehiclePlate, formatPlateOneLine, type VehiclePlateData } from "@/lib/components/VehiclePlate";
import { UNAVAILABILITY_KEY, UnavailableReasonChip, VehicleUnavailabilityEditor } from "@/lib/components/VehicleUnavailabilityEditor";
import { coversDate, periodLabel, type UnavailablePeriod } from "@/lib/vehicleUnavailability";

/** その日の車の一覧。空き・使えない・配車中に分け、行を開いて使えない期間を入れる。 */
export function DayVehiclesModal({ date, vehicles, reasons, usedBy, canEdit, onChanged, onClose }: {
  date: string;
  vehicles: VehiclePlateData[];
  /** その日使えない車 → 理由 */
  reasons: Map<string, string>;
  /** その日配車している車 → ドライバー名 */
  usedBy: Map<string, string>;
  canEdit: boolean;
  onChanged: () => Promise<unknown> | void;
  onClose: () => void;
}) {
  const { data, error, mutate } = useApi<{ periods: UnavailablePeriod[] }>(UNAVAILABILITY_KEY);
  const [openId, setOpenId] = useState<string | null>(null);
  const editable = canEdit && date >= todayJST();
  const periods = data?.periods ?? [];
  const sorted = [...vehicles].sort((a, b) => formatPlateOneLine(a).localeCompare(formatPlateOneLine(b), "ja"));
  const groups = [
    { label: "空いている車", rows: sorted.filter(v => !reasons.has(v.id) && !usedBy.has(v.id)) },
    { label: "使えない車", rows: sorted.filter(v => reasons.has(v.id)) },
    { label: "配車中の車", rows: sorted.filter(v => !reasons.has(v.id) && usedBy.has(v.id)) },
  ].filter(group => group.rows.length > 0);

  return (
    <EditorModal title={formatDateSlashWeekdayJP(date)} variant="shift" trapFocus fixedHeight onClose={onClose}>
      <div className="flex flex-col gap-5">
        {error && <div role="alert" className="flex items-center justify-between gap-3 text-sm text-red-600">
          <span>期間を読み込めませんでした。</span>
          <button type="button" onClick={() => void mutate()} className="min-h-11 whitespace-nowrap rounded-lg border border-slate-300 px-4 text-slate-700 hover:bg-slate-50">再読み込み</button>
        </div>}
        {groups.length === 0 && <p className="py-8 text-center text-sm text-slate-500">車両がありません</p>}
        {groups.map(group => (
          <section key={group.label}>
            <h3 className="flex items-baseline gap-2 text-sm font-semibold text-slate-800">{group.label}<span className="text-xs font-medium tabular-nums text-slate-500">{group.rows.length}台</span></h3>
            <ul className="mt-1 divide-y divide-slate-100">
              {group.rows.map(vehicle => {
                const open = openId === vehicle.id;
                const reason = reasons.get(vehicle.id);
                const period = reason ? periods.find(p => p.vehicleId === vehicle.id && coversDate(p, date)) : undefined;
                return (
                  <li key={vehicle.id}>
                    <button type="button" disabled={!editable || !data} aria-expanded={editable ? open : undefined} onClick={() => setOpenId(open ? null : vehicle.id)}
                      className="flex min-h-16 w-full items-center gap-3 py-2 text-left">
                      <span className="sr-only">{formatPlateOneLine(vehicle)}</span>
                      {/* 使えない理由は右に出すので、プレート側の印は重ねない */}
                      <span aria-hidden="true" className={cn("w-24 shrink-0", reason && "opacity-50")}><VehiclePlate vehicle={{ ...vehicle, is_unavailable: false }} compact className="pointer-events-none w-full" /></span>
                      {reason && <UnavailableReasonChip reason={reason} />}
                      <span className="min-w-0 truncate text-sm tabular-nums text-slate-600">{period ? periodLabel(period) : usedBy.get(vehicle.id)}</span>
                      {editable && <FontAwesomeIcon icon={faChevronDown} aria-hidden="true" className={cn("ml-auto mr-1 size-3 shrink-0 text-slate-400 transition-transform motion-reduce:transition-none", open && "rotate-180")} />}
                    </button>
                    <SmoothCollapse open={open && !!data}>
                      {open && data && <div className="pb-4 pt-1">
                        <VehicleUnavailabilityEditor vehicleId={vehicle.id} periods={periods.filter(p => p.vehicleId === vehicle.id)} canEdit defaultDate={date} openDirectly
                          onSaved={async () => { await Promise.all([mutate(), onChanged()]); setOpenId(null); }} />
                      </div>}
                    </SmoothCollapse>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </EditorModal>
  );
}
