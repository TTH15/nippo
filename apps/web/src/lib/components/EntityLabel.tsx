"use client";

import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faUser } from "@fortawesome/free-solid-svg-icons";
import type { VehiclePlateData } from "@repo/core/types";
import { CourseChip } from "./CourseChip";
import { VehiclePlate } from "./VehiclePlate";

/** 画面に出す人・コース・車両。文字列に埋め込まず、この形で渡して EntityLabel で描く。 */
export type Entity =
  | { type: "driver"; name: string; photoUrl?: string | null }
  | { type: "course"; name: string; color?: string | null }
  | { type: "vehicle"; plate: VehiclePlateData }
  /** 人や車両が入っていない枠。dashed を外すと、他社車両のように中身はあるが番号が無い枠になる。 */
  | { type: "slot"; of: "driver" | "vehicle"; text: string; dashed?: boolean }
  | { type: "text"; text: string };

export const plateText = (plate: VehiclePlateData) => [plate.number_prefix, plate.number_class, plate.number_hiragana, plate.number_numeric].filter(Boolean).join(" ");
export const entityText = (entity: Entity) => entity.type === "text" || entity.type === "slot" ? entity.text : entity.type === "vehicle" ? plateText(entity.plate) : entity.name;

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

/** 人は丸いチップ、コースは登録色のチップ、車両はナンバープレート。ハコ虎全体で同じ形にする。 */
export function EntityLabel({ entity }: { entity: Entity }) {
  if (entity.type === "driver") return <PersonChip name={entity.name} photoUrl={entity.photoUrl} />;
  if (entity.type === "course") return <span title={entity.name} className="inline-flex min-w-0 max-w-full"><CourseChip name={entity.name} color={entity.color} truncate /></span>;
  if (entity.type === "vehicle") return <span role="img" aria-label={plateText(entity.plate)} className="inline-block w-[76px] shrink-0"><VehiclePlate vehicle={entity.plate} compact glow={false} showDefaults={false} className="w-full" /></span>;
  if (entity.type === "slot") return <span className={`inline-flex shrink-0 items-center justify-center border text-xs text-slate-500 ${entity.dashed ? "border-dashed border-slate-300" : "border-slate-400 bg-slate-50 font-semibold"} ${
    entity.of === "vehicle" ? "aspect-[2/1] w-[76px] rounded" : "h-[30px] rounded-full px-3"}`}>{entity.text}</span>;
  return <span className="text-sm text-slate-500">{entity.text}</span>;
}
