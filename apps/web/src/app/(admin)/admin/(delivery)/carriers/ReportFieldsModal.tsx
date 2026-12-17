"use client";

import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronRight, faPen } from "@fortawesome/free-solid-svg-icons";
import { EditorModal } from "@/lib/components/EditorModal";
import { Button } from "@/lib/ui/button";
import { INPUT_TYPE_LABEL, type InputType } from "./CarrierEditors";
import { addIcon, iconButtonClass } from "./SettingCard";

type BillingType = "PER_PIECE" | "FIXED";
export type Field = {
  id: string;
  unit_id: string;
  field_key: string;
  label: string;
  input_type: InputType;
  group_label: string | null;
  is_billable: boolean;
  required: boolean;
  sort_order: number;
};
export type Unit = { id: string; carrier_id: string; name: string; code: string | null; billing_type: BillingType; sort_order: number; active: boolean; fields: Field[] };

const badge = "whitespace-nowrap rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600";

/** 荷物の種類ごとに、ドライバーが日報で入力する項目を並べる。 */
export function ReportFieldsModal({ units, editable, onUnit, onField, onClose }: {
  units: Unit[]; editable: boolean; onUnit: (unit?: Unit) => void; onField: (unitId: string, field?: Field) => void; onClose: () => void;
}) {
  return <EditorModal title="日報の項目" variant="setup" onClose={onClose}
    footer={editable && <Button type="button" variant="outline" size="touch" onClick={() => onUnit()}>{addIcon}荷物の種類</Button>}>
    {units.length === 0 ? <p className="text-sm text-slate-500">まだありません</p> : <div className="space-y-3">
      {units.map(unit => <section key={unit.id} aria-label={unit.name} className="overflow-hidden rounded-lg border border-slate-200">
        <div className="flex min-h-11 items-center justify-between gap-2 bg-slate-50 pl-4">
          {editable ? <button type="button" aria-label={`${unit.name}を編集`} onClick={() => onUnit(unit)}
            className="inline-flex min-h-11 min-w-0 items-center gap-2 text-left text-sm font-semibold text-slate-700 hover:text-slate-900">
            <span className="truncate">{unit.name}</span><FontAwesomeIcon icon={faPen} aria-hidden="true" className="size-3 shrink-0 text-slate-400" />
          </button> : <span className="truncate text-sm font-semibold text-slate-700">{unit.name}</span>}
          {editable && <button type="button" aria-label={`${unit.name}に項目を追加`} onClick={() => onField(unit.id)} className={iconButtonClass}>{addIcon}</button>}
        </div>
        {unit.fields.length === 0 ? <p className="px-4 py-3 text-sm text-slate-500">まだありません</p> : <ul className="divide-y divide-slate-100">
          {unit.fields.map(field => {
            const body = <>
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-0 break-words text-sm font-medium text-slate-900 sm:w-32">
                  {field.group_label && <span className="mr-1.5 font-normal text-slate-500">{field.group_label}</span>}{field.label}
                </span>
                <span className="whitespace-nowrap text-sm text-slate-500 sm:w-20">{INPUT_TYPE_LABEL[field.input_type]}</span>
                {field.required && <span className={badge}>必須</span>}
                {field.is_billable && <span className={badge}>計算に使う</span>}
              </span>
              {editable && <FontAwesomeIcon icon={faChevronRight} aria-hidden="true" className="size-2.5 shrink-0 text-slate-300" />}
            </>;
            const row = "flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left";
            return <li key={field.id}>{editable
              ? <button type="button" onClick={() => onField(unit.id, field)} className={`${row} transition-colors hover:bg-slate-50`}>{body}</button>
              : <div className={row}>{body}</div>}</li>;
          })}
        </ul>}
      </section>)}
    </div>}
  </EditorModal>;
}
