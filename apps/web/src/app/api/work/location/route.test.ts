import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const db = vi.hoisted(() => ({
  session: null as Record<string, unknown> | null,
  rpc: vi.fn(async (_name: string, _args: { p_points: unknown[] }): Promise<{ data: boolean | null; error: unknown }> => ({ data: true, error: null })),
  filters: [] as Array<[string, string, unknown]>,
}));

vi.mock("@/server/db/tenant", () => ({
  requireTenant: vi.fn(async () => ({ orgId: "org-1", user: { driverId: "driver-1" } })),
}));
vi.mock("@/server/db/client", () => ({
  supabase: {
    from: (table: string) => ({
      select() { return this; },
      eq(column: string, value: unknown) { db.filters.push([table, column, value]); return this; },
      async maybeSingle() { return { data: db.session, error: null }; },
    }),
    rpc: db.rpc,
  },
}));

import { GET, POST } from "./route";

const sessionId = "00000000-0000-4000-8000-000000000001";
const point = () => ({ lat: 34.78, lng: 135.47, accuracyM: 12, at: new Date().toISOString() });
const post = (body: unknown) => POST(new NextRequest("http://localhost/api/work/location", {
  method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
}));

beforeEach(() => {
  db.session = { id: sessionId, vehicle_id: "vehicle-1", purpose: "work", status: "open", started_at: new Date(Date.now() - 3600_000).toISOString(), ended_at: null };
  db.rpc.mockClear();
  db.filters.length = 0;
});

describe("業務中だけの位置更新", () => {
  it("本人の業務として、確認と保存を1回で行う", async () => {
    const response = await post({ sessionId, positions: [point(), point()] });
    expect(await response.json()).toEqual({ tracking: true });
    expect(db.rpc).toHaveBeenCalledOnce();
    expect(db.rpc.mock.calls[0]).toEqual(["record_work_locations", { p_org: "org-1", p_driver: "driver-1", p_session: sessionId, p_points: [expect.any(Object), expect.any(Object)] }]);
  });
  it("業務が終わっていたら停止を、本人の業務がなければ404を返す", async () => {
    db.rpc.mockResolvedValueOnce({ data: false, error: null });
    expect(await (await post({ sessionId, positions: [point()] })).json()).toEqual({ tracking: false });
    db.rpc.mockResolvedValueOnce({ data: null, error: null });
    expect((await post({ sessionId, positions: [point()] })).status).toBe(404);
    db.rpc.mockResolvedValueOnce({ data: null, error: {} });
    expect((await post({ sessionId, positions: [point()] })).status).toBe(500);
    db.session = { ...db.session, status: "closed" };
    const check = await GET(new NextRequest(`http://localhost/api/work/location?sessionId=${sessionId}`));
    expect(await check.json()).toEqual({ tracking: false });
    expect(db.filters).toContainEqual(["vehicle_sessions", "recorded_by", "driver-1"]);
  });
  it("測位値が不正なら記録しない", async () => {
    expect((await post({ sessionId, positions: [{ ...point(), lat: null }] })).status).toBe(400);
    expect(db.rpc).not.toHaveBeenCalled();
  });
});
