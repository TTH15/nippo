import type { Capability } from "@/server/auth/capabilities";

/** short は、見る・変更を見出しで分けた一覧に並べる短い名前。 */
type ScopeDefinition = { label: string; short: string; capability: Capability; write: boolean; requires?: string };

/**
 * 外部AIへ委任できる範囲。ここに無い操作は、本人が権限を持っていても連携先からは行えない。
 * requires は一緒に許可が必要な範囲。今の状態を読めないまま変更させない。
 */
export const MCP_SCOPES = {
  "shifts:read": { label: "シフト・希望休・必要人数を見る", short: "シフト", capability: "can_view_shifts", write: false },
  "vehicles:read": { label: "車両の空き状況を見る", short: "車両", capability: "can_view_vehicles", write: false },
  "shifts:write": { label: "シフト・必要人数を変更する", short: "シフト", capability: "can_manage_shifts", write: true, requires: "shifts:read" },
  "dispatch:write": { label: "配車を変更する（車両の空き状況も見る）", short: "配車", capability: "can_dispatch", write: true, requires: "shifts:read" },
  "rules:write": { label: "会社のルールを保存・変更する", short: "会社のルール", capability: "can_manage_shifts", write: true, requires: "shifts:read" },
} as const satisfies Record<string, ScopeDefinition>;

export type McpScope = keyof typeof MCP_SCOPES;
export const MCP_SCOPE_NAMES = Object.keys(MCP_SCOPES) as McpScope[];
export const isMcpScope = (value: string): value is McpScope => Object.hasOwn(MCP_SCOPES, value);
export const requiredScope = (scope: string): string | undefined => isMcpScope(scope) ? (MCP_SCOPES[scope] as ScopeDefinition).requires : undefined;

/** 連携先が求めた範囲のうち、本人がいま持つ権限で渡せるもの。 */
export function grantableScopes(requested: Iterable<string>, capabilities: ReadonlySet<string>): McpScope[] {
  const wanted = new Set(requested);
  const held = MCP_SCOPE_NAMES.filter(scope => wanted.has(scope) && capabilities.has(MCP_SCOPES[scope].capability));
  return held.filter(scope => { const needed = requiredScope(scope); return !needed || (held as string[]).includes(needed); });
}

/** 許可画面での選択。変更を選べば必要な閲覧も選び、閲覧を外せば変更も外す。 */
export function toggleScope(chosen: string[], scope: string, next: boolean): string[] {
  if (!next) return chosen.filter(item => item !== scope && requiredScope(item) !== scope);
  const needed = requiredScope(scope);
  return [...new Set([...chosen, ...(needed ? [needed] : []), scope])];
}
