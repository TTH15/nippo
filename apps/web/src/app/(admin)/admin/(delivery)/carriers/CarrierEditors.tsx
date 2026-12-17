"use client";

import { useId, useState, type ReactNode } from "react";
import { CheckboxField } from "@/lib/components/CheckboxField";
import { ConfirmDialog } from "@/lib/components/ConfirmDialog";
import { CustomSelect } from "@/lib/components/CustomSelect";
import { EditorModal } from "@/lib/components/EditorModal";
import { Button } from "@/lib/ui/button";

export type InputType = "INT" | "TEXT" | "TIME" | "BOOL";
export type FieldDraft = { label: string; inputType: InputType; groupLabel: string; isBillable: boolean; required: boolean };

export const INPUT_TYPE_LABEL: Record<InputType, string> = { INT: "数値", TEXT: "文字", TIME: "時刻", BOOL: "はい・いいえ" };

/** よく使う項目。選ぶと名前・入力・計算の扱いがまとめて入る。 */
const FIELD_PRESETS: { label: string; inputType: InputType; isBillable: boolean }[] = [
  { label: "完了個数", inputType: "INT", isBillable: true },
  { label: "持戻個数", inputType: "INT", isBillable: false },
  { label: "持出個数", inputType: "INT", isBillable: false },
  { label: "メモ", inputType: "TEXT", isBillable: false },
];

type Remove = { message: string; run: () => Promise<unknown> };

/** 名前などを決める小さな編集画面。保存・削除に失敗したら、入力を残したままその場に理由を出す。 */
function Editor({ title, canSave, onSave, remove, onClose, children }: {
  title: string; canSave: boolean; onSave: () => Promise<unknown>; remove?: Remove; onClose: () => void; children: ReactNode;
}) {
  const formId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);

  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
      onClose();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "保存できませんでした。もう一度お試しください");
      setBusy(false);
    }
  };

  return <>
    <EditorModal title={title} variant="setup" onClose={() => { if (!busy) onClose(); }}
      footer={<div className="flex items-center justify-between gap-2">
        {remove ? <Button type="button" variant="ghost" size="touch" className="text-red-600 hover:text-red-700" disabled={busy} onClick={() => setConfirming(true)}>削除</Button> : <span />}
        <Button type="submit" form={formId} size="touch" disabled={busy || !canSave}>{busy ? "保存中..." : "保存"}</Button>
      </div>}>
      <form id={formId} className="space-y-4" onSubmit={event => { event.preventDefault(); if (canSave) void run(onSave); }}>
        {children}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </form>
    </EditorModal>
    {remove && <ConfirmDialog open={confirming} message={remove.message} confirmLabel="削除" onClose={() => setConfirming(false)}
      onConfirm={() => { setConfirming(false); void run(remove.run); }} />}
  </>;
}

function TextField({ label, value, placeholder, onChange }: { label: string; value: string; placeholder?: string; onChange: (value: string) => void }) {
  return <label className="block">
    <span className="mb-1.5 block text-xs font-medium text-slate-500">{label}</span>
    <input type="text" value={value} placeholder={placeholder} onChange={event => onChange(event.target.value)}
      className="h-11 w-full rounded-lg border border-slate-200 px-3 text-base focus:border-slate-400 focus:outline-none sm:text-sm" />
  </label>;
}

/** キャリアと荷物の種類は、どちらも名前だけを決める。 */
export function NameEditor({ title, label, placeholder, initial, onSave, remove, onClose }: {
  title: string; label: string; placeholder: string; initial: string; onSave: (name: string) => Promise<unknown>; remove?: Remove; onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  return <Editor title={title} canSave={!!name.trim()} onSave={() => onSave(name.trim())} remove={remove} onClose={onClose}>
    <TextField label={label} value={name} placeholder={placeholder} onChange={setName} />
  </Editor>;
}

export function FieldEditor({ title, initial, onSave, remove, onClose }: {
  title: string; initial: FieldDraft | null; onSave: (draft: FieldDraft) => Promise<unknown>; remove?: Remove; onClose: () => void;
}) {
  const [draft, setDraft] = useState<FieldDraft>(initial ?? { label: "", inputType: "INT", groupLabel: "", isBillable: false, required: false });
  const set = (patch: Partial<FieldDraft>) => setDraft(current => ({ ...current, ...patch }));
  return <Editor title={title} canSave={!!draft.label.trim()} onSave={() => onSave({ ...draft, label: draft.label.trim(), groupLabel: draft.groupLabel.trim() })} remove={remove} onClose={onClose}>
    {!initial && <div role="group" aria-label="よく使う項目" className="flex flex-wrap gap-1.5">
      {FIELD_PRESETS.map(preset => {
        const on = draft.label === preset.label;
        return <button key={preset.label} type="button" aria-pressed={on} onClick={() => set(preset)}
          className={`min-h-11 whitespace-nowrap rounded-lg border px-3 text-sm font-medium transition-colors ${on ? "border-slate-800 bg-slate-800 text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>{preset.label}</button>;
      })}
    </div>}
    <TextField label="項目名" value={draft.label} placeholder="例: 完了個数" onChange={label => set({ label })} />
    <div className="grid grid-cols-2 gap-3">
      <div>
        <span className="mb-1.5 block text-xs font-medium text-slate-500">入力方法</span>
        <CustomSelect ariaLabel="入力方法" size="md" triggerClassName="!h-11 !min-h-0 !rounded-lg !border !border-slate-200 !py-0" clearable={false} value={draft.inputType} onChange={value => set({ inputType: value as InputType })}
          options={(Object.keys(INPUT_TYPE_LABEL) as InputType[]).map(value => ({ value, label: INPUT_TYPE_LABEL[value] }))} />
      </div>
      <TextField label="見出し（任意）" value={draft.groupLabel} placeholder="例: 午前" onChange={groupLabel => set({ groupLabel })} />
    </div>
    <div className="space-y-2">
      <CheckboxField variant="row" label="必須" checked={draft.required} onCheckedChange={required => set({ required })} />
      <CheckboxField variant="row" label="売上・支払の計算に使う" checked={draft.isBillable} onCheckedChange={isBillable => set({ isBillable })} />
    </div>
  </Editor>;
}
