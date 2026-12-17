const dateFormat = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" });
const shortFormat = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", weekday: "short" });
const timeFormat = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit" });
const partsOf = (format: Intl.DateTimeFormat, value: string) => Object.fromEntries(format.formatToParts(new Date(value)).map(({ type, value: text }) => [type, text]));

export const dateLabel = (value: string | null) => {
  if (!value) return "未使用";
  const part = partsOf(dateFormat, value);
  return `${part.year}/${part.month}/${part.day}（${part.weekday}）`;
};
export const shortDate = (value: string) => { const part = partsOf(shortFormat, value); return `${part.month}月${part.day}日（${part.weekday}）`; };
export const timeLabel = (value: string) => timeFormat.format(new Date(value));
