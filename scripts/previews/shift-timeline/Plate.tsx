import { externalPlateData } from "@/lib/shiftExport/externalPlate";
import { VehiclePlate } from "@/lib/components/VehiclePlate";
import { ExternalVehiclePlate } from "@/app/(admin)/admin/(ops)/shifts/ExternalVehiclePlate";
import type { Vehicle } from "./model";

export function Plate({ car, overview = false }: { car: Vehicle; overview?: boolean }) {
  if (car.company && !overview) return <ExternalVehiclePlate company={car.company} number={car.number} />;
  const p = externalPlateData(car.number);
  const label = car.company ? `他社車両　${car.company}　${car.number}` : car.number;
  return <span className="tl-plate" role="img" aria-label={label} title={label} data-external-plate={car.number} data-export-plate="true">
    {p ? <VehiclePlate vehicle={p} compact glow={false} showDefaults={false} className="w-full !max-w-none" /> : car.number}
    {car.company && <span className="tl-company-mark" aria-hidden="true">他</span>}
  </span>;
}
