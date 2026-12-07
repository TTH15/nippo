type DayVehicleRow = {
  shift_date: string;
  driver_id: string | null;
  vehicle_id?: string | null;
  uses_external_vehicle?: boolean | null;
  external_vehicle_company?: string | null;
  external_vehicle_number?: string | null;
  vehicles?: unknown;
};

/** 未設定のコースは同日の唯一の配車を使う。複数の配車がある日は推測しない。保存行は変更しない。 */
export function resolveShiftDayVehicles<T extends DayVehicleRow>(rows: readonly T[]): T[] {
  const assignments = new Map<string, Map<string, T>>();
  const dayKey = (row: DayVehicleRow) => JSON.stringify([row.driver_id, row.shift_date]);
  for (const row of rows) {
    if (!row.driver_id || (!row.vehicle_id && !row.uses_external_vehicle)) continue;
    const key = dayKey(row);
    const vehicles = assignments.get(key) ?? new Map<string, T>();
    const vehicleKey = row.vehicle_id ? JSON.stringify(["fleet", row.vehicle_id])
      : JSON.stringify(["external", row.external_vehicle_company ?? "", row.external_vehicle_number ?? ""]);
    vehicles.set(vehicleKey, row);
    assignments.set(key, vehicles);
  }
  return rows.map(row => {
    if (!row.driver_id || row.vehicle_id || row.uses_external_vehicle) return row;
    const vehicles = assignments.get(dayKey(row));
    if (vehicles?.size !== 1) return row;
    const vehicle = vehicles.values().next().value!;
    return {
      ...row, vehicle_id: vehicle.vehicle_id ?? null,
      uses_external_vehicle: vehicle.uses_external_vehicle ?? false,
      external_vehicle_company: vehicle.external_vehicle_company ?? null,
      external_vehicle_number: vehicle.external_vehicle_number ?? null,
      ...("vehicles" in vehicle ? { vehicles: vehicle.vehicles } : {}),
    };
  });
}
