import { NextRequest, NextResponse } from "next/server";
import { baseError, baseUnavailable, requireBase } from "@/server/auth/base";
import { supabase } from "@/server/db/client";
import { checkImage } from "@/server/kyc/storage";
import { uploadInspectionPhoto } from "@/server/vehicleQr/inspectionStorage";

export const dynamic = "force-dynamic";

// POST: 受渡しの車体写真を非公開の保管場所へ保存し、受渡しの記録に渡すパスを返す
// body: { base64: string, mime?: string }
export async function POST(req: NextRequest) {
  const operator = await requireBase(req);
  if (operator instanceof NextResponse) return operator;
  const body = await req.json().catch(() => null);
  const mime = typeof body?.mime === "string" && body.mime ? body.mime : "image/jpeg";
  if (typeof body?.base64 !== "string" || !body.base64) return baseError(400, "画像がありません", "BASE_INVALID");
  const bytes = Buffer.from(body.base64, "base64");
  const check = checkImage(mime, bytes.byteLength);
  if (!check.ok) return baseError(400, check.message, "BASE_INVALID");
  try {
    const saved = await uploadInspectionPhoto(supabase, { orgId: operator.orgId, driverId: operator.driverId }, { bytes, mime }, "handoff-");
    if (!saved.ok) return baseError(saved.rejected ? 400 : 503, saved.message, saved.rejected ? "BASE_INVALID" : "BASE_UNAVAILABLE");
    return NextResponse.json({ path: saved.path }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return baseUnavailable();
  }
}
