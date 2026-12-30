// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ purpose: "work", updates: [] as Record<string, unknown>[], inspection: vi.fn(async () => true), punch: vi.fn(async () => {}) }));
vi.mock("@/server/db/tenant", () => ({ requireTenant: async () => ({ orgId: "org", user: { driverId: "me" } }) }));
vi.mock("@/server/vehicles/positions", () => ({ recordPunchPosition: mock.punch }));
vi.mock("@/server/vehicleQr/photoCaptureTasks", () => ({ loadPhotoCaptureTasks: async () => [], validateStagePhotos: async () => null }));
vi.mock("@/server/vehicleQr/session", async original => ({ ...await original<typeof import("@/server/vehicleQr/session")>(), resolveScanTarget: async () => ({ ok: true, vehicleId: "car", method: "qr" }), saveInspection: mock.inspection }));
vi.mock("@/server/db/client", () => {
  const q: Record<string, unknown> = {};
  for (const m of ["from", "select", "eq"]) q[m] = () => q;
  q.update = (value: Record<string, unknown>) => { mock.updates.push(value); return q; };
  q.maybeSingle = q.single = async () => ({ data: { id: "s", vehicle_id: "car", purpose: mock.purpose, status: "open", start_odometer: null, ended_at: "2026-12-29T00:00:00Z" }, error: null });
  return { supabase: q };
});
import { POST } from "./route";

const angles = ["front", "right", "rear", "left"];
const post = (extra: Record<string, unknown> = {}, shots = angles) => POST(new NextRequest("http://localhost/api/work/check-out", {
  method: "POST", body: JSON.stringify({ token: "t", inspectionPhotos: shots.map(angle => ({ angle, path: `p/${angle}` })), ...extra }),
}));
beforeEach(() => { mock.purpose = "work"; mock.updates.length = 0; mock.inspection.mockClear(); mock.punch.mockClear(); });

it("点検写真を送っただけでは業務は終わらない", async () => {
  expect(await (await post()).json()).toMatchObject({ ok: true, awaitingParking: true });
  expect(mock.inspection).toHaveBeenCalledOnce();
  expect(mock.updates[0]).not.toHaveProperty("status");
  expect(mock.updates[0]).not.toHaveProperty("ended_at");
  expect(mock.punch).not.toHaveBeenCalled();
});
it("4方向がそろわなければ受けない", async () => {
  expect((await post({}, angles.slice(1))).status).toBe(409);
  expect(mock.inspection).not.toHaveBeenCalled(); expect(mock.updates).toEqual([]);
});
it("引き渡しと車両移動は、駐車なしで終わる", async () => {
  await post({ handedOver: true });
  mock.purpose = "move"; await post({}, []);
  expect(mock.updates).toEqual([expect.objectContaining({ status: "closed" }), expect.objectContaining({ status: "closed" })]);
});
