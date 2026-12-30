// 運営へのアラート（出勤していない人・駐車の記録がない人）の設定と判定（純粋ロジック）。
// 設計: docs/design/mobile-parking-auto-detect.md「2026/12/30 運営へのアラート」
import { parkingDueAt, workTime, type PlannedWork } from "./parkingNotice";

export type OperatorAlertSettings = {
  /** 集合時刻を過ぎても出勤していない */
  alertCheckInEnabled: boolean;
  alertCheckInMinutes: number;
  /** 終了予定を過ぎても駐車の記録がない */
  alertParkingEnabled: boolean;
  alertParkingMinutes: number;
  /** 終了予定がない日は、稼働開始からの時間で決める */
  alertParkingWorkHours: number;
};

/** 届ける人を選ぶまで送れないので、既定はオフ。 */
export const OPERATOR_ALERT_DEFAULTS: OperatorAlertSettings = {
  alertCheckInEnabled: false,
  alertCheckInMinutes: 15,
  alertParkingEnabled: false,
  alertParkingMinutes: 120,
  alertParkingWorkHours: 12,
};

/** 選べる値。DB の CHECK（20261230090000_operator_alert_settings.sql）と揃える。 */
export const OPERATOR_ALERT_CHOICES = {
  alertCheckInMinutes: [0, 5, 10, 15, 30, 60],
  alertParkingMinutes: [30, 60, 90, 120, 180, 240],
  alertParkingWorkHours: [8, 9, 10, 11, 12, 14, 16],
} as const;

export type AlertPerson = { id: string; name: string };
export type AlertCandidate = AlertPerson & { lineLinked: boolean };

const HOUR = 3600_000;
/** 設定を入れた直後や定期処理が止まっていたあとに、古い分をまとめて送らない。 */
const CHECK_IN_WINDOW = 3 * HOUR;
const PARKING_WINDOW = 48 * HOUR;
/** 早めの出勤として数える範囲 */
const EARLY_CHECK_IN = 6 * HOUR;

export type AlertWork = PlannedWork & { driverId: string; label: string };
export type AlertSession = { id: string; driverId: string; startedAt: string; open: boolean };
export type AlertSubject = { key: string; driverId: string; at: number; label: string | null };

/** その日の最初の集合時刻を過ぎても出勤していない人。 */
export function lateCheckIns(settings: OperatorAlertSettings, works: readonly AlertWork[], sessions: readonly AlertSession[], now: number): AlertSubject[] {
  if (!settings.alertCheckInEnabled) return [];
  const first = new Map<string, AlertSubject>();
  for (const work of works) {
    const at = workTime(work.date, work.startTime);
    if (at === null) continue;
    const key = `${work.driverId}:${work.date}`;
    const known = first.get(key);
    if (!known || at < known.at) first.set(key, { key, driverId: work.driverId, at, label: work.label });
  }
  return [...first.values()].filter(({ driverId, at }) => {
    const due = at + settings.alertCheckInMinutes * 60_000;
    if (now < due || now >= due + CHECK_IN_WINDOW) return false;
    return !sessions.some(session => session.driverId === driverId && (session.open || Date.parse(session.startedAt) >= at - EARLY_CHECK_IN));
  }).sort((a, b) => a.at - b.at);
}

/** 稼働中のまま、終了予定から決めた時間がたった人。 */
export function missingParking(settings: OperatorAlertSettings, works: readonly AlertWork[], sessions: readonly AlertSession[], now: number): AlertSubject[] {
  if (!settings.alertParkingEnabled) return [];
  return sessions.filter(session => {
    if (!session.open || now - Date.parse(session.startedAt) > PARKING_WINDOW) return false;
    const date = new Date(session.startedAt).toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
    const own = works.filter(work => work.driverId === session.driverId && work.date === date);
    return now >= parkingDueAt(session.startedAt, own, settings.alertParkingMinutes, settings.alertParkingWorkHours);
  }).map(session => ({ key: session.id, driverId: session.driverId, at: Date.parse(session.startedAt), label: null }))
    .sort((a, b) => a.at - b.at);
}
