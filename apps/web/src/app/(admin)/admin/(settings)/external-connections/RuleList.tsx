import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faTrashCan } from "@fortawesome/free-solid-svg-icons";
import { EntityLabel } from "@/lib/components/EntityLabel";
import { entityText, type Entity } from "@/lib/entity";
import { Button } from "@/lib/ui/button";
import type { McpRuleRow } from "@/lib/mcp/types";
import { dateLabel, shortDate } from "./format";

export const ruleText = (row: McpRuleRow) => row.body.map(entityText).join("");

const Sentence = ({ items }: { items: Entity[] }) => <span className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1.5 text-sm text-slate-900">
  {items.map((entity, index) => entity.type === "text" ? <span key={index} className="min-w-0 break-words">{entity.text}</span> : <EntityLabel key={index} entity={entity} />)}
</span>;

/** 1ルール1行。どんなルールも同じ見た目の文で出す。詳しい履歴はAIが答える。 */
export function RuleList({ rules, canManage, locked, onDelete }: { rules: McpRuleRow[]; canManage: boolean; locked: boolean; onDelete: (row: McpRuleRow) => void }) {
  return <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
    {rules.map(row => <li key={row.id} className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 md:flex-nowrap">
      <span className={`w-14 shrink-0 rounded py-0.5 text-center text-xs font-semibold ${row.must ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-700"}`}>{row.must ? "必ず" : "できれば"}</span>
      <div className="order-last flex min-w-0 basis-full flex-wrap items-center gap-2 md:order-none md:flex-1 md:basis-0">
        <Sentence items={row.body} />
        {row.validUntil && <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-900">{shortDate(row.validUntil)}まで</span>}
      </div>
      <p className="flex min-w-0 flex-1 flex-wrap gap-x-2 text-xs text-slate-500 md:max-w-72 md:flex-none md:justify-end"><span className="shrink-0">最終更新 {dateLabel(row.updatedAt)}</span><span className="min-w-0 break-words">{row.memberName}</span></p>
      {canManage && <Button variant="ghost" size="icon" className="shrink-0 text-slate-500 hover:text-red-700" disabled={locked} aria-label={`「${ruleText(row)}」を削除`} onClick={() => onDelete(row)}><FontAwesomeIcon icon={faTrashCan} aria-hidden="true" /></Button>}
    </li>)}
  </ul>;
}
