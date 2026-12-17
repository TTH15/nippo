// 日報の承認で見る返却場所と写真。すべてこの場で描く架空の画像。
import type { FixtureRequest } from "@/lib/preview/fixtureStore";
import type { DailyAttachmentDetail, DailyPhoto } from "@/lib/dailyAttachments";
import { PREVIEW_SAMPLE_IMAGE_URL } from "./reportImageTemplates";

const picture = (label: string, tone: string) => `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="${tone}"/><text x="600" y="480" text-anchor="middle" font-family="sans-serif" font-size="90" fill="#334155">${label}</text></svg>`)}`;

const photos = (): DailyPhoto[] => [
  { id: "photo-report-1", group: "report", label: "日中サンプル", url: PREVIEW_SAMPLE_IMAGE_URL },
  ...(["start", "end"] as const).flatMap((group, index) => [
    { id: `${group}-meter`, group, label: "メーター", url: picture(index ? "149,063 km" : "148,940 km", "#e2e8f0") },
    ...["前", "右", "後ろ", "左"].map(label => ({ id: `${group}-${label}`, group, label, url: picture(label, index ? "#dbeafe" : "#fef3c7") })),
  ]),
  { id: "end-key", group: "end", label: "鍵を置いた場所", url: picture("鍵", "#dcfce7") },
];

export function readDailyAttachments(request: FixtureRequest, scenario: string, date: string, driverId: string) {
  if (request.path !== "/api/admin/daily/attachments") return undefined;
  if (scenario === "attachments-error") throw new Error("返却場所と写真を読み込めませんでした");
  if (scenario !== "attachments" && scenario !== "multi-course" && scenario !== "long-name") return { items: [] };
  const detail: DailyAttachmentDetail = { photos: photos(), places: [{ id: "place-1", name: scenario === "long-name" ? "第一配送センター南側の臨時駐車場 B-12" : "豊中センター A-1", at: `${date}T19:42:00+09:00`, note: null, lat: 34.7855, lng: 135.4709 }] };
  if (request.params.get("driverId")) return detail;
  return { items: [{ date, driverId, places: detail.places, photoCount: detail.photos.length }] };
}
