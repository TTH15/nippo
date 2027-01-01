import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { AppState, Platform } from "react-native";
import { finishLink } from "./appLinks";
import { jstTime } from "./widgets/shiftDays";
import { workActivity } from "./widgets/WorkActivity";

// 業務中の表示をロック画面に出す。iOS=Live Activity、Android=消えない通知。
// 出せない・許可がないときも、業務と位置の記録は止めない。
const KEY = "hakotora_work_display";
const NOTICE_ID = "hakotora-working";
const CHANNEL = "working";
/** iOSは8時間ほどで表示を終える。アプリを開いたときに、これより古い表示は出し直して延ばす。 */
const RENEW_MS = 60 * 60_000;
type Shown = { sessionId: string; at: number };
let work: Promise<unknown> = Promise.resolve();
const serialize = <T,>(run: () => Promise<T>): Promise<T> => { const next = work.then(run, run); work = next.catch(() => {}); return next; };

async function endActivities() { for (const activity of workActivity?.list() ?? []) await activity.end().catch(() => {}); }
async function clear() {
  await AsyncStorage.removeItem(KEY);
  await endActivities();
  if (Platform.OS === "android") await Notifications.dismissNotificationAsync(NOTICE_ID);
}

export type WorkDisplaySession = { id: string; purpose?: string | null; started_at: string | null };
/** サーバーの業務の状態に、ロック画面の表示を合わせる。業務でなければ消す。 */
export const syncWorkDisplay = (session: WorkDisplaySession | null, now = Date.now()) => serialize(async () => {
  const startedAt = Date.parse(session?.started_at ?? "");
  if (!session || session.purpose !== "work" || Number.isNaN(startedAt)) return clear();
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(CHANNEL, { name: "業務中の表示", importance: Notifications.AndroidImportance.LOW });
    await Notifications.scheduleNotificationAsync({
      identifier: NOTICE_ID,
      content: { title: `業務中（${jstTime(startedAt)} 開始）`, body: "駐車を記録して業務終了", sticky: true, autoDismiss: false, data: { kind: "parking", sessionId: session.id } },
      trigger: { channelId: CHANNEL },
    });
    return;
  }
  // 表示を始められるのは、アプリを開いている間だけ
  if (!workActivity || AppState.currentState !== "active") return;
  const saved = JSON.parse(await AsyncStorage.getItem(KEY) ?? "null") as Shown | null;
  if (workActivity.list().length === 1 && saved?.sessionId === session.id && now - saved.at < RENEW_MS) return;
  await endActivities();
  workActivity.start({ startedAt, startLabel: jstTime(startedAt), finishUrl: finishLink(session.id) });
  await AsyncStorage.setItem(KEY, JSON.stringify({ sessionId: session.id, at: now } satisfies Shown));
});
export const clearWorkDisplay = () => serialize(clear);
