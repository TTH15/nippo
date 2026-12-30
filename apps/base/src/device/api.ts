import { BaseError, type BaseErrorKind, type HandoffInput, type Operator } from "../model/types";
import type { BaseApi, QrResult } from "../platform";

// /api/base/* の呼び出し。端末の機能を使わないので、そのまま単体で検証できる。
type Options = { baseUrl: string; readPhoto(uri: string): Promise<string>; fetch?: typeof fetch };
const TIMEOUT_MS = 20_000, PHOTO_TIMEOUT_MS = 60_000;

const kinds: Record<string, BaseErrorKind> = {
  BASE_CONFLICT: "conflict", BASE_VEHICLE_STOPPED: "stopped", BASE_PHOTOS_MISSING: "photos", BASE_NOT_FOUND: "missing", BASE_DUPLICATE: "duplicate",
  BASE_SESSION_ENDED: "ended", BASE_FORBIDDEN: "forbidden", BASE_MEMBERSHIP: "forbidden", BASE_DIFFERENT_OPERATOR: "different", BASE_INVALID: "invalid",
};
const qrErrors: Record<string, "unknown" | "revoked" | "pending"> = { BASE_QR_UNKNOWN: "unknown", BASE_QR_REVOKED: "revoked", BASE_QR_PENDING: "pending" };

export type BaseClient = BaseApi & {
  loginOptions(): Promise<{ options: unknown; challengeToken: string }>;
  verify(body: { response: unknown; challengeToken: string; deviceId: string; deviceName: string; resumeDriverId?: string }): Promise<Operator>;
  end(): void;
};

export function createBaseClient({ baseUrl, readPhoto, fetch: request = fetch }: Options): BaseClient {
  // ログインはアプリを開いている間だけ持つ。閉じたら、次に開いた人がパスキーで入り直す
  let token: string | null = null;

  async function call<T>(path: string, body?: unknown, timeout = TIMEOUT_MS): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    let status: number, data: { code?: string } | null;
    try {
      const response = await request(`${baseUrl}/api/base/${path}`, {
        method: body === undefined ? "GET" : "POST", signal: controller.signal,
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      status = response.status;
      data = await response.json().catch(() => null);
    } catch {
      throw new BaseError("offline");
    } finally { clearTimeout(timer); }
    if (status >= 200 && status < 300 && data) return data as T;
    const code = data?.code ?? "";
    throw new BaseError(kinds[code] ?? "failed", code);
  }
  const vehicle = (id: string) => `vehicles/${encodeURIComponent(id)}`;

  return {
    load: () => call("snapshot"),
    records: (id, before) => call(`${vehicle(id)}${before ? `?before=${encodeURIComponent(before)}` : ""}`),
    async uploadPhoto(uri) {
      let base64: string;
      // 端末から写真が消えていたら、待っても送れない
      try { base64 = await readPhoto(uri); } catch { throw new BaseError("photos"); }
      return (await call<{ path: string }>("photos", { base64, mime: "image/jpeg" }, PHOTO_TIMEOUT_MS)).path;
    },
    async record(input: HandoffInput) {
      await call("handoffs", { ...input, photos: input.photos.map(({ angle, path, mark }) => ({ angle, path, mark })) });
    },
    async resolveQr(qr): Promise<QrResult> {
      try { return await call<{ vehicleId: string }>("vehicles/resolve", { qr }); }
      catch (e) {
        const error = e instanceof BaseError ? qrErrors[e.message] : undefined;
        if (error) return { error };
        throw e;
      }
    },
    async addKey(id, label) { await call(`${vehicle(id)}/keys`, { label }); },
    async retireKey(id, keyId) { await call(`${vehicle(id)}/keys`, { retire: keyId }); },
    async closeDamage(id, damage, as) { await call(`${vehicle(id)}/damages`, { damage, as }); },
    loginOptions: () => call("auth/options", {}),
    async verify(body) {
      const result = await call<{ token: string; operator: Operator }>("auth/verify", body);
      token = result.token;
      return result.operator;
    },
    end() {
      if (!token) return;
      // 届かなくても、サーバー側で30分後に切れる
      void call("auth/end", { reason: "switched" }).catch(() => {});
      token = null;
    },
  };
}
