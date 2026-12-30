import { NextRequest, NextResponse } from "next/server";
import { requireTenant } from "@/server/db/tenant";
import { supabase } from "@/server/db/client";
import { recordPunchPosition } from "@/server/vehicles/positions";
import { todayJST } from "@/lib/date";
import { resolveScanTarget, parseIntOrNull, normGpsStatus, parseInspectionPhotos, saveInspection } from "@/server/vehicleQr/session";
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
    .eq("recorded_by", user.driverId).eq("org_id", orgId)
    .eq("status", "open");
  if (body?.sessionId) q = q.eq("id", String(body.sessionId));
  const { data: session } = await q.maybeSingle();

  if (!session) {
    return NextResponse.json(
      { ok: false, code: "no_open_session", message: "稼働中のセッションがありません。" },
      { status: 409 },
    );
  }

  // 2) スキャンした車両がセッションの車両と一致するか（QR/プレート/manual）
  const target = await resolveScanTarget(body, orgId, todayJST());
  if (!target.ok || !target.vehicleId) {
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
  if (body?.odometerPhotoPath || inspectionPhotos.length > 0) {
    const saved = await saveInspection(supabase, {
      sessionId: session.id,
      vehicleId: session.vehicle_id,
      orgId,
      recordedBy: user.driverId,
      phase: "post",
      odometerReading: endOdometer,
      odometerPhotoPath: body?.odometerPhotoPath ? String(body.odometerPhotoPath) : null,
      photos: inspectionPhotos,
    });
    if (!saved) return NextResponse.json({ ok: false, message: "点検写真を保存できませんでした。もう一度送信してください。" }, { status: 503 });
  }

  // 4) 確認方法を残す。引き渡しのときだけセッションも閉じる
  const updates: Record<string, unknown> = {
    end_odometer: endOdometer,
    end_method: target.method,
    ...(closes ? {
      status: "closed",
      ended_at: new Date().toISOString(),
      end_lat: body?.lat ?? null,
      end_lng: body?.lng ?? null,
      end_gps_status: normGpsStatus(body?.gpsStatus),
    } : {}),
  };
  if (target.method !== "qr") {
    updates.fallback_reason = body?.fallbackReason ?? null;
    if (target.method === "plate_ocr") updates.plate_photo_path = body?.platePhotoPath ?? null;
    updates.approval_status = "pending"; // manual/plate での確定は運営承認へ（§8.5）
  }

  const { data: updated, error } = await supabase
    .from("vehicle_sessions")
    .update(updates)
    .eq("id", session.id).eq("org_id", orgId)
    .eq("status", "open") // 競合ガード
    .select("*")
    .single();

  if (error || !updated) {
    console.error(error);
    return NextResponse.json({ ok: false, error: "Failed to check out" }, { status: 500 });
  }

  if (!closes) return NextResponse.json({ ok: true, code: "ok", session: updated, awaitingParking: true });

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
