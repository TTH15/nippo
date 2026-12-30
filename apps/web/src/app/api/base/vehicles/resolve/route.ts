import { NextRequest, NextResponse } from "next/server";
import { baseError, baseUnavailable, requireBase } from "@/server/auth/base";
import { canUseVehicle } from "@/server/base/handoffs";
import { resolveVehicleByToken } from "@/server/vehicleQr/resolve";
import { parseQrPayload } from "@/server/vehicleQr/token";
import { todayJST } from "@/lib/date";

export const dynamic = "force-dynamic";

// POST: QRから車両を特定する。故障・整備中や、借りる期間を過ぎて未返却の車も、受け取るために通す
export async function POST(req: NextRequest) {
  const operator = await requireBase(req);
  if (operator instanceof NextResponse) return operator;
  const body = await req.json().catch(() => null);
  const token = typeof body?.qr === "string" ? parseQrPayload(body.qr) : null;
  if (!token) return baseError(404, "ハコ虎の車両QRではありません", "BASE_QR_UNKNOWN");
  try {
    const today = todayJST();
    const found = await resolveVehicleByToken(token, operator.orgId, today);
    if (found.code === "revoked") return baseError(409, "貼り替え前の古いQRです", "BASE_QR_REVOKED");
    if (found.code === "pending_attach") return baseError(409, "まだ使い始めていないQRです", "BASE_QR_PENDING");
    if (!found.vehicle || !(await canUseVehicle(operator.orgId, found.vehicle.id, today))) {
      return baseError(404, "扱える車両ではありません", "BASE_QR_UNKNOWN");
    }
    return NextResponse.json({ vehicleId: found.vehicle.id }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return baseUnavailable();
  }
}
