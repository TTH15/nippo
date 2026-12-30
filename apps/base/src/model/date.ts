// 現場の日付は日本時間で扱う。端末の地域設定に左右されないよう、固定の時差で計算する。
const JST = 9 * 3600_000;
const DAY = 86_400_000;
const week = "日月火水木金土";

export const dayOf = (at: number | string) => new Date(new Date(at).getTime() + JST).toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
export const formatDay = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日（${week[d.getUTCDay()]}）`;
};
export const formatTime = (at: string) => {
  const d = new Date(new Date(at).getTime() + JST);
  return `${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};
/** 配車の「08:30」を画面用の「8:30」にする。 */
export const formatClock = (time: string) => time.replace(/^0/, "");
export const formatStamp = (at: string, today: string) => dayOf(at) === today ? formatTime(at) : `${formatDay(dayOf(at))} ${formatTime(at)}`;
