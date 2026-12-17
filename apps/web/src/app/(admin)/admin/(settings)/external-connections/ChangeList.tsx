import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowRight } from "@fortawesome/free-solid-svg-icons";
import { EntityLabel } from "@/lib/components/EntityLabel";
import type { McpChangeRow } from "@/lib/mcp/types";
import { shortDate, timeLabel } from "./format";

/** 一度に頼んだ変更は、同じ時刻・同じ人でひとまとまりにする。 */
function groupChanges(rows: McpChangeRow[]) {
  const groups: { key: string; rows: McpChangeRow[] }[] = [];
  for (const row of rows) {
    const key = [row.at, row.memberName, row.clientName].join("|");
    if (groups.at(-1)?.key === key) groups.at(-1)!.rows.push(row); else groups.push({ key, rows: [row] });
  }
  return groups;
}

export function ChangeList({ changes }: { changes: McpChangeRow[] }) {
  return <div className="space-y-3">
    {groupChanges(changes).map(({ key, rows }) => <section key={key} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600">
        <span className="font-semibold text-slate-800">{shortDate(rows[0].at)} {timeLabel(rows[0].at)}</span><span className="min-w-0 break-words">{rows[0].memberName}・{rows[0].clientName}</span>
      </div>
      <ul className="divide-y divide-slate-100">
        {rows.map(row => <li key={row.id} className="grid items-center gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-slate-600">
            <span className="shrink-0">{shortDate(row.date)}</span><EntityLabel entity={row.course} /><span className="shrink-0">{row.frame}</span>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <EntityLabel entity={row.before} /><FontAwesomeIcon icon={faArrowRight} aria-label="から" className="shrink-0 text-xs text-slate-400" /><EntityLabel entity={row.after} />
          </div>
        </li>)}
      </ul>
    </section>)}
  </div>;
}
