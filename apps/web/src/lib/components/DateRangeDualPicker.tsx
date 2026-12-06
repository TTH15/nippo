import { useState } from "react";
import { Calendar } from "@/lib/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/lib/ui/popover";
import { Button } from "@/lib/ui/button";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCalendarDays } from "@fortawesome/free-solid-svg-icons";
import { format, isBefore, isAfter } from "date-fns";
import { ja } from "date-fns/locale";
import type { Matcher } from "react-day-picker";

interface DateRangeDualPickerProps {
  value?: { startDate?: Date; endDate?: Date };
  onChange?: (range: { startDate?: Date; endDate?: Date }) => void;
}

export function DateRangeDualPicker({
  value,
  onChange,
}: DateRangeDualPickerProps) {
  const [startOpen, setStartOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);

  const handleStartDateChange = (date: Date | undefined) => {
    onChange?.({
      startDate: date,
      endDate: value?.endDate,
    });
    setStartOpen(false);
  };

  const handleEndDateChange = (date: Date | undefined) => {
    onChange?.({
      startDate: value?.startDate,
      endDate: date,
    });
    setEndOpen(false);
  };

  const getRangeModifiers = (): Record<string, Matcher> => {
    const modifiers: Record<string, Matcher> = {
      saturday: (date: Date) => date.getDay() === 6,
      sunday: (date: Date) => date.getDay() === 0,
    };

    if (value?.startDate && value?.endDate) {
      modifiers.range_start = value.startDate;
      modifiers.range_end = value.endDate;
      modifiers.range_middle = (date: Date) => {
        if (!value.startDate || !value.endDate) return false;
        return isAfter(date, value.startDate) && isBefore(date, value.endDate);
      };
    }

    return modifiers;
  };

  const rangeModifiers = getRangeModifiers();

  const startDateDisabled: Matcher | Matcher[] | undefined = value?.endDate
    ? (date: Date) => isAfter(date, value.endDate!)
    : undefined;

  const endDateDisabled: Matcher | Matcher[] | undefined = value?.startDate
    ? (date: Date) => isBefore(date, value.startDate!)
    : undefined;

  return (
    <div className="flex gap-2 sm:gap-4 items-end">
      <div className="flex-1 min-w-0 sm:flex-none">
        <label className="text-xs text-slate-400 mb-1 block">開始日</label>
        <Popover open={startOpen} onOpenChange={setStartOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              aria-label={value?.startDate ? `開始日　${format(value.startDate, "yyyy/MM/dd（E）", { locale: ja })}` : "開始日を選択"}
              className="w-full sm:w-[180px] justify-start text-left font-normal"
            >
              <FontAwesomeIcon icon={faCalendarDays} className="mr-2 h-4 w-4 shrink-0" />
              {value?.startDate
                ? format(value.startDate, "yyyy/MM/dd（E）", { locale: ja })
                : "開始日を選択"}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto max-w-[calc(100vw-1rem)] overflow-x-auto p-0" align="start" collisionPadding={8}>
            <Calendar
              mode="single"
              selected={value?.startDate}
              onSelect={handleStartDateChange}
              disabled={startDateDisabled}
              modifiers={rangeModifiers}
              modifiersClassNames={{
                saturday: "text-blue-600",
                sunday: "text-red-600",
                range_start: "!bg-slate-900 !text-white rounded-l-md",
                range_end: "!bg-slate-700 !text-white rounded-r-md",
                range_middle: "bg-slate-100",
              }}
              defaultMonth={value?.startDate}
              autoFocus
            />
          </PopoverContent>
        </Popover>
      </div>

      <div className="text-slate-400 pb-2 shrink-0">〜</div>

      <div className="flex-1 min-w-0 sm:flex-none">
        <label className="text-xs text-slate-400 mb-1 block">終了日</label>
        <Popover open={endOpen} onOpenChange={setEndOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              aria-label={value?.endDate ? `終了日　${format(value.endDate, "yyyy/MM/dd（E）", { locale: ja })}` : "終了日を選択"}
              className="w-full sm:w-[180px] justify-start text-left font-normal"
            >
              <FontAwesomeIcon icon={faCalendarDays} className="mr-2 h-4 w-4 shrink-0" />
              {value?.endDate
                ? format(value.endDate, "yyyy/MM/dd（E）", { locale: ja })
                : "終了日を選択"}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto max-w-[calc(100vw-1rem)] overflow-x-auto p-0" align="start" collisionPadding={8}>
            <Calendar
              mode="single"
              selected={value?.endDate}
              onSelect={handleEndDateChange}
              disabled={endDateDisabled}
              modifiers={rangeModifiers}
              modifiersClassNames={{
                saturday: "text-blue-600",
                sunday: "text-red-600",
                range_start: "!bg-slate-700 !text-white rounded-l-md",
                range_end: "!bg-slate-900 !text-white rounded-r-md",
                range_middle: "bg-slate-100",
              }}
              defaultMonth={value?.endDate}
              autoFocus
            />
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

