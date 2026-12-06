import { useState } from "react";
import { parseISO } from "date-fns";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCalendarDays } from "@fortawesome/free-solid-svg-icons";
import { DateRangeDualPicker } from "@/lib/components/DateRangeDualPicker";
import type { DateRangeValue } from "@/lib/components/DateRangePicker";
import { Button } from "@/lib/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/lib/ui/popover";
import { dateKey } from "./calendar";

export function CustomDates({ start, end, title, onApply }: {
  start: string; end: string; title: string; onApply(start: string, end: string): void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRangeValue>({});
  const from = draft.startDate && dateKey(draft.startDate);
  const until = draft.endDate && dateKey(draft.endDate);

  return (
    <Popover open={open} onOpenChange={next => {
      if (next) setDraft({ startDate: parseISO(start), endDate: parseISO(end) });
      setOpen(next);
    }}>
      <PopoverTrigger asChild>
        <Button variant="outline" className="tl-calendar-date justify-start" aria-label={`期間を編集　${title}`}>
          <FontAwesomeIcon icon={faCalendarDays} aria-hidden />
          <span>{title}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={8} aria-label="期間を編集" className="tl-range-editor w-auto max-w-[calc(100vw-1rem)] p-3">
        <DateRangeDualPicker value={draft} onChange={setDraft} />
        <div className="mt-3 flex justify-end">
          <Button size="sm" disabled={!from || !until || from > until || (from === start && until === end)}
            onClick={() => {
              if (from && until) {
                onApply(from, until);
                setOpen(false);
              }
            }}>適用</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
