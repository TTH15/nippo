import { CheckboxField } from "@/lib/components/CheckboxField";
import { DayHeadcount } from "./ShiftGridPresentation";
import type { ShiftExportDay } from "@/lib/shiftExport/data";

export const defaultSummaryOptions = { staffing: true, plates: false };
export type SummaryOptions = typeof defaultSummaryOptions;

export function ShiftExportOptions({ value, onChange }: { value: SummaryOptions; onChange(value: SummaryOptions): void }) {
  return <>
    <CheckboxField label="稼働人数・車両過不足" checked={value.staffing} onCheckedChange={staffing => onChange({ ...value, staffing })} />
    <CheckboxField label="空き車両の番号" checked={value.plates} onCheckedChange={plates => onChange({ ...value, plates })} />
  </>;
}

export function ShiftExportSummary({ day, options }: {
  day: Pick<ShiftExportDay, "workingCount" | "surplus" | "freePlates">; options: SummaryOptions;
}) {
  return <>
    {options.staffing && <DayHeadcount count={day.workingCount} balance={day} size="md" />}
    {options.plates && day.freePlates.length > 0 && <span className="mt-1.5 block px-1 pb-1 text-[11px] font-normal leading-snug text-slate-700">
      <strong className="block">空き車両 {day.freePlates.length}台</strong>
      {day.freePlates.map((plate, index) => <span key={index} className="block break-words">{plate}</span>)}
    </span>}
  </>;
}
