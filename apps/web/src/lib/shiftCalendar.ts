import { addDays, addMonths, eachDayOfInterval, endOfMonth, format, parseISO, startOfMonth } from "date-fns";
import { ja } from "date-fns/locale";

export const periods = { week: "週", half: "半月", month: "月", custom: "カスタム" } as const;
export type Period = keyof typeof periods | "day";
export const dateKey = (date: Date) => format(date, "yyyy-MM-dd");
export const shortDate = (day: string) => format(parseISO(day), "M/d（E）", { locale: ja });
export const dateLabel = (day: string) => format(parseISO(day), "M月d日（E）", { locale: ja });

export function visibleDays(anchor: string, period: Period, customEnd = anchor) {
  const date = parseISO(anchor);
  let start = date, end = date;
  if (period === "custom") {
    end = parseISO(customEnd);
  } else if (period === "month" || period === "half") {
    const first = startOfMonth(date);
    const secondHalf = period === "half" && date.getDate() > 15;
    start = secondHalf ? addDays(first, 15) : first;
    end = period === "half" && !secondHalf ? addDays(first, 14) : endOfMonth(date);
  } else {
    const length = period === "day" ? 1 : 7;
    end = addDays(start, length - 1);
  }
  return eachDayOfInterval({ start, end }).map(dateKey);
}

export function adjacentPeriod(days: string[], period: Period, direction: number) {
  const first = parseISO(days[0]);
  if (period === "month") return dateKey(addMonths(first, direction));
  if (period === "half") {
    if (direction > 0) return dateKey(addDays(parseISO(days[days.length - 1]), 1));
    return dateKey(first.getDate() === 16 ? startOfMonth(first) : addDays(addMonths(first, -1), 15));
  }
  return dateKey(addDays(first, direction * days.length));
}

export function periodTitle(days: string[]) {
  const first = parseISO(days[0]), last = parseISO(days[days.length - 1]);
  const start = format(first, "yyyy/M/d（E）", { locale: ja });
  if (days.length === 1) return start;
  const endFormat = first.getFullYear() === last.getFullYear() ? "M/d（E）" : "yyyy/M/d（E）";
  return start + " 〜 " + format(last, endFormat, { locale: ja });
}
