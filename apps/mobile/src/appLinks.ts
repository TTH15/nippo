import { Linking } from "react-native";

// ロック画面の表示とウィジェットから開く先。画面を開くだけで、業務の終了や送信はしない。
export type AppLink = { to: "home" } | { to: "shifts" } | { to: "finish"; sessionId: string };
export const finishLink = (sessionId: string) => `hakotora://finish/${encodeURIComponent(sessionId)}`;
export function parseAppLink(url: string | null | undefined): AppLink | null {
  const match = /^hakotora:\/\/(home|shifts|finish)(?:\/([\w-]{1,64}))?\/?$/.exec(url ?? "");
  if (!match) return null;
  if (match[1] === "finish") return match[2] ? { to: "finish", sessionId: match[2] } : null;
  return match[2] ? null : { to: match[1] as "home" | "shifts" };
}

// 起動直後や生体ロック中は受け取る画面がまだないので、最後の1件を預かる。
let pending: AppLink | null = null;
let listener: ((link: AppLink) => void) | null = null;
const receive = (url: string | null | undefined) => {
  const link = parseAppLink(url);
  if (!link) return;
  if (listener) listener(link); else pending = link;
};
/** index.ts から一度だけ呼ぶ。 */
export function watchAppLinks() {
  Linking.addEventListener("url", event => receive(event.url));
  void Linking.getInitialURL().then(receive).catch(() => {});
}
export function onAppLink(next: (link: AppLink) => void): () => void {
  listener = next;
  if (pending) { const link = pending; pending = null; next(link); }
  return () => { if (listener === next) listener = null; };
}
