import type { ReactNode } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faPlus } from "@fortawesome/free-solid-svg-icons";

export const iconButtonClass = "flex size-11 shrink-0 items-center justify-center rounded-md text-slate-500 hover:text-slate-900";
export const addIcon = <FontAwesomeIcon icon={faPlus} aria-hidden="true" className="size-3.5" />;

/** 見出しと行をまとめるカード。左右に並べても見出しの高さがそろう。 */
export function SettingCard({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section aria-label={title} className="min-w-0 overflow-hidden rounded-lg border border-slate-200 bg-white">
    <div className="flex h-12 items-center justify-between gap-2 border-b border-slate-100 pl-4 pr-1">
      <h2 className="truncate text-sm font-semibold text-slate-800">{title}</h2>
      {action}
    </div>
    {children}
  </section>;
}
