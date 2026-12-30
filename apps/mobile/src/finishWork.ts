import { fetchToday } from "./api/work";
import { drainQueuedVehicleLocations, pauseVehicleTracking, reconcileVehicleTracking, stopVehicleTracking } from "./backgroundVehicleLocation";

/** 届いたか分からない。測位は止めたまま、同じ内容でもう一度送ってもらう。 */
export class FinishUnknownError extends Error {
  constructor() { super("通信できず、業務の終了を確認できませんでした。電波のよい場所で、もう一度送信してください。"); }
}

/** 業務の状態をサーバーに聞いて、測位を合わせる。null=聞けなかった（測位は止めたまま）。 */
export async function settleFinish(sessionId: string): Promise<"finished" | "working" | null> {
  const state = await fetchToday().catch(() => null);
  if (!state) return null;
  if (state.open?.id !== sessionId) { await stopVehicleTracking(); return "finished"; }
  await reconcileVehicleTracking(sessionId);
  return "working";
}

/** 業務を終える。送る前に測位を止め、終わったと確かめられたら成功、まだ業務中なら測位を再開して元の失敗を返す。 */
export async function finishWork(sessionId: string, send: () => Promise<unknown>): Promise<void> {
  await pauseVehicleTracking();
  try {
    await drainQueuedVehicleLocations().catch(() => {});
    await send();
  } catch (error) {
    // 応答だけ届かなかったときは、サーバーではもう終わっている
    const state = await settleFinish(sessionId);
    if (state === "finished") return;
    throw state === "working" ? error : new FinishUnknownError();
  }
  await stopVehicleTracking();
}
