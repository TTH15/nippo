"use client";

import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faMinus, faPlus } from "@fortawesome/free-solid-svg-icons";
import { EditorModal } from "@/lib/components/EditorModal";

/** コースの「いつもの人数」を増減する。保存できるまで閉じない。 */
export function UsualCountModal({ courseName, count, onSave, onClose }: {
  courseName: string;
  count: number;
  onSave: (count: number) => Promise<void>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(count);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const save = async () => {
    if (value === count) return onClose();
    setSaving(true);
    setFailed(false);
    try {
      await onSave(value);
      onClose();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  };

  const step = "flex size-12 items-center justify-center rounded-lg border border-slate-300 text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-30";
  return (
    <EditorModal title={`${courseName}のいつもの人数`} variant="setup" trapFocus dismissible={!saving} onClose={onClose}
      footer={<div className="flex justify-end">
        <button type="button" onClick={() => void save()} disabled={saving} aria-busy={saving || undefined}
          className="min-h-11 whitespace-nowrap rounded bg-slate-800 px-5 text-sm font-medium text-white transition-colors hover:bg-slate-700 disabled:opacity-50">
          {saving ? "保存中…" : "保存"}
        </button>
      </div>}>
      <div className="flex items-center justify-center gap-5 py-4">
        <button type="button" aria-label="1人減らす" disabled={saving || value <= 1} onClick={() => setValue((current) => Math.max(1, current - 1))} className={step}>
          <FontAwesomeIcon icon={faMinus} className="size-4" />
        </button>
        <output aria-live="polite" className="min-w-20 whitespace-nowrap text-center text-3xl font-bold tabular-nums text-slate-900">
          {value}<span className="ml-1 text-base font-medium text-slate-500">人</span>
        </output>
        <button type="button" aria-label="1人増やす" disabled={saving} onClick={() => setValue((current) => current + 1)} className={step}>
          <FontAwesomeIcon icon={faPlus} className="size-4" />
        </button>
      </div>
      {failed && <p role="alert" className="text-center text-sm font-medium text-red-600">保存できませんでした。もう一度保存してください。</p>}
    </EditorModal>
  );
}
