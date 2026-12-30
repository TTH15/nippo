import { Alert, Linking, Platform } from "react-native";
import { uuid } from "expo";
import * as Network from "expo-network";
import * as SecureStore from "expo-secure-store";
import { Passkey, type PasskeyGetRequest } from "react-native-passkey";
import { BaseError } from "../model/types";
import type { BasePlatform } from "../platform";
import { createBaseClient } from "./api";
import { QrScanner, takePhoto, Viewfinder } from "./camera";
import { readPhoto, storage } from "./storage";
import { useSideShot } from "./useSideShot";

const DEVICE_KEY = "hakotora_base_device";
const client = createBaseClient({ baseUrl: (process.env.EXPO_PUBLIC_API_BASE_URL ?? "https://hakotora.jp").replace(/\/+$/, ""), readPhoto });

/** 端末ごとの番号。同じ端末で次の人が入ったら、前の人のログインを終わらせるために使う。 */
async function deviceId() {
  const saved = await SecureStore.getItemAsync(DEVICE_KEY);
  if (saved) return saved;
  const id = uuid.v4();
  await SecureStore.setItemAsync(DEVICE_KEY, id);
  return id;
}

let online = true;
const listeners = new Set<() => void>();
function setOnline(state: Network.NetworkState) {
  const next = state.isConnected !== false && state.isInternetReachable !== false;
  if (next === online) return;
  online = next;
  listeners.forEach(listener => listener());
}
void Network.getNetworkStateAsync().then(setOnline).catch(() => {});
Network.addNetworkStateListener(setOnline);

export const devicePlatform: BasePlatform = {
  api: client,
  storage,
  now: Date.now,
  newId: () => uuid.v4(),
  async signIn(resumeId) {
    const { options, challengeToken } = await client.loginOptions();
    let response;
    try { response = await Passkey.get(options as PasskeyGetRequest); }
    catch (e) {
      if (e && typeof e === "object" && "error" in e && e.error === "UserCancelled") return null;
      throw new BaseError("failed", "passkey");
    }
    return client.verify({ response, challengeToken, deviceId: await deviceId(), deviceName: Platform.OS === "ios" && Platform.isPad ? "iPad" : Platform.OS === "ios" ? "iPhone" : "Android", ...(resumeId ? { resumeDriverId: resumeId } : {}) });
  },
  signOut: () => client.end(),
  call(phone) {
    Linking.openURL(`tel:${phone.replace(/[^\d+]/g, "")}`).catch(() => Alert.alert("この端末では電話をかけられません", phone));
  },
  isOnline: () => online,
  subscribeOnline(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  Viewfinder, takePhoto, QrScanner, useSideShot,
};
