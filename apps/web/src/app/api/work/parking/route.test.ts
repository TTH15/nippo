// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ started: Date.now() - 8 * 3600_000, session: {} as Record<string, unknown>, parked: null as unknown, inspection: { id: "i" } as unknown,
  tables: [] as string[], rpc: vi.fn(async (..._args: unknown[]): Promise<{ data: unknown; error: unknown }> => ({ data: { place_name: "伏見車庫" }, error: null })) }));
vi.mock("@/server/db/tenant", () => ({ requireTenant: async () => ({ orgId: "org", user: { driverId: "me" } }) }));
vi.mock("@/server/storage/scope", () => ({ isStoredPathInScope: () => true }));
vi.mock("@/server/vehicleQr/postInspection", () => ({ findPostInspection: async () => mock.inspection }));
vi.mock("@/server/vehicleQr/photoCaptureTasks", () => ({ loadPhotoCaptureTasks: async () => [], validateStagePhotos: async () => null }));
vi.mock("@/server/db/client", () => {
  const query = (table: string) => {
    mock.tables.push(table);
    const data = () => table === "vehicle_sessions" ? mock.session : table === "vehicle_positions" ? mock.parked
      : table === "map_places" ? { id: "g", name: "伏見車庫", lat: 34.9, lng: 135.7, allow_parking: true } : null;
    const q: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve({ data: table === "map_places" && !q.single ? [] : data(), error: null }).then(done) };
    for (const m of ["select", "eq", "in", "not", "order"]) q[m] = () => q;
    q.maybeSingle = () => { q.single = true; return q; };
    return q;
  };
  return { supabase: { from: query, rpc: mock.rpc, storage: { from: () => ({ info: async () => ({ data: {}, error: null }) }) } } };
});
import { POST } from "./route";

const post = (extra: Record<string, unknown>, fixAt = new Date(Date.now() - 3600_000).toISOString()) => POST(new NextRequest("http://localhost/api/work/parking", {
  method: "POST", body: JSON.stringify({ sessionId: "00000000-0000-4000-8000-000000000001", odometerPhotoPath: "m", coords: { lat: 35, lng: 135, accuracyM: 20, fixAt }, ...extra }),
}));
const saved = () => (mock.rpc.mock.calls[0][1] as { p_input: Record<string, unknown> }).p_input;
const endedAt = () => Date.parse(saved().confirmed_at as string);
beforeEach(() => {
  mock.rpc.mockClear(); mock.tables.length = 0; mock.parked = null; mock.inspection = { id: "i" };
  mock.session = { id: "s", vehicle_id: "car", purpose: "work", status: "open", started_at: new Date(mock.started).toISOString() };
});

it("写真・駐車・終了を、本人の業務として1回で保存する", async () => {
  expect(await (await post({ detectedBy: "stop" })).json()).toEqual({ parkingSaved: true, parkingPlaceName: "伏見車庫" });
  expect(mock.rpc).toHaveBeenCalledOnce();
  expect(mock.rpc.mock.calls[0]).toEqual(["finish_work_session", expect.objectContaining({ p_org: "org", p_driver: "me", p_inspection: "i" })]);
  expect(saved()).toMatchObject({ detected_by: "stop", lat: 35, end_lat: 35, gps_status: "captured", meter_path: "m" });
  // 借りた車でも終えられるよう、車両の持ち主では断らない
  expect(mock.tables).not.toContain("vehicles");
});
it("従来の送信は現在地として扱い、終わった時刻は受けた時刻にする", async () => {
  expect((await post({})).status).toBe(200);
  expect(saved().detected_by).toBe("session_end");
  expect(Date.now() - endedAt()).toBeLessThan(60_000);
});
it("終わった時刻は本人が確定した時刻。開始前や未来の時刻は使わない", async () => {
  const confirmedAt = new Date(Date.now() - 1800_000).toISOString();
  await post({ confirmedAt }); expect(saved().confirmed_at).toBe(confirmedAt);
  for (const bad of [mock.started - 60_000, Date.now() + 3600_000]) {
    mock.rpc.mockClear(); await post({ confirmedAt: new Date(bad).toISOString() });
    expect(Math.abs(Date.now() - endedAt())).toBeLessThan(60_000);
  }
});
it("前の稼働で止まった位置や、時刻のない位置は受けない", async () => {
  expect((await post({ detectedBy: "stop" }, new Date(mock.started - 60_000).toISOString())).status).toBe(400);
  expect((await post({ detectedBy: "stop" }, "")).status).toBe(400);
  expect(mock.rpc).not.toHaveBeenCalled();
});
it("保存できなければ失敗を返す", async () => {
  mock.rpc.mockResolvedValueOnce({ data: null, error: { code: "XX000" } });
  expect((await post({})).status).toBe(500);
});
it("場所がない、点検写真がまだのときは終われない", async () => {
  expect((await post({ coords: null })).status).toBe(400);
  mock.inspection = null;
  expect((await post({})).status).toBe(409);
  expect(mock.rpc).not.toHaveBeenCalled();
});
it("現在地を取れないときは、登録車庫か場所の名前で終われる", async () => {
  expect((await post({ coords: null, placeId: "g", gpsStatus: "denied" })).status).toBe(200);
  expect(saved()).toMatchObject({ place_id: "g", place_name: "伏見車庫", end_lat: null, gps_status: "denied" });
  mock.rpc.mockClear();
  expect((await post({ coords: null, placeName: "駅前の駐車場", gpsStatus: "denied" })).status).toBe(200);
  expect(saved()).toMatchObject({ place_id: null, place_name: "駅前の駐車場", lat: null });
});
it("終わった業務への再送は、最初の記録を返して書き換えない", async () => {
  mock.session = { ...mock.session, status: "closed" };
  mock.parked = { place_name: "伏見車庫" };
  expect(await (await post({})).json()).toEqual({ parkingSaved: true, parkingPlaceName: "伏見車庫" });
  expect(mock.rpc).not.toHaveBeenCalled();
  mock.parked = null; mock.rpc.mockResolvedValueOnce({ data: null, error: { code: "WSE09" } });
  expect((await post({})).status).toBe(409);
});
