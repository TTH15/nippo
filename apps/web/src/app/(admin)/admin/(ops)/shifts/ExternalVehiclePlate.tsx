import { VehiclePlate } from "@/lib/components/VehiclePlate";
import { externalPlateData } from "@/lib/shiftExport/externalPlate";

export function ExternalVehiclePlate({ company, number, editing = false, compactMark = false }: { company?: string | null; number?: string | null; editing?: boolean; compactMark?: boolean }) {
  const plate = number ? externalPlateData(number) : null;
  if (compactMark) {
    const label = ["他社車両", company, number].filter(Boolean).join("　");
    return <span className="relative mt-1 block w-full" role="img" aria-label={label} title={label}>
      <span data-external-plate={number || undefined} data-export-plate="true" data-mobile-export-plate="true" className="block w-full">
        {plate ? <VehiclePlate vehicle={plate} compact glow={false} showDefaults={false} className="w-full !max-w-none pointer-events-none" /> :
          <span className="flex aspect-[2/1] items-center justify-center rounded-lg border-2 border-[#b8a038] bg-black px-1 text-sm font-bold text-[#e8d44d]">{number || "・・-・・"}</span>}
      </span>
      <span className="absolute -right-0.5 -top-1 rounded border border-white bg-amber-800 px-1 text-[10px] font-bold text-white">他</span>
    </span>;
  }
  return (
    <span className="inline-flex w-full min-w-0 flex-col gap-0.5 text-left">
      <span className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 leading-tight">
        <span aria-label="他社車両" className="shrink-0 rounded border border-amber-700 bg-amber-100 px-1 py-px text-[10px] font-bold text-amber-950">他社</span>
        {company && <span className="min-w-0 break-all text-[11px] font-semibold text-slate-800">{company}</span>}
      </span>
      {plate ? (
        <span role="img" aria-label={number ?? undefined} data-external-plate={number}
          data-export-plate="true" data-mobile-export-plate="true" className="block w-full">
          <VehiclePlate vehicle={plate} compact glow={false} showDefaults={false} className="w-full !max-w-none pointer-events-none" />
        </span>
      ) : number ? (
        <span className="break-all rounded border-2 border-[#b8a038] bg-black px-1 py-1 text-center text-sm font-bold text-[#e8d44d]">{number}</span>
      ) : editing ? (
        <span aria-hidden="true" className="flex aspect-[2/1] items-center justify-center rounded-lg border-2 border-[#b8a038] bg-black text-2xl font-bold tracking-wider text-[#e8d44d]">・・-・・</span>
      ) : null}
    </span>
  );
}
