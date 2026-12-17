"use client";

import { useState, type ReactNode } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBan, faChevronDown, faClockRotateLeft, faLock, faPen, faPlus, faQuoteLeft, type IconDefinition } from "@fortawesome/free-solid-svg-icons";
import { EntityLabel, entityText, type Entity } from "@/lib/components/EntityLabel";
import { SmoothCollapse } from "@/lib/components/SmoothCollapse";
import { Button } from "@/lib/ui/button";
import type { McpRuleRow } from "@/lib/mcp/types";
import { dateLabel, shortDate, timeLabel } from "./format";

export const ruleText = (row: McpRuleRow) => row.body.map(entityText).join("");

const Entities = ({ items }: { items: Entity[] }) => <>{items.map((entity, index) => <EntityLabel key={index} entity={entity} />)}</>;
const Sentence = ({ items }: { items: Entity[] }) => <span className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1.5 text-sm text-slate-900">
  {items.map((entity, index) => entity.type === "text" ? <span key={index} className="min-w-0 break-words">{entity.text}</span> : <EntityLabel key={index} entity={entity} />)}
</span>;

/** 開いた中の1項目。見出しの幅を「必ず」の印と揃える。 */
const Detail = ({ icon, label, children }: { icon: IconDefinition; label: string; children: ReactNode }) => <section className="flex gap-3">
  <h3 className="flex h-5 w-14 shrink-0 items-center gap-1.5 text-xs font-semibold text-slate-600"><FontAwesomeIcon icon={icon} aria-hidden="true" className="w-3 text-slate-400" />{label}</h3>
  <div className="min-w-0 flex-1">{children}</div>
</section>;

function Relation({ kind }: { kind: "driver_not_on_course" | "vehicle_only_for" }) {
  const banned = kind === "driver_not_on_course";
  return <span className={`inline-flex shrink-0 items-center gap-1 text-xs font-semibold ${banned ? "text-red-700" : "text-slate-600"}`}>
    <FontAwesomeIcon icon={banned ? faBan : faLock} aria-hidden="true" />{banned ? "入れない" : "専用"}
  </span>;
}

export function RuleList({ rules, canManage, locked, onDelete }: { rules: McpRuleRow[]; canManage: boolean; locked: boolean; onDelete: (row: McpRuleRow) => void }) {
  const [opened, setOpened] = useState<string | null>(null);
  return <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
    {rules.map(row => {
      const open = opened === row.id;
      return <li key={row.id}>
        <button type="button" aria-expanded={open} aria-label={`${row.must ? "必ず" : "できれば"} ${ruleText(row)}`} onClick={() => setOpened(open ? null : row.id)}
          className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-slate-500">
          <span className={`w-14 shrink-0 rounded py-0.5 text-center text-xs font-semibold ${row.must ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-700"}`}>{row.must ? "必ず" : "できれば"}</span>
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {row.check ? <><Entities items={row.check.subjects} /><Relation kind={row.check.kind} /><Entities items={row.check.targets} /></> : <Sentence items={row.body} />}
            {row.validUntil && <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-900">{shortDate(row.validUntil)}まで</span>}
          </span>
          <FontAwesomeIcon icon={faChevronDown} aria-hidden="true" className={`shrink-0 text-xs text-slate-400 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
        </button>
        <SmoothCollapse open={open}>
          <div className="space-y-3 border-t border-slate-100 bg-slate-50 px-4 py-3">
            {row.check && <Detail icon={faQuoteLeft} label="内容"><Sentence items={row.body} /></Detail>}
            <Detail icon={faClockRotateLeft} label="履歴">
              <ol className="space-y-1.5 text-xs text-slate-500">
                {row.history.map(item => <li key={item.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="inline-flex w-11 shrink-0 items-center gap-1.5 text-slate-700"><FontAwesomeIcon icon={item.kind === "created" ? faPlus : faPen} aria-hidden="true" className="w-3 text-[10px] text-slate-400" />{item.kind === "created" ? "作成" : "変更"}</span>
                  <time dateTime={item.at} className="shrink-0">{dateLabel(item.at)} {timeLabel(item.at)}</time>
                  <span className="min-w-0 break-words">{[item.memberName, item.clientName].filter(Boolean).join("・")}</span>
                </li>)}
              </ol>
            </Detail>
            {canManage && <div className="flex justify-end"><Button variant="outline" disabled={locked} aria-label={`「${ruleText(row)}」を削除`} onClick={() => onDelete(row)}>削除</Button></div>}
          </div>
        </SmoothCollapse>
      </li>;
    })}
  </ul>;
}
