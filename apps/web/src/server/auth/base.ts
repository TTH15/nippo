import { SignJWT, jwtVerify } from "jose";
import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/server/db/client";
import { checkMembership } from "./membership";
import { resolveCapabilities } from "./permissions";

// ============================================================
// ハコ虎 Base 専用の認証。
// 業務・運営のトークンとは宛先と検証を分ける。Base のトークンは既存のAPIすべてで401になり、
// 業務・運営のトークンでは /api/base/* を使えない（金額のAPIを増やしても塞ぎ忘れが起きない）。
//   設計: docs/design/hakotora-base-design-2026-12.md §6
// ============================================================

const AUDIENCE = "hakotora-base";
/** 1回のログインの上限。base_sessions の関数（touch_base_session）と同じ値にする。 */
const MAX_SECONDS = 12 * 60 * 60;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

const secret = () => {
  if (!process.env.JWT_SECRET) throw new Error("Missing JWT_SECRET");
  return new TextEncoder().encode(process.env.JWT_SECRET);
};

export type BaseOperator = {
  driverId: string;
  identityId: string;
  orgId: string;
  tokenVersion: number;
  sessionId: string;
};

export async function signBaseToken(operator: BaseOperator): Promise<{ token: string; expiresAt: number }> {
  const expiresAt = Math.floor(Date.now() / 1000) + MAX_SECONDS;
  const token = await new SignJWT({
    purpose: "base",
    identity_id: operator.identityId,
    current_org_id: operator.orgId,
    token_version: operator.tokenVersion,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(operator.driverId)
    .setAudience(AUDIENCE)
    .setJti(operator.sessionId)
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .sign(secret());
  return { token, expiresAt };
}

/** 署名と形だけを確かめる。所属・権限・ログインの状態は requireBase で確かめる。 */
export async function verifyBaseToken(req: NextRequest): Promise<BaseOperator | null> {
  const header = req.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return null;
  const key = secret();
  try {
    const { payload } = await jwtVerify(header.slice(7), key, { algorithms: ["HS256"], audience: AUDIENCE });
    if (payload.purpose !== "base" || !payload.sub || !isUuid(payload.jti) || typeof payload.exp !== "number" ||
        typeof payload.identity_id !== "string" || !payload.identity_id ||
        typeof payload.current_org_id !== "string" || !payload.current_org_id ||
        typeof payload.token_version !== "number" || !Number.isSafeInteger(payload.token_version) || payload.token_version < 0) return null;
    return {
      driverId: payload.sub,
      identityId: payload.identity_id,
      orgId: payload.current_org_id,
      tokenVersion: payload.token_version,
      sessionId: payload.jti,
    };
  } catch {
    return null;
  }
}

export const baseError = (status: number, error: string, code: string) =>
  NextResponse.json({ error, code }, { status, headers: { "Cache-Control": "no-store" } });

export const baseSessionEnded = () => baseError(401, "ログインし直してください", "BASE_SESSION_ENDED");
export const baseForbidden = () => baseError(403, "Base を使う権限がありません。管理者に確認してください", "BASE_FORBIDDEN");
export const baseUnavailable = () => baseError(503, "確認できませんでした。時間をおいてもう一度お試しください", "BASE_UNAVAILABLE");

/** /api/base/* の入口。所属・権限・ログインの状態を毎回DBで確かめ、最終操作の時刻を進める。 */
export async function requireBase(req: NextRequest): Promise<BaseOperator | NextResponse> {
  const operator = await verifyBaseToken(req);
  if (!operator) return baseSessionEnded();
  try {
    const membership = await checkMembership(
      { ...operator, role: "DRIVER", companyCode: "" }, // 所属の照合に使わない値。結果はDBの値で置き換わる
      { pathname: req.nextUrl.pathname, method: req.method },
    );
    if (!("user" in membership)) {
      if (membership.status === 401) return baseSessionEnded();
      return membership.status === 403 ? baseError(403, membership.error, "BASE_FORBIDDEN") : baseUnavailable();
    }
    const capabilities = await resolveCapabilities(operator.driverId, membership.user.role);
    if (!capabilities.has("can_operate_base")) return baseForbidden();
    const { data: active, error } = await supabase.rpc("touch_base_session", {
      p_session: operator.sessionId, p_org: operator.orgId, p_driver: operator.driverId,
    });
    if (error || typeof active !== "boolean") return baseUnavailable();
    return active ? operator : baseSessionEnded();
  } catch {
    return baseUnavailable();
  }
}
