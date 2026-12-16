import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { errors, type Adapter, type AdapterPayload } from "oidc-provider";
import { supabase } from "@/server/db/client";
import { mcpConfig } from "./config";

const TABLE = "mcp_oauth_records";
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export function sealRecord(key: Buffer, context: string, value: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export function openRecord<T>(key: Buffer, context: string, sealed: string): T {
  const raw = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12)).setAAD(Buffer.from(context));
  decipher.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8")) as T;
}

/**
 * oidc-provider の保存先。DBを読めてもトークンを使えないよう、IDはハッシュ、本文は暗号化する。
 * DBエラーは「見つからない」に変換せず、そのまま失敗させる。
 */
export class OAuthRecordStore implements Adapter {
  constructor(private readonly model: string) {}

  private context(hash: string) { return `${this.model}:${hash}`; }

  async upsert(id: string, payload: AdapterPayload, expiresIn: number) {
    const hash = sha256(id);
    const expiresAt = expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null;
    const { error } = await supabase.from(TABLE).upsert({
      model: this.model,
      id_hash: hash,
      uid_hash: payload.uid ? sha256(payload.uid) : null,
      grant_id: this.model === "Grant" ? id : payload.grantId ?? null,
      payload: sealRecord(mcpConfig().encryptionKey, this.context(hash), payload),
      expires_at: expiresAt,
    }, { onConflict: "model,id_hash" });
    if (error) throw error;
  }

  private async read(column: "id_hash" | "uid_hash", value: string): Promise<AdapterPayload | undefined> {
    const { data, error } = await supabase.from(TABLE).select("id_hash, payload, consumed_at, expires_at")
      .eq("model", this.model).eq(column, sha256(value)).maybeSingle();
    if (error) throw error;
    if (!data || (data.expires_at && Date.parse(data.expires_at) <= Date.now())) return undefined;
    const payload = openRecord<AdapterPayload>(mcpConfig().encryptionKey, this.context(data.id_hash), data.payload);
    return data.consumed_at ? { ...payload, consumed: Math.floor(Date.parse(data.consumed_at) / 1000) } : payload;
  }

  find(id: string) { return this.read("id_hash", id); }
  findByUid(uid: string) { return this.read("uid_hash", uid); }
  /** 機器コードでの認可は使わない。 */
  async findByUserCode() { return undefined; }

  /** 同時に2回使われても、成功するのは先に更新した1回だけ。 */
  async consume(id: string) {
    const { data, error } = await supabase.from(TABLE).update({ consumed_at: new Date().toISOString() })
      .eq("model", this.model).eq("id_hash", sha256(id)).is("consumed_at", null).select("id_hash");
    if (error) throw error;
    if (data?.length !== 1) throw new errors.InvalidGrant("already consumed");
  }

  async destroy(id: string) {
    // 許可そのものの破棄は、接続の解除と全トークンの削除を同時に確定する。
    const { error } = this.model === "Grant"
      ? await supabase.rpc("mcp_revoke_grant", { p_grant_id: id })
      : await supabase.from(TABLE).delete().eq("model", this.model).eq("id_hash", sha256(id));
    if (error) throw error;
  }

  async revokeByGrantId(grantId: string) {
    const { error } = await supabase.from(TABLE).delete().eq("model", this.model).eq("grant_id", grantId);
    if (error) throw error;
  }
}
