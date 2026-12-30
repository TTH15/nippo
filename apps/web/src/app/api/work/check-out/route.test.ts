// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ purpose: "work", status: "open", target: { ok: true, vehicleId: "car", method: "qr" } as Record<string, unknown>, punch: vi.fn(async () => {}),
  rpc: vi.fn(async (_name: string, args: { p_input: { close: boolean } }) => ({ data: { id: "s", status: args.p_input.close ? "closed" : "open", ended_at: "2026-12-29T00:00:00Z" }, error: null as unknown })) }));
vi.mock("@/server/db/tenant", () => ({ requireTenant: async () => ({ orgId: "org", user: { driverId: "me" } }) }));
vi.mock("@/server/vehicles/positions", () => ({ recordPunchPosition: mock.punch }));
vi.mock("@/server/vehicleQr/photoCaptureTasks", () => ({ loadPhotoCaptureTasks: async () => [], validateStagePhotos: async () => null }));
vi.mock("@/server/vehicleQr/session", async original => ({ ...await original<typeof import("@/server/vehicleQr/session")>(), resolveScanTarget: async () => mock.target }));
vi.mock("@/server/db/client", () => {
  const q: Record<string, unknown> = { rpc: mock.rpc };
  for (const m of ["from", "select", "eq"]) q[m] = () => q;
  q.maybeSingle = async () => ({ data: { id: "s", vehicle_id: "car", purpose: mock.purpose, status: mock.status, start_odometer: null }, error: null });
  return { supabase: q };
});
import { POST } from "./route";

const angles = ["front", "right", "rear", "left"];
const post = (extra: Record<string, unknown> = {}, shots = angles) => POST(new NextRequest("http://localhost/api/work/check-out", {
  method: "POST", body: JSON.stringify({ token: "t", sessionId: "s", inspectionPhotos: shots.map(angle => ({ angle, path: `p/${angle}` })), ...extra }),
}));
beforeEach(() => { mock.purpose = "work"; mock.status = "open"; mock.target = { ok: true, vehicleId: "car", method: "qr" }; mock.rpc.mockClear(); mock.punch.mockClear(); });

it("点検写真を送っただけでは業務は終わらない", async () => {
  expect(await (await post()).json()).toMatchObject({ ok: true, awaitingParking: true });
  expect(mock.rpc.mock.calls).toEqual([["record_work_end_inspection", expect.objectContaining({ p_org: "org", p_driver: "me", p_input: expect.objectContaining({ close: false, method: "qr" }) })]]);
  expect(mock.punch).not.toHaveBeenCalled();
});
it("4方向がそろわなければ受けない", async () => {
  expect((await post({}, angles.slice(1))).status).toBe(409);
  expect(mock.rpc).not.toHaveBeenCalled();
});
it("引き渡しと車両移動は、駐車なしで終わる", async () => {
  const handed = await (await post({ handedOver: true })).json();
  expect(handed).toMatchObject({ ok: true, session: { status: "closed" } }); expect(handed).not.toHaveProperty("awaitingParking");
  mock.purpose = "move"; await post({}, []);
  expect(mock.rpc.mock.calls.map(call => call[1].p_input.close)).toEqual([true, true]);
});
it("自分が乗っている車は、貸与日を過ぎても終えられる。ほかの車では終えられない", async () => {
  mock.target = { ok: false, code: "not_authorized", vehicleId: "car", method: "qr" };
  expect(await (await post()).json()).toMatchObject({ ok: true });
  mock.rpc.mockClear();
  for (const target of [{ ok: false, code: "not_authorized", vehicleId: "other" }, { ok: true, code: "ok", vehicleId: "other" }, { ok: false, code: "unknown", vehicleId: null }]) {
    mock.target = { method: "qr", ...target }; expect(await (await post()).json()).toMatchObject({ ok: false });
  }
  expect(mock.rpc).not.toHaveBeenCalled();
});
it("終わった業務への送り直しは、何も書かずに成功を返す", async () => {
  mock.status = "closed";
  expect(await (await post({ handedOver: true })).json()).toMatchObject({ ok: true, session: { status: "closed" } });
  expect(mock.rpc).not.toHaveBeenCalled(); expect(mock.punch).not.toHaveBeenCalled();
});
