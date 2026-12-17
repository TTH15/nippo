import type { PreviewFixture } from "@/lib/preview/fixtureStore";
import type { Entity } from "@/lib/components/EntityLabel";
import { MCP_SCOPE_NAMES, MCP_SCOPES } from "@/lib/mcp/scopes";
import type { McpApprovalView, McpChangeRow, McpConnectionRow, McpConnectionsView, McpRuleRow } from "@/lib/mcp/types";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const reauth = (path: string, state: { verified: boolean }) => {
  if (path === "/api/auth/reauth/options") return { options: {}, challengeToken: "preview-reauth" };
  if (path === "/api/auth/reauth/verify") { state.verified = true; return { reauthToken: "preview-reauth-proof" }; }
  return undefined;
};
const reauthState = (verified: boolean) => ({ recent: verified, canUseSms: true, hasPasskey: true, phoneMasked: "下4桁 0000" });

const row = (n: number, own: boolean, longName = false): McpConnectionRow => ({
  id: id(n), clientName: longName ? "とても長い名前の架空AIアシスタント業務連携アプリケーション" : n % 2 ? "Claude" : "ChatGPT",
  memberName: longName ? "架空長名前のとても長い氏名の担当者" : own ? "架空 管理" : `架空 担当${n}`, own,
  scopes: (n % 3 ? Object.values(MCP_SCOPES) : [MCP_SCOPES["shifts:read"]]).map(scope => ({ label: scope.short, write: scope.write })),
  connectedAt: "2026-12-10T01:00:00Z", lastUsedAt: n % 4 ? "2026-12-15T23:30:00Z" : null, expiresAt: "2027-03-10T01:00:00Z",
});

const face = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" fill="#bfdbfe"/><circle cx="24" cy="19" r="9" fill="#92400e"/><circle cx="24" cy="21" r="7.5" fill="#fcd9b6"/><path d="M6 48a18 16 0 0 1 36 0" fill="#1e3a5f"/></svg>')}`;
const person = (name: string): Entity => ({ type: "driver", name, photoUrl: name === "架空 花子" ? face : name === "架空 次郎" ? "data:image/png;base64,broken" : null });
const course = (name: string, color: string): Entity => ({ type: "course", name, color });
const plate = (n: number): Entity => ({ type: "vehicle", plate: { id: id(600 + n), number_prefix: "大阪", number_class: "480", number_hiragana: "り", number_numeric: String(n), plate_color: "black" } });
const text = (value: string): Entity => ({ type: "text", text: value });
const longPerson = person("架空長名前のとても長い氏名の担当者");
const longCourse = course("とても長い名前の架空中央配送センター第二コース", "#2563eb");

const change = (n: number, longName = false): McpChangeRow => ({
  id: id(900 + n), at: n < 4 ? "2026-12-16T02:15:00Z" : "2026-12-15T09:40:00Z", memberName: longName ? "架空長名前のとても長い氏名の担当者" : "架空 管理", clientName: n < 4 ? "Claude" : "ChatGPT",
  date: `2026-12-${18 + Math.floor(n / 3) % 10}`, course: longName ? longCourse : [course("中央コース", "#2563eb"), course("北コース", "#f59e0b")][n % 2], frame: n % 3 === 2 ? "必要人数" : `枠${n % 3 + 1}`,
  before: [longName ? longPerson : n % 2 ? { type: "slot" as const, of: "driver" as const, text: "担当なし", dashed: true } : person("架空 一郎"), { type: "slot" as const, of: "vehicle" as const, text: "車両なし", dashed: true }, text("2人")][n % 3], after: [person("架空 花子"), plate(1201), text("3人")][n % 3],
});

const rule = (n: number, longName = false): McpRuleRow => {
  const [who, where] = longName ? [longPerson, longCourse] : [person("架空 一郎"), course("北コース", "#f59e0b")];
  const only = [person("架空 花子"), ...(n % 4 ? [] : [person("架空 次郎")])];
  return {
    id: id(700 + n), version: 1, must: n % 4 < 2, validUntil: n % 4 === 2 ? "2026-12-31" : null,
    history: [
      ...(n % 4 ? [] : [{ id: id(800 + n), kind: "updated" as const, at: "2026-12-16T02:15:00Z", memberName: longName ? "架空長名前のとても長い氏名の担当者" : "架空 担当2", clientName: "ChatGPT" }]),
      { id: id(750 + n), kind: "created" as const, at: "2026-12-10T00:30:00Z", memberName: "架空 管理", clientName: "Claude" },
    ],
    body: [[who, text("は"), where, text("に入れない")], [plate(2143), text("は"), ...only, text("だけが使う")], [text("年末は"), where, text("を先に埋める")], [text("土曜は2人で回す")]][n % 4],
    check: [{ kind: "driver_not_on_course" as const, subjects: [who], targets: [where] }, { kind: "vehicle_only_for" as const, subjects: [plate(2143)], targets: only }, null, null][n % 4],
  };
};

export const externalConnectionsFixture: PreviewFixture<{ enabled: boolean; verified: boolean; rows: McpConnectionRow[]; rules: McpRuleRow[] }> = {
  id: "external-connections", title: "外部連携", pathname: "/admin/external-connections",
  scenarios: {
    normal: { label: "接続あり" }, empty: { label: "接続なし" }, disabled: { label: "会社で無効", description: "有効にするには本人確認が必要" },
    unavailable: { label: "公開前" }, "long-name": { label: "長い名前" }, large: { label: "多数" }, "save-error": { label: "解除・削除失敗" },
  },
  createState: ({ scenario }) => ({
    enabled: scenario !== "disabled", verified: false,
    rules: scenario === "empty" || scenario === "disabled" ? [] : Array.from({ length: scenario === "large" ? 40 : 4 }, (_, i) => rule(i, scenario === "long-name")),
    rows: scenario === "empty" || scenario === "disabled" ? [] : Array.from({ length: scenario === "large" ? 40 : 3 }, (_, i) => row(i + 1, i === 0, scenario === "long-name")),
  }),
  read: (state, { path }, { scenario, role }) => {
    if (path === "/api/auth/reauth") return reauthState(state.verified);
    if (path === "/api/admin/badges") return { dailyUnread: 0, otherUnread: 0 };
    if (path !== "/api/admin/mcp/connections") return undefined;
    if (scenario === "unavailable") return { available: false } satisfies McpConnectionsView;
    const canManage = role === "admin";
    return { available: true, enabled: state.enabled, canManage, url: "https://example.invalid/api/mcp", connections: canManage ? state.rows : state.rows.filter(item => item.own),
      rules: state.rules, canManageRules: canManage,
      changes: scenario === "empty" || scenario === "disabled" ? [] : Array.from({ length: scenario === "large" ? 50 : 6 }, (_, i) => change(i, scenario === "long-name")) } satisfies McpConnectionsView;
  },
  write: (state, { path, method, params, body }, { scenario }) => {
    if (path === "/api/admin/mcp/rules" && scenario !== "save-error") { state.rules = state.rules.filter(item => item.id !== params.get("id")); return { ok: true }; }
    if (!path.startsWith("/api/admin/mcp/")) return reauth(path, state);
    if (scenario === "save-error") throw new Error("外部連携を確認できませんでした。時間をおいてもう一度お試しください");
    if (method === "PUT") { state.enabled = body.enabled === true; if (!state.enabled) state.rows = []; }
    if (method === "DELETE") state.rows = state.rows.filter(item => item.id !== params.get("id"));
    return { ok: true };
  },
};

export const mcpConnectFixture: PreviewFixture<{ verified: boolean }> = {
  id: "mcp-connect", title: "AIアプリとの連携の許可", pathname: "/mcp-connect",
  scenarios: {
    normal: { label: "許可" }, "needs-reauth": { label: "本人確認あり" }, partial: { label: "権限が一部だけ" },
    disabled: { label: "会社で無効" }, expired: { label: "時間切れ" }, "long-name": { label: "長い名前" },
  },
  createState: ({ scenario }) => ({ verified: scenario !== "needs-reauth" }),
  read: (state, { path }, { scenario }) => {
    if (path === "/api/auth/reauth") return reauthState(state.verified);
    if (!path.endsWith("/details")) return undefined;
    if (scenario === "expired") throw new Error("接続の有効時間が過ぎました。連携元のアプリから、もう一度接続してください");
    return {
      clientName: scenario === "long-name" ? "とても長い名前の架空AIアシスタント業務連携アプリケーション" : "Claude", clientHost: "claude.ai",
      organizationName: scenario === "long-name" ? "架空運送ホールディングス関西統括配送株式会社" : "架空運送", enabled: scenario !== "disabled", days: 90,
      scopes: MCP_SCOPE_NAMES.map(scope => ({ scope, label: MCP_SCOPES[scope].label, write: MCP_SCOPES[scope].write, available: scenario !== "partial" || scope === "shifts:read" })),
    } satisfies McpApprovalView;
  },
  write: (state, { path }) => path.endsWith("/approve") ? { location: "approved" } : path.endsWith("/deny") ? { location: "denied" } : reauth(path, state),
};
