import { NextRequest, NextResponse } from "next/server";
import { requireTenant } from "@/server/db/tenant";
import { supabase } from "@/server/db/client";
import { parseParkingReport, prepareParkingReport } from "@/server/reports/parking";
import { findPostInspection } from "@/server/vehicleQr/postInspection";
import { METER_BUCKET } from "@/server/vehicleQr/meterStorage";
import { isStoredPathInScope } from "@/server/storage/scope";
import { normGpsStatus, parseInspectionPhotos } from "@/server/vehicleQr/session";
import { loadPhotoCaptureTasks, validateStagePhotos } from "@/server/vehicleQr/photoCaptureTasks";

export const dynamic = "force-dynamic";

// POST: 駐車を記録して業務を終える。駐車を保存できなければ業務は終わらない。
export async function POST(req: NextRequest) {
  const ctx = await requireTenant(req, "DRIVER");
  if (ctx instanceof NextResponse) return ctx;
  const body = await req.json().catch(() => ({}));
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return NextResponse.json({ error: "sessionId が不正です" }, { status: 400 });
  const { data: session, error } = await supabase.from("vehicle_sessions")
    .select("id, vehicle_id, status, purpose, started_at")
    .eq("id", sessionId).eq("org_id", ctx.orgId).eq("recorded_by", ctx.user.driverId)
    .maybeSingle();
  if (error) return NextResponse.json({ error: "稼働を確認できませんでした" }, { status: 500 });
  if (!session || session.purpose !== "work") return NextResponse.json({ error: "対象の業務がありません" }, { status: 404 });
  if (session.status !== "open") {
    // 応答だけ届かなかったときの再送は、最初に記録した内容で成功を返す
    const { data: parked, error: parkedError } = await supabase.from("vehicle_positions")
      .select("place_name").eq("org_id", ctx.orgId).eq("vehicle_id", session.vehicle_id)
      .eq("client_key", `${sessionId}:parking`).eq("kind", "parked").maybeSingle();
    if (parkedError) return NextResponse.json({ error: "駐車記録を確認できませんでした" }, { status: 500 });
    if (parked) return NextResponse.json({ parkingSaved: true, parkingPlaceName: parked.place_name ?? null });
  }
  const completedInspection = await findPostInspection({ orgId: ctx.orgId, driverId: ctx.user.driverId, sessionId });
  if (completedInspection === undefined) return NextResponse.json({ error: "点検写真を確認できませんでした" }, { status: 500 });
  if (!completedInspection) {
    return NextResponse.json({ error: "車両の前・右・後・左の点検写真を先に送信してください" }, { status: 409 });
  }
  if (body.detectedBy === "stop" && !(Date.parse(body.coords?.fixAt) >= Date.parse(session.started_at))) {
    return NextResponse.json({ error: "停車した位置は、この稼働中のものを選んでください" }, { status: 400 });
  }
  const meterPhotoPath = typeof body.odometerPhotoPath === "string" ? body.odometerPhotoPath : "";
  if (!isStoredPathInScope(meterPhotoPath, `${ctx.orgId}/${ctx.user.driverId}`)) {
    return NextResponse.json({ error: "駐車時のメーター写真を撮影してください" }, { status: 400 });
  }
  const { data: meterFile, error: meterError } = await supabase.storage.from(METER_BUCKET).info(meterPhotoPath);
  if (meterError || !meterFile) return NextResponse.json({ error: "メーター写真を確認できませんでした" }, { status: 409 });
  const additionalPhotos = parseInspectionPhotos(body.additionalPhotos);
  const rawPhotoCount = Array.isArray(body.additionalPhotos) ? body.additionalPhotos.length : 0;
  if (rawPhotoCount !== additionalPhotos.length || additionalPhotos.some(photo => !photo.angle.startsWith("extra:"))) {
    return NextResponse.json({ error: "追加写真を確認できませんでした" }, { status: 400 });
  }
  const tasks = await loadPhotoCaptureTasks(ctx.orgId);
  if (!tasks) return NextResponse.json({ error: "撮影項目を確認できませんでした" }, { status: 500 });
  const additionalError = await validateStagePhotos({ orgId: ctx.orgId, driverId: ctx.user.driverId, stage: "parking", photos: additionalPhotos, tasks });
  if (additionalError) return NextResponse.json({ error: additionalError }, { status: 409 });
  // 終わった時刻は、本人が確定した時刻。圏外で送り直しても延びない（DB側で開始〜受信の間に収める）
  const now = Date.now();
  const confirmed = Date.parse(body.confirmedAt);
  const endedAt = new Date(confirmed >= Date.parse(session.started_at) && confirmed <= now ? confirmed : now).toISOString();
  const reportDate = new Date(endedAt).toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
  const parsed = parseParkingReport({
    vehicleId: session.vehicle_id,
    status: "parked",
    clientKey: `${sessionId}:parking`,
    at: endedAt,
    coords: body.coords,
    placeId: body.placeId,
    placeName: body.placeName,
    // stop=稼働中に登録車庫で止まった位置を本人が選んだ。at は記録した時刻のまま、停車した時刻は coords.fixAt で受ける
    // 現在地を取れず場所を選んだときは座標がない
    detectedBy: !body.coords ? null : body.detectedBy === "stop" ? "stop" : "session_end",
  }, { reportDate, itemVehicleIds: [session.vehicle_id] });
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    const prepared = await prepareParkingReport(supabase, parsed.value, { orgId: ctx.orgId, driverId: ctx.user.driverId, reportDate }, { authorized: true });
    if (!prepared) throw new Error("no parking");
    const { row } = prepared;
    // 写真・駐車・業務の終了をまとめて保存する。どれかが失敗したら何も残らない
    const { data, error: finishError } = await supabase.rpc("finish_work_session", {
      p_org: ctx.orgId, p_driver: ctx.user.driverId, p_session: sessionId, p_inspection: completedInspection.id,
      p_input: {
        confirmed_at: endedAt, meter_path: meterPhotoPath, photos: additionalPhotos,
        lat: row.lat, lng: row.lng, accuracy_m: row.accuracy_m ?? null, detected_by: row.detected_by ?? null,
        place_id: row.place_id, slot_id: row.slot_id, place_name: row.place_name,
        end_lat: parsed.value.coords?.lat ?? null, end_lng: parsed.value.coords?.lng ?? null,
        gps_status: parsed.value.coords ? "captured" : normGpsStatus(body.gpsStatus),
      },
    });
    if (finishError?.code === "WSE09") return NextResponse.json({ error: "この業務は終了しています" }, { status: 409 });
    if (finishError || !data) throw finishError ?? new Error("no result");
    return NextResponse.json({ parkingSaved: true, parkingPlaceName: (data as { place_name: string | null }).place_name });
  } catch (e) {
    console.error("[work/parking] save failed", e);
    return NextResponse.json({ error: "業務を終了できませんでした。もう一度送信してください" }, { status: 500 });
  }
}
