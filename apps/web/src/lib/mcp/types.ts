import type { Entity } from "@/lib/entity";

export type McpConnectionRow = { id: string; clientName: string; memberName: string; own: boolean };
/** 会社のルール。body は文のまま、人・コース・車両だけを部品で描く。 */
export type McpRuleRow = { id: string; version: number; body: Entity[]; must: boolean; validUntil: string | null; updatedAt: string; memberName: string };
export type McpConnectionsView = { available: false } | {
  available: true; enabled: boolean; canManage: boolean; url: string; connections: McpConnectionRow[]; rules: McpRuleRow[]; canManageRules: boolean;
};
export type McpApprovalView = {
  clientName: string; clientHost: string; organizationName: string; enabled: boolean; days: number;
  scopes: { scope: string; label: string; write: boolean; available: boolean }[];
};
