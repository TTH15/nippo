export type McpConnectionRow = {
  id: string; clientName: string; memberName: string; own: boolean; scopes: string[];
  connectedAt: string | null; lastUsedAt: string | null; expiresAt: string;
};
/** AIアプリからの変更の履歴。 */
export type McpChangeRow = { id: string; at: string; memberName: string; clientName: string; target: string; detail: string };
export type McpConnectionsView = { available: false } | {
  available: true; enabled: boolean; canManage: boolean; url: string; connections: McpConnectionRow[]; changes: McpChangeRow[];
};
export type McpApprovalView = {
  clientName: string; clientHost: string; organizationName: string; enabled: boolean; days: number;
  scopes: { scope: string; label: string; write: boolean; available: boolean }[];
};
