import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import type { ParkingNoticePlan } from "./api/work";
import { advanceParking, newWatch, usableCandidate, type NoticeChange, type ParkingCandidate, type ParkingPlace, type ParkingWatch, type TrackFix } from "./parkingCandidate";

// 駐車の候補の保存と、端末内の通知。サーバーからの通知は使わない。
const WATCH_KEY = "hakotora_parking_watch";
const NOTICE_ID = "hakotora-parking";
const CHANNEL = "parking";
/** 記録忘れの通知。くり返しの分だけ番号を付ける（サーバーは最大4件返す）。 */
const REMIND_IDS = [0, 1, 2, 3].map(i => `hakotora-parking-remind-${i}`);
let work: Promise<unknown> = Promise.resolve();
const serialize = <T,>(run: () => Promise<T>): Promise<T> => { const next = work.then(run, run); work = next.catch(() => {}); return next; };

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

async function read(): Promise<ParkingWatch | null> {
  try { return JSON.parse(await AsyncStorage.getItem(WATCH_KEY) ?? "null") as ParkingWatch | null; } catch { return null; }
}
const write = (watch: ParkingWatch) => AsyncStorage.setItem(WATCH_KEY, JSON.stringify(watch));

const ensureChannel = async () => {
  if (Platform.OS === "android") await Notifications.setNotificationChannelAsync(CHANNEL, { name: "駐車の記録", importance: Notifications.AndroidImportance.HIGH });
};
async function apply(change: NoticeChange, sessionId: string) {
  if (!change) return;
  await Notifications.cancelScheduledNotificationAsync(NOTICE_ID);
  if (change.kind === "cancel") return;
  await ensureChannel();
  await Notifications.scheduleNotificationAsync({
    identifier: NOTICE_ID,
    content: { title: "駐車を記録しますか？", body: change.placeName, data: { kind: "parking", sessionId } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: Math.ceil(change.delayMs / 1000), channelId: CHANNEL },
  });
}

/** 対象の稼働の記録を開く。前の稼働の通知と候補は消す。 */
async function openWatch(sessionId: string): Promise<ParkingWatch> {
  const saved = await read();
  if (saved?.sessionId === sessionId) return saved;
  if (saved) await clear();
  return newWatch(sessionId, saved?.places);
}
/** 稼働の開始・アプリを開いたときに、対象の稼働と車庫をそろえる。車庫を読めなければ前回の内容を使う。 */
export const watchParking = (sessionId: string, places: ParkingPlace[] | null) => serialize(async () => {
  await write({ ...await openWatch(sessionId), ...(places ? { places } : {}) });
});
/** 会社の設定に合わせて予約し直す。圏外でも鳴るよう、時刻は端末に預ける。 */
export const planParkingNotice = (sessionId: string, plan: ParkingNoticePlan) => serialize(async () => {
  const noticeMs = plan.arrivalMinutes === null ? null : plan.arrivalMinutes * 60_000;
  await write({ ...await openWatch(sessionId), noticeMs });
  if (noticeMs === null) await Notifications.cancelScheduledNotificationAsync(NOTICE_ID);
  await ensureChannel();
  for (const [i, identifier] of REMIND_IDS.entries()) {
    await Notifications.cancelScheduledNotificationAsync(identifier);
    const at = Date.parse(plan.remindAt[i] ?? "");
    if (!(at > Date.now())) continue;
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: { title: "駐車の記録がまだです", body: "車を停めたら、記録して業務を終えてください", data: { kind: "parking", sessionId } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: CHANNEL },
    });
  }
});
export const trackParking = (sessionId: string, fixes: TrackFix[]) => serialize(async () => {
  let watch = await read();
  if (watch?.sessionId !== sessionId) return;
  let change: NoticeChange = null;
  for (const fix of fixes) {
    const next = advanceParking(watch, fix);
    watch = next.watch; change = next.notice ?? change;
  }
  await write(watch);
  await apply(change, sessionId);
});
async function clear() {
  await AsyncStorage.removeItem(WATCH_KEY);
  for (const id of [NOTICE_ID, ...REMIND_IDS]) {
    await Notifications.cancelScheduledNotificationAsync(id);
    await Notifications.dismissNotificationAsync(id);
  }
}
export const clearParking = () => serialize(clear);
export const parkingCandidate = async (sessionId: string): Promise<ParkingCandidate | null> => usableCandidate(await serialize(read), sessionId);

/** まだ答えていない人にだけ、OSの確認を出す。断られても稼働と手動の記録は続けられる。 */
export async function askParkingNotice() {
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain) await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
}

/** 通知を押して開いたとき。アプリが閉じていた場合も一度だけ届ける。 */
export function onParkingNotice(listener: (sessionId: string) => void): () => void {
  const open = (response: Notifications.NotificationResponse | null) => {
    const data = response?.notification.request.content.data;
    if (data?.kind !== "parking" || typeof data.sessionId !== "string") return;
    Notifications.clearLastNotificationResponse();
    listener(data.sessionId);
  };
  open(Notifications.getLastNotificationResponse());
  const subscription = Notifications.addNotificationResponseReceivedListener(open);
  return () => subscription.remove();
}
