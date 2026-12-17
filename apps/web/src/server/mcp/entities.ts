// 画面に出す人・コース・車両を、IDから自社の分だけ引く。
import { supabase } from "@/server/db/client";
import type { Entity } from "@/lib/components/EntityLabel";
import { byIds } from "./businessData";

type Vehicle = { id: string; number_prefix: string | null; number_class: string | null; number_hiragana: string | null; number_numeric: string | null; plate_color: string | null };
const unique = (ids: (string | null | undefined)[]) => [...new Set(ids.filter((id): id is string => !!id))];

export async function loadEntities(orgId: string, ids: { drivers: (string | null | undefined)[]; courses: (string | null | undefined)[]; vehicles: (string | null | undefined)[] }): Promise<Map<string, Entity>> {
  const [drivers, courses, vehicles] = await Promise.all([
    byIds<{ id: string; name: string | null }>(unique(ids.drivers), (slice, from, to) => supabase.from("drivers").select("id, name").eq("org_id", orgId).in("id", slice).order("id").range(from, to)),
    byIds<{ id: string; name: string | null; color: string | null }>(unique(ids.courses), (slice, from, to) => supabase.from("courses").select("id, name, color").eq("org_id", orgId).in("id", slice).order("id").range(from, to)),
    byIds<Vehicle>(unique(ids.vehicles), (slice, from, to) => supabase.from("vehicles")
      .select("id, number_prefix, number_class, number_hiragana, number_numeric, plate_color").eq("owner_org_id", orgId).in("id", slice).order("id").range(from, to)),
  ]);
  return new Map<string, Entity>([
    ...drivers.map(row => [row.id, { type: "driver", name: row.name ?? "" }] as [string, Entity]),
    ...courses.map(row => [row.id, { type: "course", name: row.name ?? "", color: row.color }] as [string, Entity]),
    ...vehicles.map(row => [row.id, { type: "vehicle", plate: row }] as [string, Entity]),
  ]);
}
export const nameOf = (entities: Map<string, Entity>, id: string | null) => { const found = id ? entities.get(id) : undefined; return found?.type === "driver" ? found.name : ""; };
