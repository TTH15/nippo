import { beforeEach, expect, it, vi } from "vitest";

const { mock, storage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const storage = { getItem: async (k: string) => store.get(k) ?? null, setItem: async (k: string, v: string) => { store.set(k, v); }, removeItem: async (k: string) => { store.delete(k); } };
  return { storage, mock: {
  store, running: false, tracking: true, online: true,
  sent: [] as { sessionId: string; positions: { at: string }[] }[], task: null as unknown as (event: unknown) => Promise<void>, clearParking: vi.fn(async () => {}),
} }; });
vi.mock("@react-native-async-storage/async-storage", () => ({ default: storage }));
vi.mock("expo-secure-store", () => ({ getItemAsync: storage.getItem, setItemAsync: storage.setItem, deleteItemAsync: storage.removeItem }));
vi.mock("expo-task-manager", () => ({ defineTask: (_name: string, run: typeof mock.task) => { mock.task = run; } }));
vi.mock("expo-location", () => {
  const granted = async () => ({ granted: true });
  return { Accuracy: { Balanced: 3 }, requestForegroundPermissionsAsync: granted, getForegroundPermissionsAsync: granted, requestBackgroundPermissionsAsync: granted, getBackgroundPermissionsAsync: granted,
    hasStartedLocationUpdatesAsync: async () => mock.running, startLocationUpdatesAsync: async () => { mock.running = true; }, stopLocationUpdatesAsync: async () => { mock.running = false; } };
});
vi.mock("../src/parkingNotice", () => ({ askParkingNotice: async () => {}, clearParking: mock.clearParking, trackParking: async () => {}, watchParking: async () => {} }));
import { activeTrackingSessionId, reconcileVehicleTracking, startVehicleTracking } from "../src/backgroundVehicleLocation";

const fix = () => mock.task({ data: { locations: [{ timestamp: Date.now(), coords: { latitude: 35, longitude: 135, accuracy: 10 } }] }, error: null });
beforeEach(() => {
  Object.assign(mock, { running: false, tracking: true, online: true }); mock.sent.length = 0; mock.store.clear(); mock.store.set("nippo_token", "t"); mock.clearParking.mockClear();
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
    if (!mock.online) throw new Error("offline");
    if (url.endsWith("/api/work/location")) { mock.sent.push(JSON.parse(init!.body!)); return Response.json({ tracking: mock.tracking }); }
    return Response.json({ places: [] });
  });
});

it("業務中は位置を送り、業務が終わると測位も控えも残らない", async () => {
  await startVehicleTracking("s"); await fix();
  expect(mock.running).toBe(true); expect(mock.sent).toHaveLength(1);
  await reconcileVehicleTracking(null);
  expect(mock.running).toBe(false); expect(await activeTrackingSessionId()).toBeNull(); expect(mock.clearParking).toHaveBeenCalled();
  await fix(); expect(mock.sent).toHaveLength(1);
});
it("業務の終わりに圏外でも、測位は止まる", async () => {
  await startVehicleTracking("s"); mock.online = false; await fix();
  await reconcileVehicleTracking(null);
  expect(mock.running).toBe(false); expect(await activeTrackingSessionId()).toBeNull();
});
it("終わる前にたまった位置は、止めるときに送る", async () => {
  await startVehicleTracking("s"); mock.online = false; await fix(); mock.online = true;
  await reconcileVehicleTracking(null);
  expect(mock.sent).toEqual([expect.objectContaining({ sessionId: "s", positions: [expect.any(Object)] })]);
});
it("ほかの端末や運営側で終わったときは、次の送信で止まる", async () => {
  await startVehicleTracking("s"); mock.tracking = false; await fix();
  expect(mock.running).toBe(false); expect(await activeTrackingSessionId()).toBeNull();
});
