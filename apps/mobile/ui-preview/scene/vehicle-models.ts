import profiles from "./assets/vehicle-profiles.json";
import { vehicleFiles } from "./vehicle-files";

// 車種の追加: source/<id>.placement.json を置き、build-mobile-vehicle.py → prepare-mobile-scene.mjs を実行する。一覧は自動で増える。
export type VehicleModelId = keyof typeof vehicleFiles;
export const VEHICLE_MODEL_IDS = Object.keys(vehicleFiles) as VehicleModelId[];
export const DEFAULT_VEHICLE_MODEL: VehicleModelId = "every-da17v";
export const vehicleLabel = (id: VehicleModelId) => profiles[id].label;
export const vehicleModel = (id: VehicleModelId) => ({ id, ...profiles[id], ...vehicleFiles[id]() });
// 対向車は自車と別の型式にする。同じメーカーが並ぶため、一覧の半分先を使う。
export const oncomingModel = (id: VehicleModelId) => vehicleModel(VEHICLE_MODEL_IDS[(VEHICLE_MODEL_IDS.indexOf(id) + Math.ceil(VEHICLE_MODEL_IDS.length / 2)) % VEHICLE_MODEL_IDS.length]);
