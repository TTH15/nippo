"use client";

import { useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faTrash } from "@fortawesome/free-solid-svg-icons";
import { apiFetch } from "@/lib/api";
import { ConfirmDialog } from "@/lib/components/ConfirmDialog";
import { CustomSelect } from "@/lib/components/CustomSelect";
import { EditorModal } from "@/lib/components/EditorModal";
import { Button } from "@/lib/ui/button";
import { dropBlanks, hasMissingName, removedNames, saveReportFields, type DraftField, type DraftUnit, type InputType } from "./reportFieldsDraft";
import { addIcon, iconButtonClass } from "./SettingCard";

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
export type Unit = { id: string; carrier_id: string; name: string; code: string | null; billing_type: "PER_PIECE" | "FIXED"; sort_order: number; active: boolean; fields: Field[] };

const INPUT_TYPE_LABEL: Record<InputType, string> = { INT: "数値", TEXT: "文字", TIME: "時刻", BOOL: "はい・いいえ" };
const inputTypes = (Object.keys(INPUT_TYPE_LABEL) as InputType[]).map(value => ({ value, label: INPUT_TYPE_LABEL[value] }));
const badge = "whitespace-nowrap rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600";
const trashClass = "flex size-11 shrink-0 items-center justify-center rounded-md text-slate-400 hover:text-red-600";
const inputClass = (invalid: boolean) => `h-11 min-w-0 rounded-lg border bg-white px-3 text-base text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none sm:text-sm ${invalid ? "border-red-400" : "border-slate-200"}`;

const toDraft = (units: Unit[]): DraftUnit[] => units.map(unit => ({
  key: unit.id, id: unit.id, name: unit.name,
  fields: unit.fields.map(field => ({ key: field.id, id: field.id, label: field.label, inputType: field.input_type, groupLabel: field.group_label ?? "", isBillable: field.is_billable, required: field.required })),
}));

/** 荷物の種類ごとに、ドライバーが日報で入力する項目を並べる。種類も項目もこの1画面で直し、まとめて保存する。 */
export function ReportFieldsModal({ carrierId, units, editable, onSaved, onClose }: {
  carrierId: string; units: Unit[]; editable: boolean; onSaved: () => Promise<unknown>; onClose: () => void;
}) {
  return editable
    ? <ReportFieldsEditor carrierId={carrierId} units={units} onSaved={onSaved} onClose={onClose} />
    : <ReportFieldsView units={units} onClose={onClose} />;
}

function ReportFieldsEditor({ carrierId, units, onSaved, onClose }: { carrierId: string; units: Unit[]; onSaved: () => Promise<unknown>; onClose: () => void }) {
  const saved = useRef<DraftUnit[]>(toDraft(units));
  const [draft, setDraft] = useState<DraftUnit[]>(saved.current);
  const nextKey = useRef(0);
  const [focusKey, setFocusKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showMissing, setShowMissing] = useState(false);
  const [confirm, setConfirm] = useState<{ message: string; label: string; run: () => void } | null>(null);

  const newKey = () => { nextKey.current += 1; const key = `new-${nextKey.current}`; setFocusKey(key); return key; };
  const setUnit = (key: string, change: (unit: DraftUnit) => DraftUnit) => setDraft(list => list.map(unit => unit.key === key ? change(unit) : unit));
  const setField = (unitKey: string, key: string, patch: Partial<DraftField>) =>
    setUnit(unitKey, unit => ({ ...unit, fields: unit.fields.map(field => field.key === key ? { ...field, ...patch } : field) }));
  const addField = (unitKey: string) => {
    const key = newKey();
    setUnit(unitKey, unit => ({ ...unit, fields: [...unit.fields, { key, label: "", inputType: "INT", groupLabel: "", isBillable: false, required: false }] }));
  };
  const addUnit = () => { const key = newKey(); setDraft(list => [...list, { key, name: "", fields: [] }]); };

  const save = async (target: DraftUnit[]) => {
    setBusy(true);
    setError("");
    try {
      await saveReportFields({ carrierId, saved: saved.current, draft: target, request: apiFetch, onProgress: (nextSaved, nextDraft) => { saved.current = nextSaved; setDraft(nextDraft); } });
      await onSaved();
      onClose();
    } catch (e) {
      // 断られた削除は元の行に戻す
      setDraft(list => {
        const kept = list.map(unit => {
          const before = saved.current.find(item => item.key === unit.key);
          return { ...unit, fields: [...unit.fields, ...(before?.fields.filter(field => !unit.fields.some(item => item.key === field.key)) ?? [])] };
        });
        return [...kept, ...saved.current.filter(unit => !list.some(item => item.key === unit.key))];
      });
      setError(e instanceof Error && e.message ? e.message : "保存できませんでした。もう一度お試しください");
      setBusy(false);
      void onSaved();
    }
  };
  const submit = () => {
    const target = dropBlanks(draft);
    if (hasMissingName(target)) {
      setShowMissing(true);
      setError("名前を入力してください");
      return;
    }
    const removed = removedNames(saved.current, target);
    if (removed.length) setConfirm({ message: `${removed.map(name => `「${name}」`).join("")}を削除して保存しますか？`, label: "削除して保存", run: () => void save(target) });
    else void save(target);
  };
  const close = () => {
    if (busy) return;
    if (JSON.stringify(dropBlanks(draft)) === JSON.stringify(dropBlanks(saved.current))) onClose();
    else setConfirm({ message: "保存していない変更があります。破棄しますか？", label: "破棄", run: onClose });
  };

  return <>
    <EditorModal title="日報の項目" onClose={close}
      footer={<div className="space-y-2">
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex items-center justify-between gap-2">
          <Button type="button" variant="outline" size="touch" disabled={busy} onClick={addUnit}>{addIcon}荷物の種類</Button>
          <Button type="button" size="touch" disabled={busy} onClick={submit}>{busy ? "保存中..." : "保存"}</Button>
        </div>
      </div>}>
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        {draft.length === 0 && <p className="text-sm text-slate-500">まだありません</p>}
        {draft.map(unit => {
          const unitName = unit.name || "新しい種類";
          return <section key={unit.key} aria-label={unitName} className="overflow-hidden rounded-lg border border-slate-200">
            <div className="flex items-center gap-1 bg-slate-50 py-1.5 pl-3">
              <input type="text" aria-label="荷物の種類" placeholder="例: 宅急便" value={unit.name} autoFocus={focusKey === unit.key}
                onChange={event => setUnit(unit.key, item => ({ ...item, name: event.target.value }))}
                className={`${inputClass(showMissing && !unit.name.trim())} flex-1 font-semibold sm:max-w-56`} />
              <button type="button" aria-label={`${unitName}を削除`} className={trashClass} onClick={() => setDraft(list => list.filter(item => item.key !== unit.key))}><FontAwesomeIcon icon={faTrash} className="size-3.5" /></button>
              <button type="button" aria-label={`${unitName}に項目を追加`} className={`${iconButtonClass} ml-auto`} onClick={() => addField(unit.key)}>{addIcon}</button>
            </div>
            <ul className="divide-y divide-slate-100">
              {unit.fields.map(field => {
                const name = field.label || "新しい項目";
                const toggle = (label: string, on: boolean, change: () => void) => <button type="button" aria-pressed={on} aria-label={`${name}: ${label}`} onClick={change}
                  className={`h-11 whitespace-nowrap rounded-lg border px-3 text-xs font-medium transition-colors ${on ? "border-amber-300 bg-amber-100/70 text-amber-900" : "border-slate-200 bg-white text-slate-400 hover:text-slate-700"}`}>{label}</button>;
                return <li key={field.key} className="flex flex-wrap items-center gap-2 py-2.5 pl-3 pr-1">
                  <input type="text" aria-label={`${name}の見出し`} placeholder="見出し" value={field.groupLabel} onChange={event => setField(unit.key, field.key, { groupLabel: event.target.value })} className={`${inputClass(false)} w-20`} />
                  <input type="text" aria-label="項目名" placeholder="例: 完了個数" value={field.label} autoFocus={focusKey === field.key}
                    onChange={event => setField(unit.key, field.key, { label: event.target.value })} className={`${inputClass(showMissing && !field.label.trim())} flex-[1_1_7rem]`} />
                  <button type="button" aria-label={`${name}を削除`} className={`${trashClass} sm:order-last`} onClick={() => setUnit(unit.key, item => ({ ...item, fields: item.fields.filter(own => own.key !== field.key) }))}><FontAwesomeIcon icon={faTrash} className="size-3.5" /></button>
                  <div className="w-28 shrink-0"><CustomSelect ariaLabel={`${name}の入力方法`} size="md" clearable={false} value={field.inputType} options={inputTypes}
                    onChange={value => setField(unit.key, field.key, { inputType: value as InputType })} triggerClassName="!h-11 !min-h-0 !rounded-lg !border !border-slate-200 !px-3 !py-0" /></div>
                  {toggle("必須", field.required, () => setField(unit.key, field.key, { required: !field.required }))}
                  {toggle("計算に使う", field.isBillable, () => setField(unit.key, field.key, { isBillable: !field.isBillable }))}
                </li>;
              })}
            </ul>
          </section>;
        })}
      </fieldset>
    </EditorModal>
    <ConfirmDialog open={!!confirm} message={confirm?.message ?? ""} confirmLabel={confirm?.label} onClose={() => setConfirm(null)} onConfirm={() => confirm?.run()} />
  </>;
}

function ReportFieldsView({ units, onClose }: { units: Unit[]; onClose: () => void }) {
  return <EditorModal title="日報の項目" variant="setup" onClose={onClose}>
    {units.length === 0 ? <p className="text-sm text-slate-500">まだありません</p> : <div className="space-y-3">
      {units.map(unit => <section key={unit.id} aria-label={unit.name} className="overflow-hidden rounded-lg border border-slate-200">
        <h3 className="bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-700">{unit.name}</h3>
        {unit.fields.length === 0 ? <p className="px-4 py-3 text-sm text-slate-500">まだありません</p> : <ul className="divide-y divide-slate-100">
          {unit.fields.map(field => <li key={field.id} className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
            <span className="min-w-0 break-words text-sm font-medium text-slate-900 sm:w-32">
              {field.group_label && <span className="mr-1.5 font-normal text-slate-500">{field.group_label}</span>}{field.label}
            </span>
            <span className="whitespace-nowrap text-sm text-slate-500 sm:w-20">{INPUT_TYPE_LABEL[field.input_type]}</span>
            {field.required && <span className={badge}>必須</span>}
            {field.is_billable && <span className={badge}>計算に使う</span>}
          </li>)}
        </ul>}
      </section>)}
    </div>}
  </EditorModal>;
}
