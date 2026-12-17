// 連携の許可画面から運営ログインへ移ったとき、ログイン後に同じ許可画面へ戻すための控え。
const KEY = "nippo_mcp_connect_uid";
const MAX_AGE_MS = 10 * 60_000;
export const isInteractionId = (value: unknown): value is string => typeof value === "string" && /^[\w-]{20,64}$/.test(value);
export const connectPath = (uid: string) => `/mcp-connect?uid=${encodeURIComponent(uid)}`;

export function rememberConnect(uid: string) {
  if (!isInteractionId(uid)) return;
  try { window.sessionStorage.setItem(KEY, JSON.stringify({ uid, at: Date.now() })); } catch { /* 控えられない端末では連携先から開き直す */ }
}

/** 一度だけ取り出す。外部から指定された遷移先は受け付けない。 */
export function takeConnectPath(): string | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    const saved = JSON.parse(raw ?? "null") as { uid?: unknown; at?: unknown } | null;
    if (!saved || !isInteractionId(saved.uid) || typeof saved.at !== "number") return null;
    const age = Date.now() - saved.at;
    return age >= 0 && age < MAX_AGE_MS ? connectPath(saved.uid) : null;
  } catch { return null; }
}
