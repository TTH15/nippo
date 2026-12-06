"use client";

import { useState } from "react";
import { parseISO } from "date-fns";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCalendarDays, faChevronLeft, faChevronRight } from "@fortawesome/free-solid-svg-icons";
import { DatePicker } from "@/lib/components/DatePicker";
import { DateRangeDualPicker } from "@/lib/components/DateRangeDualPicker";
import { Button } from "@/lib/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/lib/ui/popover";
import { dateKey, periods, periodTitle, type Period } from "@/lib/shiftCalendar";

export function ShiftDateControl({ mode, days, onMode, onDate, onRange, onStep }: {
  mode: Period; days: string[]; onMode(mode: Period): void; onDate(day: string): void;
  onRange(start: string, end: string): void; onStep(direction: 1 | -1): void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ startDate?: Date; endDate?: Date }>({});
  const title = periodTitle(days);
  const rangeStart = days[0], rangeEnd = days[days.length - 1];
  const dateClass = "h-11 max-w-full min-w-0 justify-start rounded-lg px-3 text-xs font-semibold";
  return <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3" role="group" aria-label="表示する期間">
    <div className="inline-flex max-w-full flex-wrap rounded-lg bg-slate-100 p-1" role="group" aria-label="期間の長さ">
      {(Object.keys(periods) as (keyof typeof periods)[]).map(key => <button key={key} type="button" aria-pressed={key === mode}
        onClick={() => onMode(key)} className={"min-h-11 rounded-md px-3 text-xs font-semibold " +
          (key === mode ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:bg-white/60")}>{periods[key]}</button>)}
    </div>
    <div className="flex min-w-0 max-w-full items-center gap-2">
      <button type="button" aria-label="前の期間" onClick={() => onStep(-1)} className="h-11 w-9 shrink-0 rounded-lg border border-slate-300 bg-white text-slate-600">
        <FontAwesomeIcon icon={faChevronLeft} />
      </button>
      {mode === "custom" ? <Popover open={open} onOpenChange={next => {
        if (next) setDraft({ startDate: parseISO(rangeStart), endDate: parseISO(rangeEnd) });
        setOpen(next);
      }}>
        <PopoverTrigger asChild><Button variant="outline" aria-label={"期間を編集　" + title} className={dateClass}>
          <FontAwesomeIcon icon={faCalendarDays} className="mr-2 shrink-0" /><span className="truncate">{title}</span>
        </Button></PopoverTrigger>
        <PopoverContent align="start" collisionPadding={8} className="w-auto max-w-[calc(100vw-1rem)] p-3" aria-label="期間を編集">
          <DateRangeDualPicker value={draft} onChange={setDraft} />
          <div className="mt-3 flex justify-end"><Button disabled={!draft.startDate || !draft.endDate || draft.startDate > draft.endDate}
            onClick={() => {
              if (!draft.startDate || !draft.endDate) return;
              onRange(dateKey(draft.startDate), dateKey(draft.endDate));
              setOpen(false);
            }}>適用</Button></div>
        </PopoverContent>
      </Popover> : <DatePicker ariaLabel="基準日を選択" value={parseISO(rangeStart)} displayFormat={"'" + title + "'"}
        onChange={date => { if (date) onDate(dateKey(date)); }} className={dateClass} />}
      <button type="button" aria-label="次の期間" onClick={() => onStep(1)} className="h-11 w-9 shrink-0 rounded-lg border border-slate-300 bg-white text-slate-600">
        <FontAwesomeIcon icon={faChevronRight} />
      </button>
    </div>
  </div>;
}
