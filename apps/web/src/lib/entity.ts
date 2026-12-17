import type { VehiclePlateData } from "@repo/core/types";

/** 画面に出す人・コース・車両。文字列に埋め込まず、この形で渡して EntityLabel で描く。 */
export type Entity =
  | { type: "driver"; name: string; photoUrl?: string | null }
  | { type: "course"; name: string; color?: string | null }
  /** コースの区分（キャリアとコースの間のまとまり） */
  | { type: "group"; name: string }
  | { type: "vehicle"; plate: VehiclePlateData }
  /** 人や車両が入っていない枠。dashed を外すと、他社車両のように中身はあるが番号が無い枠になる。 */
  | { type: "slot"; of: "driver" | "vehicle"; text: string; dashed?: boolean }
  | { type: "text"; text: string };

export const plateText = (plate: VehiclePlateData) => [plate.number_prefix, plate.number_class, plate.number_hiragana, plate.number_numeric].filter(Boolean).join(" ");
export const entityText = (entity: Entity) => entity.type === "text" || entity.type === "slot" ? entity.text : entity.type === "vehicle" ? plateText(entity.plate) : entity.name;
