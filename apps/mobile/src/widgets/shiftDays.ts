import type { MeShift, VehiclePlateData } from "@repo/core/types";
import { formatMonthDayWeekdayJP } from "@repo/core/logic/calendar";

// ウィジェットに渡す内容。端末の外（ホーム画面）に出るので、売上・氏名・電話番号は入れない。
export type WidgetPlate = { top: string; kana: string; serial: string; bg: string; fg: string };
export type WidgetShift = { course: string; courseBg: string; courseFg: string; time: string; place: string; plate: WidgetPlate | null };
export type ShiftDay = { label: string; shifts: WidgetShift[]; more: number; asOf: string };
/** shown=false は、取得した期間を過ぎたか、ログインしていないとき。 */
export type ShiftWidgetProps = { shown: boolean; day?: ShiftDay | null };
/** 表示の部品を作れない端末でも、アプリの起動と業務は止めない。 */
export const orNull = <T,>(create: () => T): T | null => { try { return create(); } catch (error) { console.warn("[outside-display]", error); return null; } };
/** iOSの保存領域（UserDefaults）は null を受け付けず、渡すとアプリが止まる。null の項目ごと取り除く。 */
export const withoutNull = <T,>(value: T): T => JSON.parse(JSON.stringify(value, (_key, v) => v === null ? undefined : v)) as T;

export const WIDGET_DAYS = 7;
const DAY = 86_400_000, JST = 9 * 3_600_000;
/** 日本時間の暦日。日報と違い、午前0時で切り替える。 */
export const jstDate = (ms: number) => new Date(ms + JST).toISOString().slice(0, 10);
export const jstMidnight = (date: string) => Date.parse(`${date}T00:00:00+09:00`);
export const addDays = (date: string, days: number) => jstDate(jstMidnight(date) + days * DAY);
export const jstTime = (ms: number) => { const [h, m] = new Date(ms + JST).toISOString().slice(11, 16).split(":"); return `${Number(h)}:${m}`; };

const schemes: Record<string, [string, string]> = { black: ["#000000", "#e8d44d"], yellow: ["#f2c50f", "#151515"], white: ["#f4f5f1", "#17603e"], green: ["#0a5a40", "#ffffff"] };
export function widgetPlate(v: VehiclePlateData | null): WidgetPlate | null {
  if (!v) return null;
  const digits = (v.number_numeric ?? "").replace(/\D/g, "").slice(0, 4);
  const top = [v.number_prefix, v.number_class].filter(Boolean).join(" ");
  if (!top && !v.number_hiragana && !digits) return null;
  const [bg, fg] = schemes[v.plate_color ?? "black"] ?? schemes.black;
  return { top, kana: v.number_hiragana ?? "", serial: digits.length === 4 ? `${digits.slice(0, 2)}-${digits.slice(2)}` : digits.padStart(4, "・"), bg, fg };
}
/** 登録色の上で読める文字色。登録がないコースは灰色にする。 */
function chipColors(color: string | null): [string, string] {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return ["#e9ebed", "#15181c"];
  const [r, g, b] = [1, 3, 5].map(i => { const c = parseInt(color.slice(i, i + 2), 16) / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
  return [color, .2126 * r + .7152 * g + .0722 * b > .18 ? "#15181c" : "#ffffff"];
}
const toShift = (s: MeShift): WidgetShift => {
  const [courseBg, courseFg] = chipColors(s.course_color);
  return { course: s.course_name?.trim() || "コース未設定", courseBg, courseFg, time: /^\d{2}:\d{2}/.test(s.meeting_time ?? "") ? `${Number(s.meeting_time!.slice(0, 2))}:${s.meeting_time!.slice(3, 5)}` : "", place: s.meeting_place?.trim() ?? "", plate: widgetPlate(s.vehicle) };
};

/** 日ごとの表示。iOSは0時に次の日へ切り替え、期間を過ぎたら古い予定を出さない。 */
export function shiftTimeline(shifts: MeShift[], now: number): { date: Date; props: ShiftWidgetProps }[] {
  const today = jstDate(now), asOf = `${Number(today.slice(5, 7))}/${Number(today.slice(8))} ${jstTime(now)}`;
  const entries: { date: Date; props: ShiftWidgetProps }[] = Array.from({ length: WIDGET_DAYS }, (_, i) => {
    const date = addDays(today, i);
    // 集合が早い順。時刻のない予定は最後
    const list = shifts.filter(s => s.shift_date === date).sort((a, b) => (a.meeting_time ?? "99").localeCompare(b.meeting_time ?? "99"));
    return { date: new Date(i === 0 ? now : jstMidnight(date)), props: { shown: true, day: { label: formatMonthDayWeekdayJP(date).replace("(", "（").replace(")", "）"), shifts: list.slice(0, 2).map(toShift), more: Math.max(0, list.length - 2), asOf } } };
  });
  return [...entries, { date: new Date(jstMidnight(addDays(today, WIDGET_DAYS))), props: { shown: false, day: null } }];
}
