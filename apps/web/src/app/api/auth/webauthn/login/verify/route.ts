import { freshStrongAuth } from "@/server/auth/recentAuth";
import { clearAdminRenewCookie, setAdminRenewCookie, signAdminRenew } from "@/server/auth/adminRenew";
import { NextRequest, NextResponse } from "next/server";
import { verifyPasskeyAssertion } from "@/server/auth/passkeyAssertion";
import {
  resolveActiveDriverByIdentity,
  describeIdentityLoginFailure,
  issueDriverSession,
  issueAdminSession,
} from "@/server/identity";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { response, challengeToken } = body ?? {};
    if (!response || typeof challengeToken !== "string") {
      return NextResponse.json({ error: "不正なリクエストです" }, { status: 400 });
    }

    const assertion = await verifyPasskeyAssertion(response, challengeToken, "login");
    if ("error" in assertion) return NextResponse.json({ error: assertion.error }, { status: assertion.status });

    const resolved = await resolveActiveDriverByIdentity(assertion.identityId);
    if ("error" in resolved) {
      // Passkey 自体は検証できているのに membership 側で弾かれた状態。
      // 招待リンク経由の人は PIN を持たないので「PINでログインして」は案内にならない。
      const failure = await describeIdentityLoginFailure(assertion.identityId, resolved.error);
      return NextResponse.json({ error: failure.error }, { status: failure.status });
    }

    const strongAuth = freshStrongAuth("passkey");
    const session = await issueDriverSession(resolved.driver, strongAuth);
    const adminToken = await issueAdminSession(resolved.driver, session.sessionId, strongAuth);
    const result = NextResponse.json({ ...session, adminToken }, { headers: { "Cache-Control": "no-store" } });
    if (adminToken && resolved.driver.identity_id && resolved.driver.org_id) {
      const renewal = await signAdminRenew({
        driverId: resolved.driver.id,
        identityId: resolved.driver.identity_id,
        orgId: resolved.driver.org_id,
        tokenVersion: resolved.driver.token_version,
        sessionId: session.sessionId,
      });
      setAdminRenewCookie(result, renewal);
    } else {
      clearAdminRenewCookie(result);
    }
    return result;
  } catch (err) {
    console.error("[Passkey] login error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
