"use client";

import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faUser } from "@fortawesome/free-solid-svg-icons";
import { plateText, type Entity } from "@/lib/entity";
import { CourseChip } from "./CourseChip";
import { VehiclePlate } from "./VehiclePlate";

/** 写真は名簿を見られる人にだけAPIが渡す。無いとき・期限切れで読めないときは人アイコン。 */
export function PersonChip({ name, photoUrl }: { name: string; photoUrl?: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const photo = photoUrl && photoUrl !== failedUrl ? photoUrl : null;
  return <span title={name} className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-slate-300 bg-white py-0.5 pl-0.5 pr-2.5 text-xs font-semibold leading-snug text-slate-800">
    {photo
      // eslint-disable-next-line @next/next/no-img-element -- 短時間だけ有効な署名URL
      ? <img src={photo} alt="" onError={() => setFailedUrl(photo)} className="size-6 shrink-0 rounded-full object-cover" />
      : <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[10px] text-slate-400"><FontAwesomeIcon icon={faUser} aria-hidden="true" /></span>}
    <span className="truncate">{name}</span>
  </span>;
}

/** 人は丸いチップ、コースは登録色のチップ、区分は白い枠、車両はナンバープレート。ハコ虎全体で同じ形にする。 */
export function EntityLabel({ entity }: { entity: Entity }) {
  if (entity.type === "driver") return <PersonChip name={entity.name} photoUrl={entity.photoUrl} />;
  if (entity.type === "course") return <span title={entity.name} className="inline-flex min-w-0 max-w-full"><CourseChip name={entity.name} color={entity.color} truncate /></span>;
  if (entity.type === "group") return <span title={entity.name} className="min-w-0 max-w-full truncate rounded border border-slate-400 bg-white px-2 py-0.5 text-xs font-semibold leading-snug text-slate-700">{entity.name}</span>;
  if (entity.type === "vehicle") return <span role="img" aria-label={plateText(entity.plate)} className="inline-block w-[76px] shrink-0"><VehiclePlate vehicle={entity.plate} compact glow={false} showDefaults={false} className="w-full" /></span>;
  if (entity.type === "slot") return <span className={`inline-flex shrink-0 items-center justify-center border text-xs text-slate-500 ${entity.dashed ? "border-dashed border-slate-300" : "border-slate-400 bg-slate-50 font-semibold"} ${
    entity.of === "vehicle" ? "aspect-[2/1] w-[76px] rounded" : "h-[30px] rounded-full px-3"}`}>{entity.text}</span>;
  return <span className="text-sm text-slate-500">{entity.text}</span>;
}
