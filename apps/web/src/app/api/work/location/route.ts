import { NextRequest, NextResponse } from "next/server";
import { requireTenant } from "@/server/db/tenant";
import { supabase } from "@/server/db/client";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("sessionId") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return NextResponse.json({ error: "sessionId が不正です" }, { status: 400 });
  const ctx = await requireTenant(req, "DRIVER");
  if (ctx instanceof NextResponse) return ctx;
  const { data: session, error } = await supabase.from("vehicle_sessions").select("purpose, status")
    .eq("id", sessionId).eq("org_id", ctx.orgId).eq("recorded_by", ctx.user.driverId).maybeSingle();
  if (error) return NextResponse.json({ error: "セッションを確認できませんでした" }, { status: 500 });
  if (!session || session.purpose !== "work") return NextResponse.json({ error: "対象の稼働がありません" }, { status: 404 });
  // 駐車を記録すると業務が終わる。終わったら位置は受けない。
  return NextResponse.json({ tracking: session.status === "open" });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  const points = (Array.isArray(body.positions) ? body.positions : [body]) as Array<{
    lat: number; lng: number; accuracyM: number; at: string;
  }>;
  if (!/^[0-9a-f-]{36}$/i.test(sessionId) || points.length < 1 || points.length > 500 || points.some((point) => {
    const at = typeof point?.at === "string" ? Date.parse(point.at) : NaN;
    return typeof point?.lat !== "number" || !Number.isFinite(point.lat) || Math.abs(point.lat) > 90 ||
      typeof point?.lng !== "number" || !Number.isFinite(point.lng) || Math.abs(point.lng) > 180 ||
      typeof point?.accuracyM !== "number" || !Number.isFinite(point.accuracyM) ||
      point.accuracyM < 0 || point.accuracyM > 200 || !Number.isFinite(at) ||
      at > Date.now() + 30_000 || at < Date.now() - 72 * 3600_000;
  })) {
    return NextResponse.json({ error: "位置情報が不正です" }, { status: 400 });
  }
  const ctx = await requireTenant(req, "DRIVER");
  if (ctx instanceof NextResponse) return ctx;
  // 業務中かの確認と保存を1回で行う。開始前と終了後の位置は捨てる
  const { data: tracking, error } = await supabase.rpc("record_work_locations", {
    p_org: ctx.orgId, p_driver: ctx.user.driverId, p_session: sessionId,
    p_points: points.map(({ at, lat, lng, accuracyM }) => ({ at, lat, lng, accuracyM })),
  });
  if (error) {
    console.error("[work/location] failed to save location", error);
    return NextResponse.json({ error: "位置を保存できませんでした" }, { status: 500 });
  }
  if (tracking === null) return NextResponse.json({ error: "対象の稼働がありません" }, { status: 404 });
  return NextResponse.json({ tracking });
}
