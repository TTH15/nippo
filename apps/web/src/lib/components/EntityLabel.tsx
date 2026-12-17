import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faUser } from "@fortawesome/free-solid-svg-icons";
import type { VehiclePlateData } from "@repo/core/types";
import { CourseChip } from "./CourseChip";
import { VehiclePlate } from "./VehiclePlate";

/** 画面に出す人・コース・車両。文字列に埋め込まず、この形で渡して EntityLabel で描く。 */
export type Entity =
  | { type: "driver"; name: string }
  | { type: "course"; name: string; color?: string | null }
  | { type: "vehicle"; plate: VehiclePlateData }
  | { type: "text"; text: string };

export const plateText = (plate: VehiclePlateData) => [plate.number_prefix, plate.number_class, plate.number_hiragana, plate.number_numeric].filter(Boolean).join(" ");
export const entityText = (entity: Entity) => entity.type === "text" ? entity.text : entity.type === "vehicle" ? plateText(entity.plate) : entity.name;

export function PersonChip({ name }: { name: string }) {
  return <span title={name} className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold leading-snug text-slate-800">
    <FontAwesomeIcon icon={faUser} aria-hidden="true" className="shrink-0 text-[10px] text-slate-400" /><span className="truncate">{name}</span>
  </span>;
}

/** 人は丸いチップ、コースは登録色のチップ、車両はナンバープレート。ハコ虎全体で同じ形にする。 */
export function EntityLabel({ entity }: { entity: Entity }) {
  if (entity.type === "driver") return <PersonChip name={entity.name} />;
  if (entity.type === "course") return <span title={entity.name} className="inline-flex min-w-0 max-w-full"><CourseChip name={entity.name} color={entity.color} truncate /></span>;
  if (entity.type === "vehicle") return <span role="img" aria-label={plateText(entity.plate)} className="inline-block w-[76px] shrink-0"><VehiclePlate vehicle={entity.plate} compact glow={false} showDefaults={false} className="w-full" /></span>;
  return <span className="text-sm text-slate-500">{entity.text}</span>;
}
