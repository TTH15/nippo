import type { Entity } from "@/lib/components/EntityLabel";

export type McpConnectionRow = {
  id: string; clientName: string; memberName: string; own: boolean; scopes: { label: string; write: boolean }[];
  connectedAt: string | null; lastUsedAt: string | null; expiresAt: string;
};
/** AIアプリからの変更の履歴。 */
export type McpChangeRow = { id: string; at: string; memberName: string; clientName: string; date: string; course: Entity; frame: string; before: Entity; after: Entity };
/** 会社のルール。check は保存時に自動で確かめる内容（subjects は入れない人・専用の車、targets は相手）。 */
export type McpRuleRow = {
  id: string; version: number; body: Entity[]; must: boolean; validUntil: string | null;
  /** 新しい順。直近10件。 */
  history: { id: string; kind: "created" | "updated"; at: string; memberName: string; clientName: string }[];
  check: { kind: "driver_not_on_course" | "vehicle_only_for"; subjects: Entity[]; targets: Entity[] } | null;
};
export type McpConnectionsView = { available: false } | {
  available: true; enabled: boolean; canManage: boolean; url: string; connections: McpConnectionRow[]; changes: McpChangeRow[]; rules: McpRuleRow[]; canManageRules: boolean;
};
export type McpApprovalView = {
  clientName: string; clientHost: string; organizationName: string; enabled: boolean; days: number;
  scopes: { scope: string; label: string; write: boolean; available: boolean }[];
};
