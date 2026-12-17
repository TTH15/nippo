// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectPath, isInteractionId, rememberConnect, takeConnectPath } from "./connectReturn";
import { grantableScopes } from "./scopes";

const uid = "abcdefghij0123456789_";

describe("外部連携の範囲", () => {
  it("求められた範囲と本人の権限の両方にあるものだけを渡せる", () => {
    expect(grantableScopes(["shifts:read", "vehicles:read", "bank:read"], new Set(["can_view_shifts"]))).toEqual(["shifts:read"]);
    expect(grantableScopes([], new Set(["can_view_shifts"]))).toEqual([]);
    expect(grantableScopes(["toString"], new Set(["can_view_shifts"]))).toEqual([]);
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
