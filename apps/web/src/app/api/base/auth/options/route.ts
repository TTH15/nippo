import { NextResponse } from "next/server";
import { generateAuthenticationOptions, createChallengeToken, rpConfig } from "@/server/auth/webauthn";

export const dynamic = "force-dynamic";

// POST: Baseのパスキー確認を開始する
export async function POST() {
  const options = await generateAuthenticationOptions({ rpID: rpConfig().rpID, userVerification: "required" });
  const challengeToken = await createChallengeToken({ challenge: options.challenge, purpose: "base_login" });
  return NextResponse.json({ options, challengeToken }, { headers: { "Cache-Control": "no-store" } });
}
