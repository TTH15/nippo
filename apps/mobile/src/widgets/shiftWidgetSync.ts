import { apiFetch } from "@repo/core/api";
import { getToken } from "@repo/core/auth";
import type { MeShiftsResponse } from "@repo/core/types";
import { setShiftWidget } from "./ShiftWidget";
import { addDays, jstDate, shiftTimeline, WIDGET_DAYS } from "./shiftDays";

/** 7日分のシフトをウィジェットへ渡す。読めなければ前の内容を残す（時点を表示している）。 */
export async function refreshShiftWidget(now = Date.now()) {
  const token = getToken(), today = jstDate(now);
  if (!token) return;
  const { shifts } = await apiFetch<MeShiftsResponse>(`/api/me/shifts?start=${today}&end=${addDays(today, WIDGET_DAYS - 1)}`);
  // 待つ間にログアウト・別の人へ切り替えたときは、前の人の予定を書かない
  if (getToken() === token) setShiftWidget(shiftTimeline(shifts ?? [], now));
}
/** ログアウトしたら、前の人の予定をホーム画面に残さない。 */
export const clearShiftWidget = () => { try { setShiftWidget([{ date: new Date(), props: { shown: false, day: null } }]); } catch { /* ウィジェットの失敗でログアウトを止めない */ } };
