"use client";

import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronRight } from "@fortawesome/free-solid-svg-icons";
import { CourseChip } from "@/lib/components/CourseChip";
import { Skeleton } from "@/lib/components/Skeleton";
import type { CourseGroup } from "@/lib/courseGroups";
import { useApi } from "@/lib/useApi";
import { addIcon, iconButtonClass, SettingCard } from "./SettingCard";
import { CourseGroupModal } from "./CourseGroupModal";

type Course = { id: string; name: string; color: string; carrier_id: string | null; group_id?: string | null; archived_at?: string | null };

/** キャリアの中でコースを分ける「区分」。どのコースを入れるかもここで決める。 */
export function CourseGroupsCard({ carrier, editable }: { carrier: { id: string; name: string }; editable: boolean }) {
  const { data, error, isInitialLoading, refresh } = useApi<{ courses: Course[]; groups: CourseGroup[] | null }>("/api/admin/courses");
  const [editing, setEditing] = useState<{ group: CourseGroup | null } | null>(null);
  const groups = (data?.groups ?? []).filter(group => group.carrier_id === carrier.id);
  const courses = (data?.courses ?? []).filter(course => course.carrier_id === carrier.id && !course.archived_at);

  // 区分に対応していない環境では groups が null で届く
  if (data && !data.groups) return null;

  return <SettingCard title="区分" action={editable && data && <button type="button" aria-label="区分を追加" onClick={() => setEditing({ group: null })} className={iconButtonClass}>{addIcon}</button>}>
    {isInitialLoading ? <div className="px-4 py-3"><Skeleton className="h-9 w-full" /></div>
      : error && !data ? <div role="alert" className="flex items-center justify-between gap-3 px-4 py-1 text-sm text-red-600">読み込めませんでした<button type="button" className="min-h-11 underline" onClick={() => void refresh()}>再読み込み</button></div>
      : groups.length === 0 ? <p className="px-4 py-3 text-sm text-slate-500">まだありません</p>
      : <ul className="divide-y divide-slate-100">
        {groups.map(group => {
          const own = courses.filter(course => course.group_id === group.id);
          const body = <>
            <span className="text-sm font-medium break-words text-slate-900 sm:w-32 sm:shrink-0">{group.name}</span>
            <span className="flex min-w-0 flex-1 flex-wrap gap-1.5">
              {own.length ? own.map(course => <CourseChip key={course.id} name={course.name} color={course.color} />) : <span className="text-sm text-slate-400">コースなし</span>}
            </span>
          </>;
          const layout = "flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4";
          return <li key={group.id}>
            {editable ? <button type="button" aria-label={`区分「${group.name}」を編集`} onClick={() => setEditing({ group })} className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50">
              <span className={layout}>{body}</span>
              <FontAwesomeIcon icon={faChevronRight} aria-hidden="true" className="size-2.5 shrink-0 text-slate-300" />
            </button> : <div className={`min-h-14 px-4 py-3 ${layout}`}>{body}</div>}
          </li>;
        })}
      </ul>}
    {editing && <CourseGroupModal carrier={carrier} group={editing.group} groups={groups} courses={courses}
      onClose={() => setEditing(null)} onSaved={refresh} />}
  </SettingCard>;
}
