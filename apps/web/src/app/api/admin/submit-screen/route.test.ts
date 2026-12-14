// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
const m = vi.hoisted(() => ({ from: vi.fn(), permission: vi.fn(), load: vi.fn(), save: vi.fn(), queries: new Map<string, { select: ReturnType<typeof vi.fn>; eq: ReturnType<typeof vi.fn>; neq: ReturnType<typeof vi.fn> }>() }));
vi.mock("@/server/auth", () => ({ requirePermission: m.permission, isAuthError: (value: unknown) => value instanceof NextResponse }));
vi.mock("@/server/db/tenant", () => ({ resolveOrgId: async () => "own-org" }));
vi.mock("@/server/db/client", () => ({ supabase: { from: m.from } }));
vi.mock("@/server/carriers/orgCarriers", () => ({ loadOrgCarrierIds: async () => ["own-carrier"] }));
vi.mock("@/server/carriers/unitFields", () => ({ loadUnitFieldsForUnits: async () => [] }));
vi.mock("@/server/submitScreen/config", async loadOriginal => ({ ...await loadOriginal<typeof import("@/server/submitScreen/config")>(), loadSubmitScreenConfig: m.load, saveSubmitScreenConfig: m.save }));
import { GET, PUT } from "./route";
import { defaultSubmitScreenConfig } from "@/server/submitScreen/config";

beforeEach(() => {
  vi.clearAllMocks();
  m.queries.clear();
  m.permission.mockResolvedValue({ driverId: "own-user" });
  m.load.mockResolvedValue(defaultSubmitScreenConfig());
  m.save.mockResolvedValue(undefined);
  m.from.mockImplementation((table: string) => {
    const rows = table === "drivers" ? [
      { id: "first", name: "前原 翔", display_name: "前原", list_no: 5, status: "active" },
      { id: "ended", name: "前原 翔", display_name: "前原", list_no: 16, status: "inactive" },
    ] : [];
    const q = { neq: vi.fn(() => q), select: vi.fn(() => q), eq: vi.fn(() => q), order: vi.fn(() => q), in: vi.fn(() => q),
      then: (done: (value: { data: typeof rows }) => unknown) => Promise.resolve({ data: rows }).then(done) };
    m.queries.set(table, q);
    return q;
  });
});
it("自社の候補に番号と稼働状況を返し、終了した別IDも落とさない", async () => {
  const result = await GET(new NextRequest("http://localhost/api/admin/submit-screen?orgId=foreign"));
  expect(result.status).toBe(200);
  expect((await result.json()).drivers).toMatchObject([{ id: "first", list_no: 5, status: "active" }, { id: "ended", list_no: 16, status: "inactive" }]);
  expect(m.permission).toHaveBeenCalledWith(expect.anything(), "can_view_org_settings");
  expect(m.load).toHaveBeenCalledWith(expect.anything(), "own-org");
  expect(m.queries.get("drivers")?.select).toHaveBeenCalledWith("id, name, display_name, list_no, status");
  expect(m.queries.get("drivers")?.neq).toHaveBeenCalledWith("status", "rejected");
  expect(m.queries.get("drivers")?.eq.mock.calls).toEqual([["org_id", "own-org"], ["works_as_driver", true]]);
});
it("保存した順番と個別の対象ID、空配列の全員指定を維持する", async () => {
  const blocks = [
    { id: "ranking", type: "personal_ranking", enabled: true, label: "宅急便", metricFields: [{ unitId: "parcel", fieldKey: "completed" }], carrierIds: ["own-carrier"], targetDriverIds: ["first", "ended"] },
    { id: "reward", type: "today_reward", enabled: true },
    { id: "all", type: "personal_ranking", enabled: true, label: "全員", metricFields: [], carrierIds: [], targetDriverIds: [] },
  ];
  const result = await PUT(new NextRequest("http://localhost/api/admin/submit-screen", { method: "PUT", body: JSON.stringify({ blocks }) }));
  expect(result.status).toBe(200);
  expect(m.permission).toHaveBeenCalledWith(expect.anything(), "can_manage_submit_screen");
  expect(m.save).toHaveBeenCalledWith(expect.anything(), "own-org", expect.objectContaining({ blocks }));
});
it("権限がない要求では候補取得・保存を行わない", async () => {
  m.permission.mockResolvedValue(NextResponse.json({}, { status: 403 }));
  expect((await GET(new NextRequest("http://localhost/api/admin/submit-screen"))).status).toBe(403);
  expect((await PUT(new NextRequest("http://localhost/api/admin/submit-screen", { method: "PUT", body: "{}" }))).status).toBe(403);
  expect(m.from).not.toHaveBeenCalled();
  expect(m.load).not.toHaveBeenCalled();
  expect(m.save).not.toHaveBeenCalled();
});

it("DB保存失敗を成功扱いせず、内部エラーを画面へ漏らさない", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    m.save.mockRejectedValueOnce(new Error("private database error"));
    const result = await PUT(new NextRequest("http://localhost/api/admin/submit-screen", { method: "PUT", body: "{}" }));
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ error: "保存できませんでした。もう一度保存してください。" });
  } finally {
    log.mockRestore();
  }
});
