"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/api";
import { ConfirmDialog } from "@/lib/components/ConfirmDialog";
import { EditorModal } from "@/lib/components/EditorModal";
import { MAX_GROUP_NAME, type CourseGroup } from "@/lib/courseGroups";
import { Button } from "@/lib/ui/button";

/** 区分の名前と、そこに入れるコースを決める。courses は同じキャリアの稼働中のコースだけ。 */
export function CourseGroupModal({ carrier, group, groups, courses, onClose, onSaved }: {
  carrier: { id: string; name: string };
  group: CourseGroup | null;
  groups: CourseGroup[];
  courses: { id: string; name: string; color: string; group_id?: string | null }[];
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const [before] = useState(() => group ? courses.filter(course => course.group_id === group.id).map(course => course.id) : []);
  const [name, setName] = useState(group?.name ?? "");
  const [selected, setSelected] = useState(before);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);

  // 開いたときの並びのまま動かさない。入れやすい順に、この区分 → 区分なし → ほかの区分。
  const [choices] = useState(() => {
    const groupName = (id?: string | null) => groups.find(item => item.id === id)?.name;
    const rank = (id?: string | null) => group && id === group.id ? 0 : groupName(id) ? 2 : 1;
    return [...courses].sort((a, b) => rank(a.group_id) - rank(b.group_id)).map(course => ({ ...course, other: rank(course.group_id) === 2 ? groupName(course.group_id) : undefined }));
  });

  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
      await onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "保存できませんでした。もう一度お試しください");
      setBusy(false);
    }
  };
  const save = () => run(() => apiFetch("/api/admin/course-groups", {
    method: "POST",
    body: JSON.stringify({
      ...(group ? { id: group.id } : { carrierId: carrier.id }), name: name.trim(),
      addCourseIds: selected.filter(id => !before.includes(id)), removeCourseIds: before.filter(id => !selected.includes(id)),
    }),
  }));

  return <>
    <EditorModal title={group ? "区分を編集" : `${carrier.name}の区分を追加`} onClose={() => { if (!busy) onClose(); }}
      footer={<div className="flex items-center justify-between gap-2">
        {group ? <Button type="button" variant="ghost" size="touch" className="text-red-600 hover:text-red-700" disabled={busy} onClick={() => setConfirming(true)}>削除</Button> : <span />}
        <Button type="submit" form="course-group-form" size="touch" disabled={busy || !name.trim()}>{busy ? "保存中..." : "保存"}</Button>
      </div>}>
      <form id="course-group-form" className="space-y-4" onSubmit={event => { event.preventDefault(); if (name.trim()) void save(); }}>
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-slate-500">区分の名前</span>
          <input type="text" value={name} maxLength={MAX_GROUP_NAME} placeholder="例: EC" disabled={busy} onChange={event => setName(event.target.value)}
            className="h-11 w-full rounded-lg border border-slate-200 px-3 text-base focus:border-slate-400 focus:outline-none sm:text-sm" />
        </label>
        <div role="group" aria-label="入れるコース">
          <p className="mb-1.5 text-xs font-medium text-slate-500">入れるコース<span className="ml-1.5 tabular-nums">{selected.length}</span></p>
          <div className="flex flex-wrap gap-1.5">
            {choices.map(course => {
              const on = selected.includes(course.id);
              return <button key={course.id} type="button" aria-pressed={on} disabled={busy}
                onClick={() => setSelected(current => on ? current.filter(id => id !== course.id) : [...current, course.id])}
                className={`inline-flex min-h-11 max-w-full items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors disabled:opacity-50 ${on ? "border-slate-800 bg-slate-800 text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: course.color }} />
                <span className="truncate">{course.name}</span>
                {course.other && <span className={`max-w-24 shrink-0 truncate text-xs font-normal ${on ? "text-slate-300" : "text-slate-500"}`}>{course.other}</span>}
              </button>;
            })}
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </form>
    </EditorModal>
    <ConfirmDialog open={confirming} message={`区分「${group?.name ?? ""}」を削除しますか？\nコースは残ります。`} confirmLabel="削除"
      onConfirm={() => { setConfirming(false); if (group) void run(() => apiFetch(`/api/admin/course-groups?id=${group.id}`, { method: "DELETE" })); }}
      onClose={() => setConfirming(false)} />
  </>;
}
