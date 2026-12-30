// ============================================================
// 日報の承認画面に出す「返却場所」と「提出された写真」。
//   返却場所   … vehicle_positions（kind='parked'）
//   配完表     … report_source_images
//   車両の写真 … vehicle_inspections（メーター）と vehicle_inspection_photos（前後左右・撮影項目）
// 一覧では件数だけを返し、写真のURLは1人1日を開いたときにだけ発行する。
// ============================================================
import { supabase } from "@/server/db/client";
import { fetchAllRows } from "@/server/aggregation/pagination";
import { SOURCE_IMAGE_BUCKET } from "@/server/reports/sourceImages";
import { signMeterPhoto } from "@/server/vehicleQr/meterStorage";
import { signInspectionPhoto } from "@/server/vehicleQr/inspectionStorage";
import { loadPhotoCaptureTasks } from "@/server/vehicleQr/photoCaptureTasks";
import { dailyAttachmentKey, type DailyAttachmentDetail, type DailyAttachmentSummary, type DailyPhoto, type DailyReturnPlace } from "@/lib/dailyAttachments";

const DAY = 86_400_000;
const URL_SECONDS = 600;
const ANGLE_LABELS: Record<string, string> = { front: "前", right: "右", rear: "後ろ", left: "左" };

type PositionRow = { id: string; driver_id: string; vehicle_id: string; report_date: string; at: string; place_name: string | null; note: string | null; lat: number | null; lng: number | null };
type SourceRow = { id: string; driver_id: string; report_date: string; storage_path: string; courses: { name: string } | { name: string }[] | null };
type InspectionRow = {
  id: string; recorded_by: string | null; phase: "pre" | "post"; created_at: string; odometer_photo_path: string | null;
  vehicle_sessions: { started_at: string | null; purpose: string | null } | { started_at: string | null; purpose: string | null }[] | null;
  vehicle_inspection_photos: { id: string; angle: string; photo_path: string | null }[] | null;
};
const one = <T,>(value: T | T[] | null): T | null => Array.isArray(value) ? value[0] ?? null : value;

/** 営業日。日報の対象日と同じく、日本時間の午前3時で切り替える。 */
export const businessDateOf = (iso: string) => new Date(new Date(iso).getTime() + 6 * 3_600_000).toISOString().slice(0, 10);
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** 離れた日をまとめて読むと間の全期間まで取ってしまうため、近い日どうしだけを1つの範囲にする。 */
export function dateRanges(dates: readonly string[]): { start: string; end: string }[] {
  const ranges: { start: string; end: string }[] = [];
  for (const date of [...new Set(dates)].sort()) {
    const last = ranges[ranges.length - 1];
    if (last && addDays(last.end, 7) >= date) last.end = date;
    else ranges.push({ start: date, end: date });
  }
  return ranges;
}

/** 同じ車は最後の申告だけを返却場所とする。乗り換えた日は車ごとに残る。 */
export function latestPlaces(rows: readonly PositionRow[]): DailyReturnPlace[] {
  const latest = new Map<string, PositionRow>();
  for (const row of rows) {
    const current = latest.get(row.vehicle_id);
    if (!current || current.at < row.at) latest.set(row.vehicle_id, row);
  }
  return [...latest.values()].sort((a, b) => a.at.localeCompare(b.at))
    .map(row => ({ id: row.id, name: row.place_name?.trim() || "登録外の場所", at: row.at, note: row.note, lat: row.lat, lng: row.lng }));
}

const inspectionDate = (row: InspectionRow) => businessDateOf(one(row.vehicle_sessions)?.started_at ?? row.created_at);
// Base の受渡しの写真は、担当者本人の稼働の写真ではないので日報に出さない
const inspectionPhotos = (row: InspectionRow) => (row.vehicle_inspection_photos ?? []).filter(photo => !!photo.photo_path && !photo.photo_path.includes("/handoff-"));

async function loadRows(orgId: string, dates: readonly string[], driverId?: string) {
  const positions = fetchAllRows<PositionRow>((from, to) => {
    let query = supabase.from("vehicle_positions").select("id, driver_id, vehicle_id, report_date, at, place_name, note, lat, lng")
      .eq("org_id", orgId).eq("kind", "parked").in("report_date", dates as string[]).not("driver_id", "is", null);
    if (driverId) query = query.eq("driver_id", driverId);
    return query.order("at").order("id").range(from, to);
  });
  const sources = fetchAllRows<SourceRow>((from, to) => {
    let query = supabase.from("report_source_images").select("id, driver_id, report_date, storage_path, courses(name)")
      .eq("org_id", orgId).in("report_date", dates as string[]);
    if (driverId) query = query.eq("driver_id", driverId);
    return query.order("received_at").order("id").range(from, to);
  });
  const wanted = new Set(dates);
  const inspections = Promise.all(dateRanges(dates).map(range => fetchAllRows<InspectionRow>((from, to) => {
    let query = supabase.from("vehicle_inspections")
      .select("id, recorded_by, phase, created_at, odometer_photo_path, vehicle_sessions(started_at, purpose), vehicle_inspection_photos(id, angle, photo_path)")
      .eq("org_id", orgId).not("recorded_by", "is", null)
      // 日をまたぐ稼働の終了写真も、開始した日の分として拾う
      .gte("created_at", `${range.start}T03:00:00+09:00`).lt("created_at", `${addDays(range.end, 2)}T03:00:00+09:00`);
    if (driverId) query = query.eq("recorded_by", driverId);
    return query.order("created_at").order("id").range(from, to);
  }))).then(groups => groups.flat()
    // 私用の記録は日報の承認に関係しないので出さない
    .filter(row => one(row.vehicle_sessions)?.purpose !== "private" && wanted.has(inspectionDate(row))));
  const [positionRows, sourceRows, inspectionRows] = await Promise.all([positions, sources, inspections]);
  return { positionRows, sourceRows, inspectionRows };
}

export async function loadAttachmentSummaries(orgId: string, dates: readonly string[]): Promise<DailyAttachmentSummary[]> {
  if (!dates.length) return [];
  const { positionRows, sourceRows, inspectionRows } = await loadRows(orgId, dates);
  const byKey = new Map<string, { date: string; driverId: string; positions: PositionRow[]; photoCount: number }>();
  const entry = (date: string, driverId: string) => {
    const key = dailyAttachmentKey(date, driverId);
    if (!byKey.has(key)) byKey.set(key, { date, driverId, positions: [], photoCount: 0 });
    return byKey.get(key)!;
  };
  for (const row of positionRows) entry(row.report_date, row.driver_id).positions.push(row);
  for (const row of sourceRows) entry(row.report_date, row.driver_id).photoCount += 1;
  for (const row of inspectionRows) {
    const count = inspectionPhotos(row).length + (row.odometer_photo_path ? 1 : 0);
    if (count) entry(inspectionDate(row), row.recorded_by as string).photoCount += count;
  }
  return [...byKey.values()].map(({ date, driverId, positions, photoCount }) => ({ date, driverId, places: latestPlaces(positions), photoCount }));
}

export async function loadAttachmentDetail(orgId: string, driverId: string, date: string): Promise<DailyAttachmentDetail> {
  const [{ positionRows, sourceRows, inspectionRows }, tasks] = await Promise.all([
    loadRows(orgId, [date], driverId), loadPhotoCaptureTasks(orgId),
  ]);
  const owner = { orgId, driverId };
  const taskLabels = new Map((tasks ?? []).map(task => [`extra:${task.id}`, task.label]));
  const angleOrder = [...Object.keys(ANGLE_LABELS), ...taskLabels.keys()];
  const rank = (angle: string) => { const index = angleOrder.indexOf(angle); return index < 0 ? angleOrder.length : index; };
  const pending: Promise<DailyPhoto>[] = sourceRows.map(async row => {
    const { data } = await supabase.storage.from(SOURCE_IMAGE_BUCKET).createSignedUrl(row.storage_path, URL_SECONDS);
    return { id: row.id, group: "report" as const, label: one(row.courses)?.name ?? "配完表", url: data?.signedUrl ?? null };
  });
  for (const row of inspectionRows) {
    const group = row.phase === "pre" ? "start" as const : "end" as const;
    if (row.odometer_photo_path) {
      const path = row.odometer_photo_path;
      pending.push(signMeterPhoto(supabase, owner, path, URL_SECONDS).then(url => ({ id: `${row.id}:meter`, group, label: "メーター", url })));
    }
    for (const photo of inspectionPhotos(row).sort((a, b) => rank(a.angle) - rank(b.angle))) {
      pending.push(signInspectionPhoto(supabase, owner, photo.photo_path as string, URL_SECONDS)
        .then(url => ({ id: photo.id, group, label: ANGLE_LABELS[photo.angle] ?? taskLabels.get(photo.angle) ?? "追加の写真", url })));
    }
  }
  return { places: latestPlaces(positionRows), photos: await Promise.all(pending) };
}
