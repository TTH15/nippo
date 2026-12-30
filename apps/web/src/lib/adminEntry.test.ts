import { describe, expect, it } from "vitest";
import { canEnterAdmin } from "./capabilities";
import { grantsAdminEntry } from "./adminEntry";

describe("運営画面の入口", () => {
  it("Base の利用だけの人は入れない", () => {
    expect(grantsAdminEntry(["can_operate_base"])).toBe(false);
    expect(canEnterAdmin({ role: "DRIVER", capabilities: ["can_operate_base"] })).toBe(false);
    expect(canEnterAdmin({ role: "CUSTOM_BASE", capabilities: ["can_operate_base"] })).toBe(false);
  });
  it("運営の権限を1つでも持つ人は、Base の利用と合わせて持っていても入れる", () => {
    expect(canEnterAdmin({ role: "DRIVER", capabilities: ["can_operate_base", "can_view_shifts"] })).toBe(true);
    expect(canEnterAdmin({ role: "ACCOUNTING", capabilities: ["can_view_billing"] })).toBe(true);
  });
  it("権限なしは入れず、権限を持たない旧キャッシュの管理者は入れる", () => {
    expect(canEnterAdmin({ role: "DRIVER", capabilities: [] })).toBe(false);
    expect(canEnterAdmin(null)).toBe(false);
    expect(canEnterAdmin({ role: "ADMIN" })).toBe(true);
  });
});
