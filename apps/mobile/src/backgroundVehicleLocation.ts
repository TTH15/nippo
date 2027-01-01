import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
import * as TaskManager from "expo-task-manager";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { ParkingPlace } from "./parkingCandidate";
import { askParkingNotice, clearParking, trackParking, watchParking } from "./parkingNotice";
import { clearWorkDisplay } from "./workDisplay";

const TASK_NAME = "hakotora-vehicle-location";
const SESSION_KEY = "hakotora_tracking_session";
const TOKEN_KEY = "nippo_token";
const QUEUE_KEY = "hakotora_vehicle_location_queue";
const API_BASE = (process.env.EXPO_PUBLIC_API_BASE_URL ?? "https://hakotora.jp").replace(/\/+$/, "");
type QueuedFix = { lat: number; lng: number; accuracyM: number; at: string };
type PendingQueue = { sessionId: string; fixes: QueuedFix[] };
let queueWork = Promise.resolve();

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const next = queueWork.then(operation, operation);
  queueWork = next.then(() => {}, () => {});
  return next;
}

async function readQueue(sessionId: string): Promise<QueuedFix[]> {
  const raw = await AsyncStorage.getItem(QUEUE_KEY);
  if (!raw) return [];
  try {
    const queue = JSON.parse(raw) as PendingQueue;
    return queue.sessionId === sessionId && Array.isArray(queue.fixes) ? queue.fixes : [];
  } catch { return []; }
}

async function writeQueue(sessionId: string, fixes: QueuedFix[]) {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify({ sessionId, fixes: fixes.slice(-1000) }));
}

export async function activeTrackingSessionId(): Promise<string | null> {
  return SecureStore.getItemAsync(SESSION_KEY);
}

async function stopNativeTracking() {
  if (await Location.hasStartedLocationUpdatesAsync(TASK_NAME)) {
    await Location.stopLocationUpdatesAsync(TASK_NAME);
  }
}

/** 業務を終える操作の間だけ測位を止める。終われなければ reconcileVehicleTracking で再開する。 */
export async function pauseVehicleTracking() {
  await stopNativeTracking().catch(() => {});
}

export async function stopVehicleTracking() {
  await SecureStore.deleteItemAsync(SESSION_KEY).catch(() => {});
  await stopNativeTracking().catch(() => {});
  await serialize(() => AsyncStorage.removeItem(QUEUE_KEY)).catch(() => {});
  await clearParking().catch(() => {});
  await clearWorkDisplay().catch(() => {});
}

/** 駐車の候補に使う登録車庫。読めなくても稼働と位置の記録は止めない。 */
async function loadParkingPlaces(): Promise<ParkingPlace[] | null> {
  const token = await SecureStore.getItemAsync(TOKEN_KEY);
  if (!token) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(`${API_BASE}/api/reports/parking-places`, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
    if (!response.ok) return null;
    const { places } = await response.json() as { places?: ParkingPlace[] };
    return places?.map(({ id, name, lat, lng, shape, radius_m }) => ({ id, name, lat, lng, shape, radius_m })) ?? null;
  } catch { return null; } finally { clearTimeout(timeout); }
}
async function prepareParking(sessionId: string) {
  await watchParking(sessionId, null);
  const places = await loadParkingPlaces();
  if (places && await activeTrackingSessionId() === sessionId) await watchParking(sessionId, places);
}

async function sendLocation(sessionId: string, positions: QueuedFix[]): Promise<boolean | null> {
  const token = await SecureStore.getItemAsync(TOKEN_KEY);
  if (!token) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api/work/location`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, positions }),
      signal: controller.signal,
    });
  } finally { clearTimeout(timeout); }
  if (response.status === 401 || response.status === 403 || response.status === 404) return false;
  if (!response.ok) return null;
  const data = await response.json() as { tracking?: boolean };
  return data.tracking !== false;
}

export async function flushQueuedVehicleLocations(): Promise<boolean | null> {
  const sessionId = await activeTrackingSessionId();
  if (!sessionId) return false;
  return serialize(async () => {
    const queued = await readQueue(sessionId);
    if (queued.length === 0) return true;
    const tracking = await sendLocation(sessionId, queued.slice(0, 500));
    if (tracking === true) await writeQueue(sessionId, queued.slice(500));
    return tracking;
  });
}

export async function drainQueuedVehicleLocations() {
  for (let batch = 0; batch < 2; batch += 1) {
    const result = await flushQueuedVehicleLocations();
    if (result !== true) return;
  }
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(TASK_NAME, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  const sessionId = await activeTrackingSessionId();
  if (!sessionId) { await stopNativeTracking(); return; }
  const positions = data.locations
    .filter((position) => position.coords.accuracy != null && position.coords.accuracy >= 0 && position.coords.accuracy <= 200)
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((position) => ({ lat: position.coords.latitude, lng: position.coords.longitude, accuracyM: position.coords.accuracy!, at: new Date(position.timestamp).toISOString() }));
  // 通知や候補の失敗で、位置の送信を止めない
  await trackParking(sessionId, positions).catch(() => {});
  try {
    await serialize(async () => {
      const queued = await readQueue(sessionId);
      await writeQueue(sessionId, [...queued, ...positions]);
    });
    const tracking = await flushQueuedVehicleLocations();
    if (tracking === false) await stopVehicleTracking();
  } catch {
    // 位置は端末の待機列に残し、次の測位または起動時に再送する。
  }
});

async function ensureNativeTracking(requestPermission: boolean): Promise<boolean> {
  const foreground = requestPermission
    ? await Location.requestForegroundPermissionsAsync()
    : await Location.getForegroundPermissionsAsync();
  if (!foreground.granted) return false;
  const background = requestPermission
    ? await Location.requestBackgroundPermissionsAsync()
    : await Location.getBackgroundPermissionsAsync();
  if (!background.granted) return false;
  if (!await Location.hasStartedLocationUpdatesAsync(TASK_NAME)) {
    await Location.startLocationUpdatesAsync(TASK_NAME, {
      accuracy: Location.Accuracy.Balanced,
      timeInterval: 15_000,
      distanceInterval: 30,
      deferredUpdatesInterval: 15_000,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: "車両の位置を共有中",
        notificationBody: "駐車を記録して業務を終えると止まります",
      },
    });
  }
  return true;
}

export async function startVehicleTracking(sessionId: string): Promise<boolean> {
  try {
    if (await activeTrackingSessionId() !== sessionId) await AsyncStorage.removeItem(QUEUE_KEY);
    await SecureStore.setItemAsync(SESSION_KEY, sessionId);
    const started = await ensureNativeTracking(true);
    // 位置情報を断った人にも、駐車の記録忘れは知らせる
    await askParkingNotice().catch(() => {});
    if (started) void prepareParking(sessionId).catch(() => {});
    return started;
  } catch { return false; }
}

/** サーバーの業務の状態に端末を合わせる。業務中でなければ、通信の成否を待たずに測位を止める。 */
export async function reconcileVehicleTracking(openSessionId: string | null) {
  if (!openSessionId) {
    await stopNativeTracking().catch(() => {});
    await drainQueuedVehicleLocations().catch(() => {});
    await stopVehicleTracking();
    return;
  }
  if (await activeTrackingSessionId() !== openSessionId) {
    await AsyncStorage.removeItem(QUEUE_KEY);
    await SecureStore.setItemAsync(SESSION_KEY, openSessionId);
  }
  try {
    const flushed = await flushQueuedVehicleLocations();
    if (flushed === false) { await stopVehicleTracking(); return; }
    if (await activeTrackingSessionId() !== openSessionId) return;
    if (await ensureNativeTracking(false)) void prepareParking(openSessionId).catch(() => {});
  } catch {
    // ネットワーク障害では追跡を止めず、次回起動・測位時に照合する。
  }
}
