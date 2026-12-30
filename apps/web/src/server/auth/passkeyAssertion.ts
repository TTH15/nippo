import { supabase } from "@/server/db/client";
import {
  verifyAuthenticationResponse,
  verifyChallengeToken,
  consumeChallengeToken,
  byteaToPublicKey,
  rpConfig,
} from "./webauthn";

/**
 * パスキーの応答を確かめ、登録した人（identity）を返す。セッションの発行は呼び出し側で行う。
 * 用途の違うチャレンジは受け付けない（Web のログインと Base のログインを混ぜない）。
 */
export async function verifyPasskeyAssertion(
  response: Parameters<typeof verifyAuthenticationResponse>[0]["response"],
  challengeToken: string,
  purpose: "login" | "base_login",
): Promise<{ identityId: string } | { error: string; status: number }> {
  let challenge: string;
  try {
    const verifiedToken = await verifyChallengeToken(challengeToken, purpose);
    challenge = verifiedToken.challenge;
  } catch {
    return { error: "セッションの有効期限が切れました。もう一度お試しください", status: 401 };
  }

  const credentialId = typeof response?.id === "string" ? response.id : undefined;
  if (!credentialId) {
    return { error: "不正なリクエストです", status: 400 };
  }

  const { data: cred, error: credError } = await supabase
    .from("passkey_credentials")
    .select("id, identity_id, credential_id, public_key, counter")
    .eq("credential_id", credentialId)
    .maybeSingle();

  if (credError || !cred) {
    return { error: "登録されていないログイン端末です", status: 401 };
  }

  const { rpID, origin } = rpConfig();

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: cred.credential_id as string,
        publicKey: byteaToPublicKey(cred.public_key as string),
        counter: Number(cred.counter),
      },
    });
  } catch (err) {
    console.error("[Passkey] login verify error:", err);
    return { error: "かんたんログインを確認できませんでした", status: 401 };
  }

  if (!verification.verified) {
    return { error: "かんたんログインを確認できませんでした", status: 401 };
  }

  try {
    if (!await consumeChallengeToken(challengeToken, purpose)) {
      return { error: "認証をやり直してください。もう一度かんたんログインを使えます", status: 401 };
    }
  } catch {
    return { error: "認証を完了できませんでした。時間をおいてもう一度お試しください", status: 503 };
  }

  const { data: updatedCredential, error: updateError } = await supabase
    .from("passkey_credentials")
    .update({
      counter: verification.authenticationInfo.newCounter,
      last_used_at: new Date().toISOString(),
    })
    .eq("id", cred.id)
    .eq("counter", cred.counter)
    .select("id")
    .maybeSingle();
  if (updateError || !updatedCredential) {
    return { error: "認証を完了できませんでした。もう一度お試しください", status: 503 };
  }

  return { identityId: cred.identity_id as string };
}
