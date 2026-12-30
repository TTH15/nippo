import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const db = vi.hoisted(() => ({
  session: null as Record<string, unknown> | null,
  upsert: vi.fn(async (_rows: unknown, _options?: unknown) => ({ error: null })),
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
      upsert: db.upsert,
    }),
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
  db.upsert.mockClear();
  db.filters.length = 0;
});

const end = () => { db.session = { ...db.session, status: "closed", ended_at: new Date(Date.now() - 60_000).toISOString() }; };

describe("業務中だけの位置更新", () => {
  it("本人の業務中は複数の測位を保存する", async () => {
    const response = await post({ sessionId, positions: [point(), point()] });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tracking: true });
    expect(db.filters).toContainEqual(["vehicle_sessions", "org_id", "org-1"]);
    expect(db.filters).toContainEqual(["vehicle_sessions", "recorded_by", "driver-1"]);
    expect(db.upsert).toHaveBeenCalledOnce();
    const rows = db.upsert.mock.calls[0][0] as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ org_id: "org-1", vehicle_id: "vehicle-1", source: "gps", kind: "observation" });
  });

  it("業務が終わったら保存せず停止を返す", async () => {
    end();
    expect(await (await post({ sessionId, positions: [point()] })).json()).toEqual({ tracking: false });
    expect(db.upsert).not.toHaveBeenCalled();
    const check = await GET(new NextRequest(`http://localhost/api/work/location?sessionId=${sessionId}`));
    expect(await check.json()).toEqual({ tracking: false });
  });

  it("終了後に届いた分は、業務中の位置だけを保存する", async () => {
    end();
    const during = { ...point(), at: new Date(Date.now() - 600_000).toISOString() };
    expect(await (await post({ sessionId, positions: [during, point()] })).json()).toEqual({ tracking: false });
    const rows = db.upsert.mock.calls[0][0] as Array<Record<string, unknown>>;
    expect(rows.map(row => row.at)).toEqual([during.at]);
  });

  it("測位値が不正な場合と本人のセッションがない場合は記録しない", async () => {
    expect((await post({ sessionId, positions: [{ ...point(), lat: null }] })).status).toBe(400);
    db.session = null;
    expect((await post({ sessionId, positions: [point()] })).status).toBe(404);
    expect(db.upsert).not.toHaveBeenCalled();
  });
});
