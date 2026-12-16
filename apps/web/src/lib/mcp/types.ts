export type McpConnectionRow = {
  id: string; clientName: string; memberName: string; own: boolean; scopes: string[];
  connectedAt: string | null; lastUsedAt: string | null; expiresAt: string;
};
export type McpConnectionsView = { available: false } | {
  available: true; enabled: boolean; canManage: boolean; url: string; connections: McpConnectionRow[];
};
export type McpApprovalView = {
  clientName: string; clientHost: string; organizationName: string; enabled: boolean; days: number;
  scopes: { scope: string; label: string; available: boolean }[];
};
