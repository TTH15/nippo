// ============================================================
// ハコ虎 Base の受渡し。入力の形をここで確かめ、所属・持ち主・鍵・場所・写真の照合は
// DB の関数（migration 20261228090000）で1回の保存として行う。
//   設計: docs/design/hakotora-base-design-2026-12.md §7・§8
// ============================================================
import { NextResponse } from "next/server";
import { baseError, baseUnavailable, isUuid } from "@/server/auth/base";
import { supabase } from "@/server/db/client";
import { isDateOnly } from "@/server/db/adminResourceScope";
import { INSPECTION_BUCKET } from "@/server/vehicleQr/inspectionStorage";
import { isStoredPathInScope } from "@/server/storage/scope";

const ANGLES = ["front", "right", "rear", "left"];
const PHOTO_URL_SECONDS = 600;

type StoredPhoto = { angle: string; path: string };
/** 接写に付けた傷の印。x・y は車体写真の左上を 0,0、右下を 1,1 とした位置。 */
type Mark = { angle: string; x: number; y: number; is_new: boolean; note: string };
export type BaseDamageRow = { id: string; path: string; viewPath: string } & Record<string, unknown>;
export type BaseHandoffRow = { id: string; photos: StoredPhoto[] } & Record<string, unknown>;

const optional = (value: unknown, valid: (value: unknown) => boolean) => value === null || value === undefined || valid(value);
const text = (value: unknown, max: number) => typeof value === "string" && value.length <= max;
const party = (value: unknown) => isUuid(value) || (typeof value === "string" && /^removed:.{1,100}$/.test(value));

const ratio = (value: unknown): value is number => typeof value === "number" && value >= 0 && value <= 1;
function parseMark(raw: unknown): Mark | null {
  const { angle, x, y, isNew, note } = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (!ANGLES.includes(angle as string) || !ratio(x) || !ratio(y) || typeof isNew !== "boolean" || !optional(note, v => text(v, 200))) return null;
  return { angle: angle as string, x, y, is_new: isNew, note: (note as string | undefined) ?? "" };
}

/** Base から届いた受渡しを、保存関数の入力にする。形が違えば null。 */
export function parseHandoff(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const b = raw as Record<string, unknown>;
  const at = typeof b.handedAt === "string" ? new Date(b.handedAt) : null;
  if (!isUuid(b.requestId) || !isUuid(b.vehicleId) || typeof b.vehicleMoved !== "boolean" || !at || Number.isNaN(at.getTime()) ||
      !optional(b.from, party) || !optional(b.to, party) || !Array.isArray(b.keyIds) || b.keyIds.length > 10 || !b.keyIds.every(isUuid) ||
      ![b.placeId, b.slotId, b.expectedLatestId, b.correctsId].every(id => optional(id, isUuid)) || !optional(b.dueBackOn, isDateOnly) ||
      !optional(b.note, v => text(v, 200)) || !optional(b.correctionReason, v => text(v, 200)) || !Array.isArray(b.photos)) return null;
  const cancelled = b.cancelled === true;
  // 取り消しの行き先は元の記録から写すので、削除済みの人でも構わない
  if (!cancelled && b.to && !isUuid(b.to)) return null;
  let extra = 0;
  const photos: (StoredPhoto & { mark?: Mark })[] = [];
  for (const item of b.photos as unknown[]) {
    const { angle, path, mark: rawMark } = (item ?? {}) as Record<string, unknown>;
    if (typeof path !== "string" || !path || (angle !== "extra" && !ANGLES.includes(angle as string))) return null;
    const mark = rawMark == null ? null : parseMark(rawMark);
    if (rawMark != null && (!mark || angle !== "extra")) return null;
    photos.push({ angle: angle === "extra" ? `extra:${++extra}` : angle as string, path, ...(mark ? { mark } : {}) });
  }
  if (photos.length > 10) return null;
  return {
    request_id: b.requestId, vehicle_id: b.vehicleId, from_party: b.from ?? null, to_driver_id: isUuid(b.to) ? b.to : null,
    vehicle_moved: b.vehicleMoved, key_ids: b.keyIds, handed_at: at.toISOString(), place_id: b.placeId ?? null, slot_id: b.slotId ?? null,
    due_back_on: b.dueBackOn ?? null, acknowledged: b.acknowledged === true, note: b.note ?? "", photos,
    expected_latest_id: b.expectedLatestId ?? null, corrects_id: b.correctsId ?? null, correction_reason: b.correctionReason ?? "", cancelled,
  };
}

/** 保存関数の失敗を、画面で次の操作を選べる区分にする。 */
export function handoffFailure(error: { code?: string }): NextResponse {
  switch (error.code) {
    case "BHO01": return baseError(409, "ほかの端末で先に記録されています", "BASE_CONFLICT");
    case "BHO02": return baseError(409, "故障・整備中のため渡せません", "BASE_VEHICLE_STOPPED");
    case "BHO03": return baseError(409, "車体の写真が足りません", "BASE_PHOTOS_MISSING");
    case "BHO04": return baseError(404, "車両・相手・鍵・駐車場所・傷のどれかが見つかりません", "BASE_NOT_FOUND");
    case "23505": return baseError(409, "同じ名前の鍵があります", "BASE_DUPLICATE");
    case "42501": return baseError(401, "ログインし直してください", "BASE_SESSION_ENDED");
    case "22023": case "22P02": case "22007": case "22008": case "23514": return baseError(400, "内容を確認してください", "BASE_INVALID");
    default:
      console.error("[Base] handoff error:", error.code ?? "unknown");
      return baseUnavailable();
  }
}

/** 車体写真に短時間の閲覧URLを付ける。保存先が自社の範囲にない写真には付けない。 */
export async function withPhotoUrls(orgId: string, rows: BaseHandoffRow[], damages: BaseDamageRow[] = []) {
  const paths = [...new Set([...rows.flatMap(row => row.photos.map(photo => photo.path)), ...damages.flatMap(d => [d.path, d.viewPath])])].filter(path => isStoredPathInScope(path, orgId));
  const urls = new Map<string, string>();
  if (paths.length) {
    const { data, error } = await supabase.storage.from(INSPECTION_BUCKET).createSignedUrls(paths, PHOTO_URL_SECONDS);
    if (error) throw error;
    for (const item of data ?? []) if (item.path && item.signedUrl) urls.set(item.path, item.signedUrl);
  }
  return {
    handoffs: rows.map(row => ({ ...row, photos: row.photos.map(({ angle, path }) => ({ angle: angle.startsWith("extra:") ? "extra" : angle, path, uri: urls.get(path) ?? null })) })),
    damages: damages.map(d => ({ ...d, uri: urls.get(d.path) ?? null, viewUri: urls.get(d.viewPath) ?? null })),
  };
}

/** 一覧では写真の有無だけ分かればよい。閲覧URLは車両を開いたときに発行する。 */
export const withoutPhotoUrls = (rows: BaseHandoffRow[]) =>
  rows.map(row => ({ ...row, photos: row.photos.map(({ angle, path }) => ({ angle: angle.startsWith("extra:") ? "extra" : angle, path, uri: null })) }));

export async function canUseVehicle(orgId: string, vehicleId: string, today: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("base_vehicle_access", { p_org: orgId, p_vehicle: vehicleId, p_on: today });
  if (error) throw error;
  return typeof data === "string";
}
