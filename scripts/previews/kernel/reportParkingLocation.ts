import type { DeviceFix, MapPoint } from "../../../apps/web/src/lib/map/reportParkingLocation";
export { usableParkingFix, validParkingPoint } from "../../../apps/web/src/lib/map/reportParkingLocation";
export const getParkingFix = async (): Promise<DeviceFix | null> => {
  const scenario = new URL(location.href).searchParams.get("scenario");
  if (scenario === "parking-denied" || scenario === "parking-map-error") return null;
  const point: MapPoint = scenario === "parking-far" ? { lat: 34.7, lng: 135.5 } : { lat: 34.7855, lng: 135.4709 };
  return { ...point, accuracyM: 8, timestamp: Date.now() };
};
