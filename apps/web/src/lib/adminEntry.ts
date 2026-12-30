// Web の運営画面とは別のアプリ（ハコ虎 Base）だけで使う権限。
// これしか持たない人を運営画面へ入れない。サーバーの運営トークン発行と画面の入口判定で共用する。
const OUTSIDE_ADMIN: ReadonlySet<string> = new Set(["can_operate_base"]);

/** Web の運営画面で使う権限を1つでも持つか。 */
export function grantsAdminEntry(capabilities: Iterable<string>): boolean {
  for (const capability of capabilities) if (!OUTSIDE_ADMIN.has(capability)) return true;
  return false;
}
