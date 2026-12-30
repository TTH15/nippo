import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/server/db/client";
import { baseError, baseForbidden, baseUnavailable, isUuid, signBaseToken } from "@/server/auth/base";
import { verifyPasskeyAssertion } from "@/server/auth/passkeyAssertion";
import { resolveCapabilities } from "@/server/auth/permissions";
import { describeIdentityLoginFailure, resolveActiveDriverByIdentity } from "@/server/identity";

export const dynamic = "force-dynamic";

// POST: パスキーを確かめ、Baseだけで使えるトークンを発行する
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const { response, challengeToken, deviceId, resumeDriverId } = body ?? {};
  const deviceName = typeof body?.deviceName === "string" ? body.deviceName.trim().slice(0, 60) : "";
  if (!response || typeof challengeToken !== "string" || !isUuid(deviceId) ||
      (resumeDriverId !== undefined && !isUuid(resumeDriverId))) {
    return baseError(400, "不正なリクエストです", "BASE_INVALID");
  }

  try {
    const assertion = await verifyPasskeyAssertion(response, challengeToken, "base_login");
    if ("error" in assertion) return baseError(assertion.status, assertion.error, "BASE_PASSKEY");

    const resolved = await resolveActiveDriverByIdentity(assertion.identityId);
    if ("error" in resolved) {
      const failure = await describeIdentityLoginFailure(assertion.identityId, resolved.error);
      return baseError(failure.status, failure.error, "BASE_MEMBERSHIP");
    }
    const { driver } = resolved;
    if (!driver.identity_id || !driver.org_id) return baseForbidden();
    // 再開は、画面を隠す前と同じ担当者だけ。別の人のときは元のログインを終わらせずに断る。
    if (resumeDriverId !== undefined && resumeDriverId !== driver.id) {
      return baseError(403, "画面を開いていた担当者ではありません", "BASE_DIFFERENT_OPERATOR");
    }
    if (!(await resolveCapabilities(driver.id, driver.role)).has("can_operate_base")) return baseForbidden();

    const { data: sessionId, error } = await supabase.rpc("start_base_session", {
      p_org: driver.org_id, p_driver: driver.id, p_identity: driver.identity_id,
      p_version: driver.token_version, p_device: deviceId, p_device_name: deviceName || null,
    });
    if (error || !isUuid(sessionId)) return baseUnavailable();

    const session = await signBaseToken({
      driverId: driver.id, identityId: driver.identity_id, orgId: driver.org_id,
      tokenVersion: driver.token_version, sessionId,
    });
    return NextResponse.json({ ...session, operator: { id: driver.id, name: driver.name, orgId: driver.org_id } },
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[Base] login error:", error);
    return baseUnavailable();
  }
}
