// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectPath, isInteractionId, rememberConnect, takeConnectPath } from "./connectReturn";
import { parseRuleText, plainRuleText } from "./ruleText";
import { grantableScopes, toggleScope } from "./scopes";

const uid = "abcdefghij0123456789_";

describe("外部連携の範囲", () => {
  it("求められた範囲と本人の権限の両方にあるものだけを渡せる", () => {
    expect(grantableScopes(["shifts:read", "vehicles:read", "bank:read"], new Set(["can_view_shifts"]))).toEqual(["shifts:read"]);
    expect(grantableScopes([], new Set(["can_view_shifts"]))).toEqual([]);
    expect(grantableScopes(["toString"], new Set(["can_view_shifts"]))).toEqual([]);
  });
});

describe("変更の範囲", () => {
  it("編集権限と、今の状態を見る範囲の両方がそろったときだけ渡せる", () => {
    const all = new Set(["can_view_shifts", "can_manage_shifts", "can_dispatch"]);
    expect(grantableScopes(["shifts:read", "shifts:write", "dispatch:write"], all)).toEqual(["shifts:read", "shifts:write", "dispatch:write"]);
    expect(grantableScopes(["shifts:write", "dispatch:write"], all)).toEqual([]);
    expect(grantableScopes(["shifts:read", "shifts:write"], new Set(["can_view_shifts"]))).toEqual(["shifts:read"]);
    expect(grantableScopes(["shifts:read", "shifts:write"], new Set(["can_manage_shifts"]))).toEqual([]);
  });
  it("変更を選ぶと閲覧も選び、閲覧を外すと変更も外す", () => {
    expect(toggleScope([], "shifts:write", true)).toEqual(["shifts:read", "shifts:write"]);
    expect(toggleScope(["shifts:read", "vehicles:read", "shifts:write", "dispatch:write"], "shifts:read", false)).toEqual(["vehicles:read"]);
  });
});

describe("ルールの文", () => {
  it("人・コース・車両の印を取り出し、ほかの文はそのまま残す", () => {
    const uuid = "00000000-0000-4000-8000-000000000001";
    const body = `[山田](driver:${uuid})は[EC](course:${uuid})に入れない`;
    expect(parseRuleText(body)).toEqual([{ type: "driver", text: "山田", id: uuid }, { type: "text", text: "は" }, { type: "course", text: "EC", id: uuid }, { type: "text", text: "に入れない" }]);
    expect(plainRuleText(body)).toBe("山田はECに入れない");
    expect(parseRuleText(`[EC](group:${uuid})`)).toEqual([{ type: "group", text: "EC", id: uuid }]);
    for (const plain of ["土曜は2人で回す", "[外部](https://example.invalid)", "[山田](driver:abc)"]) expect(parseRuleText(plain)).toEqual([{ type: "text", text: plain }]);
  });
});

describe("ログイン後の戻り先", () => {
  beforeEach(() => window.sessionStorage.clear());
  afterEach(() => vi.useRealTimers());

  it("控えは一度だけ使える", () => {
    rememberConnect(uid);
    expect(takeConnectPath()).toBe(connectPath(uid));
    expect(takeConnectPath()).toBeNull();
  });
  it("10分を過ぎた控えは使わない", () => {
    vi.useFakeTimers();
    rememberConnect(uid);
    vi.advanceTimersByTime(10 * 60_000);
    expect(takeConnectPath()).toBeNull();
  });
  it("URLや壊れた値を戻り先にしない", () => {
    for (const bad of ["https://evil.example/aaaaaaaaaaaa", "../../admin/aaaaaaaaaaaaaaa", "short"]) {
      expect(isInteractionId(bad)).toBe(false);
      rememberConnect(bad);
      expect(takeConnectPath()).toBeNull();
      window.sessionStorage.setItem("nippo_mcp_connect_uid", JSON.stringify({ uid: bad, at: Date.now() }));
      expect(takeConnectPath()).toBeNull();
    }
    window.sessionStorage.setItem("nippo_mcp_connect_uid", "{");
    expect(takeConnectPath()).toBeNull();
  });
});
