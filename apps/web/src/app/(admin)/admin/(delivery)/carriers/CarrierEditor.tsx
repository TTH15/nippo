"use client";

import { useId, useState } from "react";
import { ConfirmDialog } from "@/lib/components/ConfirmDialog";
import { EditorModal } from "@/lib/components/EditorModal";
import { Button } from "@/lib/ui/button";

/** キャリアの名前を決める。保存・削除に失敗したら、入力を残したままその場に理由を出す。 */
export function CarrierEditor({ carrier, onSave, onRemove, onClose }: {
  carrier?: { id: string; name: string }; onSave: (name: string) => Promise<unknown>; onRemove: (id: string) => Promise<unknown>; onClose: () => void;
}) {
  const formId = useId();
  const [name, setName] = useState(carrier?.name ?? "");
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
    <EditorModal title={carrier ? "キャリアを編集" : "キャリアを追加"} variant="setup" onClose={() => { if (!busy) onClose(); }}
      footer={<div className="flex items-center justify-between gap-2">
        {carrier ? <Button type="button" variant="ghost" size="touch" className="text-red-600 hover:text-red-700" disabled={busy} onClick={() => setConfirming(true)}>削除</Button> : <span />}
        <Button type="submit" form={formId} size="touch" disabled={busy || !name.trim()}>{busy ? "保存中..." : "保存"}</Button>
      </div>}>
      <form id={formId} className="space-y-4" onSubmit={event => { event.preventDefault(); if (name.trim()) void run(() => onSave(name.trim())); }}>
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-slate-500">キャリア名</span>
          <input type="text" value={name} placeholder="例: ヤマト" onChange={event => setName(event.target.value)}
            className="h-11 w-full rounded-lg border border-slate-200 px-3 text-base focus:border-slate-400 focus:outline-none sm:text-sm" />
        </label>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </form>
    </EditorModal>
    {carrier && <ConfirmDialog open={confirming} message={`キャリア「${carrier.name}」を削除しますか？`} confirmLabel="削除" onClose={() => setConfirming(false)}
      onConfirm={() => void run(() => onRemove(carrier.id))} />}
  </>;
}
