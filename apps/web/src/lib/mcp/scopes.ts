import type { Capability } from "@/server/auth/capabilities";

/** 外部AIへ委任できる範囲。ここに無い操作は、本人が権限を持っていても連携先からは行えない。 */
export const MCP_SCOPES = {
  "shifts:read": { label: "シフト・希望休・必要人数を見る", capability: "can_view_shifts" },
  "vehicles:read": { label: "車両の空き状況を見る", capability: "can_view_vehicles" },
} as const satisfies Record<string, { label: string; capability: Capability }>;

export type McpScope = keyof typeof MCP_SCOPES;
export const MCP_SCOPE_NAMES = Object.keys(MCP_SCOPES) as McpScope[];
export const isMcpScope = (value: string): value is McpScope => Object.hasOwn(MCP_SCOPES, value);

/** 連携先が求めた範囲のうち、本人がいま持つ権限で渡せるもの。 */
export function grantableScopes(requested: Iterable<string>, capabilities: ReadonlySet<string>): McpScope[] {
  const wanted = new Set(requested);
  return MCP_SCOPE_NAMES.filter(scope => wanted.has(scope) && capabilities.has(MCP_SCOPES[scope].capability));
}
