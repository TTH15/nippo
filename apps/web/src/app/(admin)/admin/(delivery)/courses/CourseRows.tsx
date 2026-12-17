"use client";

import { useState, type ReactNode } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBuilding, faChevronRight, faUserPlus } from "@fortawesome/free-solid-svg-icons";
import { CourseChip } from "@/lib/components/CourseChip";
import { CustomSelect } from "@/lib/components/CustomSelect";
import { PersonChip } from "@/lib/components/EntityLabel";
import { SortableList } from "@/lib/components/SortableList";

export type CourseRow = {
  id: string;
  name: string;
  color: string;
  cycles: string[];
  groupId: string;
  /** 未設定は ""。null は取引先を見られない人で、欄ごと出さない。 */
  counterparty: string | null;
  drivers: { id: string; name: string; photoUrl?: string | null }[];
};

const MAX_DRIVERS = 3;

export function CourseRows({ rows, label, groups, alignGroups, editable, onOpen, onAssign, onGroup, onReorder, onHover }: {
  rows: CourseRow[];
  label: string;
  /** このキャリアの区分。無ければ区分の欄を出さない。 */
  groups: { id: string; name: string }[];
  /** ほかのキャリアに区分の欄があるとき、担当の位置をそろえる */
  alignGroups: boolean;
  editable: boolean;
  /** 無いとき（閲覧のみ）は行を押せない */
  onOpen?: (id: string) => void;
  onAssign?: (id: string) => void;
  onGroup?: (id: string, groupId: string) => void;
  onReorder: (ids: string[]) => void;
  onHover: (id: string | null) => void;
}) {
  // ドラッグ中の順番だけを持ち、離したときに1回だけ保存する。
  const [draft, setDraft] = useState<string[] | null>(null);
  const rank = new Map(draft?.map((id, index) => [id, index]));
  const items = draft ? [...rows].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity)) : rows;

  const withCounterparty = rows.some(row => row.counterparty !== null);
  const columns = [
    groups.length ? "grid-cols-[minmax(0,1fr)_7.5rem]" : "grid-cols-1",
    groups.length || alignGroups ? "md:grid-cols-[minmax(0,1fr)_8.5rem_minmax(0,2fr)]" : "md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]",
    withCounterparty && (groups.length || alignGroups ? "xl:grid-cols-[minmax(0,1fr)_8.5rem_minmax(0,1.6fr)_minmax(0,1.1fr)]" : "xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1.1fr)]"),
  ].filter(Boolean).join(" ");

  // 取引先がコース名の下に入る幅では、区分と担当を2段ぶんの中央に置く
  const span = withCounterparty ? "md:row-span-2 xl:row-span-1" : "";

  const body = (row: CourseRow, handle: ReactNode) => (
    <div onClick={() => onOpen?.(row.id)} onMouseEnter={() => onHover(row.id)} onMouseLeave={() => onHover(null)} onTouchStart={() => onHover(row.id)}
      className={`flex min-h-16 items-center transition-colors ${onOpen ? "cursor-pointer hover:bg-slate-50" : ""} ${handle ? "" : "pl-4"}`}>
      {handle && <span className="shrink-0 self-start pt-2.5 md:self-auto md:pt-0" onClick={event => event.stopPropagation()}>{handle}</span>}
      <div className={`grid min-w-0 flex-1 items-center gap-x-4 gap-y-1 py-3 md:py-2.5 ${columns}`}>
        <div className="flex min-w-0 items-center gap-1.5">
          {onOpen
            ? <button type="button" aria-label={`${row.name}を編集`} title={row.name} onClick={event => { event.stopPropagation(); onOpen(row.id); }}
                className="inline-flex min-h-9 min-w-0 items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-slate-500"><CourseChip name={row.name} color={row.color} size="md" truncate /></button>
            : <span title={row.name} className="inline-flex min-w-0"><CourseChip name={row.name} color={row.color} size="md" truncate /></span>}
          {row.cycles.map((cycle, index) => <span key={index} className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">{cycle}</span>)}
        </div>
        {groups.length > 0 && (onGroup
          ? <div className={span} onClick={event => event.stopPropagation()}>
              <CustomSelect ariaLabel={`${row.name}の区分`} size="sm" clearable={false} value={row.groupId}
                triggerClassName={`!rounded-lg !border !border-slate-300 !bg-white hover:!border-slate-400 [&_svg]:!size-2.5 ${row.groupId ? "" : "[&_*]:!text-slate-400"}`}
                options={[...groups.map(group => ({ value: group.id, label: group.name })), { value: "", label: "区分なし" }]}
                onChange={value => value !== row.groupId && onGroup(row.id, value)} />
            </div>
          : <span className={`truncate text-sm text-slate-700 ${span}`}>{groups.find(group => group.id === row.groupId)?.name}</span>)}
        <div className={`min-w-0 ${span} ${groups.length ? "col-span-2 md:col-span-1" : alignGroups ? "md:col-start-3" : ""}`}><Drivers row={row} onAssign={onAssign} /></div>
        {row.counterparty !== null && <p title={row.counterparty || undefined} className={`col-span-full flex min-w-0 items-center gap-1.5 text-sm md:col-span-1 md:col-start-1 md:row-start-2 xl:col-start-auto xl:row-start-auto ${row.counterparty ? "text-slate-600" : "text-slate-400"}`}>
          <FontAwesomeIcon icon={faBuilding} aria-hidden="true" className="size-3 shrink-0 text-slate-400" />
          <span className="sr-only">取引先</span><span className="truncate">{row.counterparty || "未設定"}</span>
        </p>}
      </div>
      <span className="flex w-11 shrink-0 justify-center">{onOpen && <FontAwesomeIcon icon={faChevronRight} aria-hidden="true" className="size-2.5 text-slate-300" />}</span>
    </div>
  );

  if (!editable) return <ul aria-label={label} className="divide-y divide-slate-100">{rows.map(row => <li key={row.id}>{body(row, null)}</li>)}</ul>;
  return <SortableList items={items} label={`${label}の順番`} getLabel={row => row.name} className="space-y-0 divide-y divide-slate-100" itemClassName={() => "rounded-none border-0"}
    onReorder={next => setDraft(next.map(row => row.id))}
    onFinish={(next, changed) => { setDraft(null); if (changed) onReorder(next.map(row => row.id)); }}>
    {body}
  </SortableList>;
}

function Drivers({ row, onAssign }: { row: CourseRow; onAssign?: (id: string) => void }) {
  const rest = row.drivers.length - MAX_DRIVERS;
  const chips = <>
    {row.drivers.slice(0, MAX_DRIVERS).map(driver => <PersonChip key={driver.id} name={driver.name} photoUrl={driver.photoUrl} />)}
    {rest > 0 && <span className="shrink-0 text-xs font-medium text-slate-500" title={row.drivers.slice(MAX_DRIVERS).map(driver => driver.name).join("、")}>ほか{rest}人</span>}
  </>;
  if (!onAssign) return <div className="flex min-w-0 flex-wrap items-center gap-1.5">{chips}</div>;
  return <div className="min-w-0">
    <button type="button" aria-label={`${row.name}の担当を選ぶ${row.drivers.length ? `（${row.drivers.map(driver => driver.name).join("、")}）` : ""}`}
      onClick={event => { event.stopPropagation(); onAssign(row.id); }}
      className="-ml-1.5 flex min-h-11 max-w-full flex-wrap items-center gap-1.5 rounded-lg px-1.5 py-1 text-left outline-none transition-colors hover:bg-slate-200/60 focus-visible:ring-2 focus-visible:ring-slate-500">
      {row.drivers.length ? chips : <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500"><FontAwesomeIcon icon={faUserPlus} aria-hidden="true" className="size-3.5" />担当を選ぶ</span>}
    </button>
  </div>;
}
