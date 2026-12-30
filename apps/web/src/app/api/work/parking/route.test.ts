// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ started: Date.now() - 8 * 3600_000, session: {} as Record<string, unknown>, parked: null as unknown, inspection: { id: "i" } as unknown, updates: [] as unknown[][],
  save: vi.fn(async (..._args: unknown[]) => ({ saved: true, positionId: "p", snap: { placeName: "伏見車庫" } })) }));
vi.mock("@/server/db/tenant", () => ({ requireTenant: async () => ({ orgId: "org", user: { driverId: "me" } }) }));
vi.mock("@/server/storage/scope", () => ({ isStoredPathInScope: () => true }));
vi.mock("@/server/vehicleQr/postInspection", () => ({ findPostInspection: async () => mock.inspection }));
vi.mock("@/server/vehicleQr/photoCaptureTasks", () => ({ loadPhotoCaptureTasks: async () => [], validateStagePhotos: async () => null }));
vi.mock("@/server/reports/parking", async original => ({ ...await original<typeof import("@/server/reports/parking")>(), saveParkingReport: mock.save }));
vi.mock("@/server/db/client", () => {
  const query = (table: string) => {
    const data = () => table === "vehicle_sessions" ? mock.session : table === "vehicle_positions" ? mock.parked : null;
    const q: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve({ data: data(), error: null }).then(done) };
    for (const m of ["select", "eq", "in", "order", "maybeSingle"]) q[m] = () => q;
    q.update = (value: unknown) => { mock.updates.push([table, value]); return q; };
    return q;
  };
  return { supabase: { from: query, storage: { from: () => ({ info: async () => ({ data: {}, error: null }) }) } } };
});
import { POST } from "./route";

const post = (extra: Record<string, unknown>, fixAt = new Date(Date.now() - 3600_000).toISOString()) => POST(new NextRequest("http://localhost/api/work/parking", {
  method: "POST", body: JSON.stringify({ sessionId: "00000000-0000-4000-8000-000000000001", odometerPhotoPath: "m", coords: { lat: 35, lng: 135, accuracyM: 20, fixAt }, ...extra }),
}));
const saved = () => mock.save.mock.calls[0][1] as { detectedBy: string; coords: { fixAt: string }; at: string };
const closed = () => mock.updates.filter(([table]) => table === "vehicle_sessions").map(([, value]) => value);
beforeEach(() => {
  mock.save.mockClear(); mock.updates.length = 0; mock.parked = null; mock.inspection = { id: "i" };
  mock.session = { id: "s", vehicle_id: "car", purpose: "work", status: "open", started_at: new Date(mock.started).toISOString(), ended_at: null };
});

it("稼働中に止まった位置は stop として、停車した時刻ごと保存する", async () => {
  const fixAt = new Date(Date.now() - 3600_000).toISOString();
  expect((await post({ detectedBy: "stop" }, fixAt)).status).toBe(200);
  expect(saved()).toMatchObject({ detectedBy: "stop", coords: { fixAt } });
  // 記録した時刻は今のまま。あとから届いた移動中の位置に負けないようにする
  expect(Date.now() - Date.parse(saved().at)).toBeLessThan(60_000);
});
it("従来の送信は現在地として扱う", async () => { expect((await post({})).status).toBe(200); expect(saved().detectedBy).toBe("session_end"); });
it("前の稼働で止まった位置や、時刻のない位置は受けない", async () => {
  expect((await post({ detectedBy: "stop" }, new Date(mock.started - 60_000).toISOString())).status).toBe(400);
  expect((await post({ detectedBy: "stop" }, "")).status).toBe(400);
  expect(mock.save).not.toHaveBeenCalled();
});
it("駐車を記録すると同じ時刻で業務が終わる", async () => {
  expect((await post({})).status).toBe(200);
  expect(closed()).toEqual([expect.objectContaining({ status: "closed", ended_at: saved().at, end_lat: 35, end_gps_status: "captured" })]);
});
it("駐車を保存できなければ業務は終わらない", async () => {
  mock.save.mockResolvedValueOnce({ saved: false, positionId: null, snap: null } as never);
  expect((await post({})).status).toBe(503);
  mock.save.mockRejectedValueOnce(new Error("x"));
  expect((await post({})).status).toBe(500);
  expect(closed()).toEqual([]);
});
it("場所がない、点検写真がまだのときは終われない", async () => {
  expect((await post({ coords: null })).status).toBe(400);
  mock.inspection = null;
  expect((await post({})).status).toBe(409);
  expect(mock.save).not.toHaveBeenCalled(); expect(closed()).toEqual([]);
});
it("現在地を取れないときは、選んだ登録車庫で終われる", async () => {
  expect((await post({ coords: null, placeId: "g", gpsStatus: "denied" })).status).toBe(200);
  expect(saved()).toMatchObject({ placeId: "g", coords: null, detectedBy: null });
  expect(closed()).toEqual([expect.objectContaining({ status: "closed", end_lat: null, end_gps_status: "denied" })]);
});
it("終わった業務への再送は、記録済みなら成功、なければ断る", async () => {
  mock.session = { ...mock.session, status: "closed" };
  expect((await post({})).status).toBe(409);
  mock.parked = { place_name: "伏見車庫" };
  expect(await (await post({})).json()).toEqual({ parkingSaved: true, parkingPlaceName: "伏見車庫" });
  expect(mock.save).not.toHaveBeenCalled();
});
