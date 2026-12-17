// 日報の承認画面に出す「返却場所」と「提出された写真」の共通の形。
export type DailyReturnPlace = { id: string; name: string; at: string; note: string | null; lat: number | null; lng: number | null };
export type DailyAttachmentSummary = { date: string; driverId: string; places: DailyReturnPlace[]; photoCount: number };
export type DailyPhotoGroup = "report" | "start" | "end";
export type DailyPhoto = { id: string; group: DailyPhotoGroup; label: string; url: string | null };
export type DailyAttachmentDetail = { places: DailyReturnPlace[]; photos: DailyPhoto[] };

export const dailyAttachmentKey = (date: string, driverId: string) => `${date}|${driverId}`;
export const DAILY_PHOTO_GROUPS: { value: DailyPhotoGroup; label: string }[] = [
  { value: "report", label: "配完表" },
  { value: "start", label: "稼働開始" },
  { value: "end", label: "業務終了" },
];
