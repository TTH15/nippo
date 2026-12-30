import { NextRequest, NextResponse } from "next/server";
import { requireTenant } from "@/server/db/tenant";
import { supabase } from "@/server/db/client";
import { recordPunchPosition } from "@/server/vehicles/positions";
import { todayJST } from "@/lib/date";
import { resolveScanTarget, parseIntOrNull, normGpsStatus, parseInspectionPhotos } from "@/server/vehicleQr/session";
import { hasParkingInspectionPhotos } from "@/server/vehicleQr/inspectionPolicy";
import { loadPhotoCaptureTasks, validateStagePhotos } from "@/server/vehicleQr/photoCaptureTasks";

export const dynamic = "force-dynamic";

// POST: 業務終了の1段目。車両QRと点検写真を確認して保存する。
// 業務が終わるのは駐車を記録したとき（/api/work/parking）。ここではセッションを閉じない。
// 例外は、車を人へ引き渡して駐車しない handedOver=true のときだけ。
// body: { sessionId?, handedOver?, method?, token|qr, vehicleId?, odometer?, lat?, lng?, gpsStatus?,
//         platePhotoPath?, fallbackReason?, odometerPhotoPath? }
export async function POST(req: NextRequest) {
  const ctx = await requireTenant(req, "DRIVER");
  if (ctx instanceof NextResponse) return ctx;
  const { user, orgId } = ctx;
  const body = await req.json().catch(() => ({}));

  // 1) 対象の稼働中セッションを特定（sessionId 指定 or 本人の open）
  let q = supabase
    .from("vehicle_sessions")
    .select("id, vehicle_id, status, purpose, recorded_by, start_odometer")
    .eq("recorded_by", user.driverId).eq("org_id", orgId);
  // 業務を指定した送り直しは、すでに終わっていても同じ結果を返す
  q = body?.sessionId ? q.eq("id", String(body.sessionId)) : q.eq("status", "open");
  const { data: session, error: sessionError } = await q.maybeSingle();
  if (sessionError) return NextResponse.json({ ok: false, message: "稼働を確認できませんでした" }, { status: 500 });

  if (!session) {
    return NextResponse.json(
      { ok: false, code: "no_open_session", message: "稼働中のセッションがありません。" },
      { status: 409 },
    );
  }
  if (session.status !== "open") return NextResponse.json({ ok: true, code: "ok", session });

  // 2) スキャンした車両がセッションの車両と一致するか（QR/プレート/manual）
  // 自分が乗っている車なら、貸与日を過ぎても・途中で使用不可になっても終えられる
  const target = await resolveScanTarget(body, orgId, todayJST());
  if (target.vehicleId !== session.vehicle_id && (!target.ok || !target.vehicleId)) {
    return NextResponse.json({ ok: false, code: target.code, message: target.message }, { status: 200 });
  }
  if (target.vehicleId !== session.vehicle_id) {
    return NextResponse.json(
      { ok: false, code: "vehicle_mismatch", message: "稼働中の車両と違うQRです。乗っていた車両のQRを読み取ってください。" },
      { status: 200 },
    );
  }

  // 3) 終了メーターの妥当性（巻き戻りは誤読の疑い → 弾く）
  const endOdometer = parseIntOrNull(body?.odometer);
  if (endOdometer !== null && session.start_odometer !== null && endOdometer < session.start_odometer) {
    return NextResponse.json(
      { ok: false, code: "odometer_decreased", message: "終了メーターが開始メーターを下回っています。読み取りを確認してください。" },
      { status: 400 },
    );
  }

  // 車両移動（purpose=move）には駐車の記録がないため、これまでどおりここで閉じる。
  const closes = body?.handedOver === true || session.purpose !== "work";
  const inspectionPhotos = parseInspectionPhotos(body?.inspectionPhotos);
  const rawCount = Array.isArray(body.inspectionPhotos) ? body.inspectionPhotos.length : 0;
  if (rawCount !== inspectionPhotos.length) return NextResponse.json({ ok: false, message: "点検写真を確認できませんでした" }, { status: 400 });
  const tasks = await loadPhotoCaptureTasks(orgId);
  if (!tasks) return NextResponse.json({ ok: false, message: "撮影項目を確認できませんでした" }, { status: 500 });
  const photoError = await validateStagePhotos({ orgId, driverId: user.driverId, stage: "end", photos: inspectionPhotos, tasks });
  if (photoError) return NextResponse.json({ ok: false, message: photoError }, { status: 409 });
  // 4方向がそろわないまま進むと、駐車を記録できず業務を終えられなくなる
  if (!closes && !hasParkingInspectionPhotos(inspectionPhotos.map(photo => ({ angle: photo.angle, photo_path: photo.path })))) {
    return NextResponse.json({ ok: false, message: "車両の前・右・後・左を撮影してください" }, { status: 409 });
  }

  // 4) 点検写真と確認方法を一緒に残す。引き渡しのときだけセッションも閉じる
  const { data, error } = await supabase.rpc("record_work_end_inspection", {
    p_org: orgId, p_driver: user.driverId, p_session: session.id,
    p_input: {
      method: target.method, close: closes, photos: inspectionPhotos,
      odometer: endOdometer, odometer_photo_path: body?.odometerPhotoPath ? String(body.odometerPhotoPath) : null,
      fallback_reason: body?.fallbackReason ?? null, plate_photo_path: body?.platePhotoPath ?? null,
      confirmed_at: Number.isNaN(Date.parse(body?.confirmedAt)) ? null : body.confirmedAt,
      lat: body?.lat ?? null, lng: body?.lng ?? null, gps_status: normGpsStatus(body?.gpsStatus),
    },
  });
  if (error || !data) {
    console.error("[work/check-out] save failed", error);
    return NextResponse.json({ ok: false, message: "点検写真を保存できませんでした。もう一度送信してください。" }, { status: 503 });
  }
  const updated = data as { status: string; ended_at: string | null };

  if (updated.status === "open") return NextResponse.json({ ok: true, code: "ok", session: updated, awaitingParking: true });

  // 地図用の位置時系列へ追記（退勤地点）
  await recordPunchPosition({
    orgId,
    vehicleId: session.vehicle_id as string,
    at: updated.ended_at as string,
    lat: body?.lat,
    lng: body?.lng,
    recordedBy: user.driverId,
  });

  return NextResponse.json({ ok: true, code: "ok", session: updated });
}
