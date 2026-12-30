// 駐車の記録をうながす通知の設定と、鳴らす時刻の計算（純粋ロジック）。
// 通知そのものはドライバーのアプリが端末内で予約する。LINE・Web Push には送らない。
// 設計: docs/design/mobile-parking-auto-detect.md「2026/12/29 通知の設定」

export type ParkingNoticeSettings = {
  /** 登録車庫に停まったとき */
  parkingArrivalEnabled: boolean;
  parkingArrivalMinutes: number;
  /** 終了予定を過ぎても駐車の記録がないとき */
  parkingReminderEnabled: boolean;
  parkingReminderMinutes: number;
  /** 終了予定がない日は、稼働開始からの時間で決める */
  parkingReminderWorkHours: number;
  /** 0 = 1回だけ */
  parkingReminderRepeatMinutes: number;
};

export const PARKING_NOTICE_DEFAULTS: ParkingNoticeSettings = {
  parkingArrivalEnabled: true,
  parkingArrivalMinutes: 5,
  parkingReminderEnabled: true,
  parkingReminderMinutes: 60,
  parkingReminderWorkHours: 10,
  parkingReminderRepeatMinutes: 0,
};

/** 選べる値。DB の CHECK（20261229090000_parking_notice_settings.sql）と揃える。 */
export const PARKING_NOTICE_CHOICES = {
  parkingArrivalMinutes: [3, 5, 10, 15, 30],
  parkingReminderMinutes: [0, 30, 60, 90, 120, 180],
  parkingReminderWorkHours: [6, 8, 9, 10, 11, 12, 14],
  parkingReminderRepeatMinutes: [0, 30, 60],
} as const;

/** 1回目のあとに繰り返す上限。夜通し鳴らさない。 */
export const MAX_REPEATS = 3;

export type PlannedWork = { date: string; startTime: string | null; endTime: string | null };

/** 予定の日付と時刻（日本時間）。時刻がなければ null。 */
export function workTime(date: string, time: string | null): number | null {
  const at = time ? Date.parse(`${date}T${time.slice(0, 5)}:00+09:00`) : NaN;
  return Number.isNaN(at) ? null : at;
}

function endAt(work: PlannedWork): number | null {
  const end = workTime(work.date, work.endTime);
  if (end === null || !work.endTime) return null;
  // 22:00〜翌5:00 のように日をまたぐ予定
  const overnight = !!work.startTime && work.endTime.slice(0, 5) < work.startTime.slice(0, 5);
  return overnight ? end + 24 * 3600_000 : end;
}

/** 予定より早く稼働を始めたとみなす範囲。 */
export const EARLY_START_MS = 6 * 3600_000;
const jstDate = (at: number) => new Date(at).toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
/** 稼働に関わる予定を探す日。日をまたぐ前日の便と、日付が変わる前に始めた翌日の便も含む。 */
export const workDatesAround = (startedAt: string) => [-1, 0, 1].map(days => jstDate(Date.parse(startedAt) + days * 24 * 3600_000));

/** 稼働に対応する予定。遅れて始めた前日の夜の便があればそれだけ、なければその日の予定と、すぐ始まる翌日の予定。 */
export function worksForSession<T extends PlannedWork>(startedAt: string, works: readonly T[]): T[] {
  const started = Date.parse(startedAt), [before, day, after] = workDatesAround(startedAt);
  const overnight = works.filter(work => work.date === before && (endAt(work) ?? 0) > started);
  if (overnight.length) return overnight;
  return works.filter(work => work.date === day || (work.date === after && (workTime(work.date, work.startTime) ?? Infinity) - started <= EARLY_START_MS));
}

/** 駐車の記録がないと知らせる時刻。関わる予定の一番遅い終了予定を基準にする。 */
export function parkingDueAt(startedAt: string, works: readonly PlannedWork[], afterMinutes: number, workHours: number): number {
  const started = Date.parse(startedAt);
  const ends = worksForSession(startedAt, works).map(endAt).filter((v): v is number => v !== null);
  const end = ends.length ? Math.max(...ends) : null;
  // 終了予定のあとに始めた稼働では、始めた直後に鳴ってしまうので使わない
  return end !== null && end > started ? end + afterMinutes * 60_000 : started + workHours * 3600_000;
}

/** 通知を鳴らす時刻。 */
export function parkingReminderTimes(settings: ParkingNoticeSettings, startedAt: string, works: readonly PlannedWork[]): string[] {
  if (!settings.parkingReminderEnabled || Number.isNaN(Date.parse(startedAt))) return [];
  const first = parkingDueAt(startedAt, works, settings.parkingReminderMinutes, settings.parkingReminderWorkHours);
  const repeat = settings.parkingReminderRepeatMinutes * 60_000;
  return Array.from({ length: repeat ? 1 + MAX_REPEATS : 1 }, (_, i) => new Date(first + i * repeat).toISOString());
}
