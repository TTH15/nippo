// 登録車庫で止まったことに気づくための判定。端末の機能を使わない純粋な計算。
// 測位は「30m動いたら届く」方式なので、止まっている間は何も届かない。停車時間は数えず、
// 車庫に入った時点で数分後の通知を予約し、動いたら取り消す。
// 設計: docs/design/mobile-parking-auto-detect.md「2026/12/28 実装」

/** この時間、車庫の同じ場所から動かなければ駐車の候補とみなす。通知までの時間は会社の設定で変わる。 */
export const STOP_MS = 5 * 60_000;
/** 同じ場所とみなす揺れ。Balanced の測位は止まっていても数十m動く。 */
const STAY_M = 100;
/** 車庫の外に出たとみなす余裕。境界で出入りを繰り返さないようにする。 */
const LEAVE_M = 100;
/** これより粗い測位では、入った・出たを決めない。 */
const MAX_ACCURACY_M = 100;

export type ParkingPlace = { id: string; name: string; lat: number; lng: number; shape?: "point" | "circle" | "polygon"; radius_m?: number | null };
export type TrackFix = { lat: number; lng: number; accuracyM: number; at: string };
/** leftAt は車庫を離れた時刻。人が歩いて離れたのか、車で出たのかは区別できない。 */
export type ParkingCandidate = { placeId: string; placeName: string; fix: TrackFix; arrivedAt: string; leftAt: string | null };
export type ParkingWatch = {
  sessionId: string;
  places: ParkingPlace[];
  /** 稼働を始めてから一度は車庫の外へ出たか。出庫前の車を駐車とみなさない。 */
  departed: boolean;
  candidate: ParkingCandidate | null;
  /** 停まってから知らせるまでの時間。null は知らせない（候補は残す）。未設定は STOP_MS。 */
  noticeMs?: number | null;
};
export type NoticeChange = { kind: "schedule"; delayMs: number; placeName: string } | { kind: "cancel" } | null;

const ms = (iso: string) => Date.parse(iso);
/** サーバーの判定（apps/web/src/lib/map/dropSnap.ts）と同じ式・同じ既定半径。 */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const dLat = (a.lat - b.lat) * 111_320, dLng = (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}
const radius = (p: ParkingPlace) => p.shape === "circle" && (p.radius_m ?? 0) > 0 ? p.radius_m! : 120;
function placeAt(places: ParkingPlace[], fix: TrackFix, margin = 0) {
  let best: { place: ParkingPlace; distance: number } | null = null;
  for (const place of places) {
    const distance = distanceM(fix, place);
    if (distance <= radius(place) + margin && (!best || distance < best.distance)) best = { place, distance };
  }
  return best?.place ?? null;
}
/** 候補の場所に、通知を出すだけの時間止まっていたか。 */
const stayed = (c: ParkingCandidate, now: string, noticeMs: number | null | undefined) =>
  ms(c.leftAt ?? now) - ms(c.arrivedAt) >= Math.min(STOP_MS, noticeMs ?? STOP_MS);

export const newWatch = (sessionId: string, places: ParkingPlace[] = []): ParkingWatch => ({ sessionId, places, departed: false, candidate: null });

/** 測位1件ぶん進める。now は受け取った時刻（まとめて遅れて届くことがある）。 */
export function advanceParking(watch: ParkingWatch, fix: TrackFix, now = Date.now()): { watch: ParkingWatch; notice: NoticeChange } {
  if (!watch.places.length || fix.accuracyM > MAX_ACCURACY_M) return { watch, notice: null };
  const near = placeAt(watch.places, fix, LEAVE_M), inside = placeAt(watch.places, fix);
  const { candidate, noticeMs = STOP_MS } = watch;
  const arrive = (place: ParkingPlace): { watch: ParkingWatch; notice: NoticeChange } => ({
    watch: { ...watch, candidate: { placeId: place.id, placeName: place.name, fix, arrivedAt: fix.at, leftAt: null } },
    notice: noticeMs === null ? null : { kind: "schedule", delayMs: Math.max(1_000, noticeMs - (now - ms(fix.at))), placeName: place.name },
  });

  if (candidate && !candidate.leftAt) {
    if (near?.id === candidate.placeId) {
      // 止まったと判断したあとは、人が車から離れて歩く。位置は動かさず、同じ車庫で二度知らせない
      if (!inside || stayed(candidate, fix.at, noticeMs)) return { watch, notice: null };
      // 知らせる前に動いたら、止まり直した所から数え直す
      if (distanceM(candidate.fix, fix) > Math.max(STAY_M, fix.accuracyM)) return arrive(inside);
      if (fix.accuracyM < candidate.fix.accuracyM) return { watch: { ...watch, candidate: { ...candidate, fix } }, notice: null };
      return { watch, notice: null };
    }
    // 車庫を離れた。止まっていたなら、離れた所で終了したときの候補として残す
    const left = { ...candidate, leftAt: fix.at };
    const next = { ...watch, candidate: stayed(left, fix.at, noticeMs) ? left : null };
    const moved = inside ? advanceParking(next, fix, now) : null;
    return moved?.notice ? moved : { watch: next, notice: { kind: "cancel" } };
  }
  if (!near) return { watch: watch.departed ? watch : { ...watch, departed: true }, notice: null };
  return inside && watch.departed ? arrive(inside) : { watch, notice: null };
}

/** 画面で勧められる候補。止まった時間が足りないものは出さない。 */
export function usableCandidate(watch: ParkingWatch | null, sessionId: string, now = Date.now()): ParkingCandidate | null {
  const candidate = watch?.sessionId === sessionId ? watch.candidate : null;
  return candidate && stayed(candidate, new Date(now).toISOString(), watch?.noticeMs) ? candidate : null;
}
