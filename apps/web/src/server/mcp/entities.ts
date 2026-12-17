// 画面に出す人・コース・区分・車両を、IDから自社の分だけ引く。写真は can_view_members を持つ人の画面だけに付け、AIには渡さない。
import { supabase } from "@/server/db/client";
import type { Entity } from "@/lib/entity";
import { signKyc } from "@/server/kyc/storage";
import { byIds } from "./businessData";

type Vehicle = { id: string; number_prefix: string | null; number_class: string | null; number_hiragana: string | null; number_numeric: string | null; plate_color: string | null };
type Identity = { id: string; face_photo_path: string | null };
type Driver = { id: string; name: string | null; identities: Identity | Identity[] | null };
/** 写真は飾りなので、読めなくても一覧は出す。 */
async function signPhotos(drivers: Driver[]): Promise<Map<string, string>> {
  const signed = await Promise.all(drivers.map(async driver => {
    const identity = Array.isArray(driver.identities) ? driver.identities[0] : driver.identities;
    const url = identity?.face_photo_path ? await signKyc(supabase, identity.id, identity.face_photo_path).catch(() => null) : null;
    return url ? [[driver.id, url] as [string, string]] : [];
  }));
  return new Map(signed.flat());
}
const unique = (ids: (string | null | undefined)[]) => [...new Set(ids.filter((id): id is string => !!id))];

export async function loadEntities(orgId: string, ids: { drivers: (string | null | undefined)[]; courses: (string | null | undefined)[]; groups?: (string | null | undefined)[]; vehicles: (string | null | undefined)[] }, withPhotos: boolean): Promise<Map<string, Entity>> {
  const [drivers, courses, groups, vehicles] = await Promise.all([
    byIds<Driver>(unique(ids.drivers), (slice, from, to) => supabase.from("drivers").select("id, name, identities(id, face_photo_path)").eq("org_id", orgId).in("id", slice).order("id").range(from, to)),
    byIds<{ id: string; name: string | null; color: string | null }>(unique(ids.courses), (slice, from, to) => supabase.from("courses").select("id, name, color").eq("org_id", orgId).in("id", slice).order("id").range(from, to)),
    byIds<{ id: string; name: string }>(unique(ids.groups ?? []), (slice, from, to) => supabase.from("course_groups").select("id, name").eq("org_id", orgId).in("id", slice).order("id").range(from, to)),
    byIds<Vehicle>(unique(ids.vehicles), (slice, from, to) => supabase.from("vehicles")
      .select("id, number_prefix, number_class, number_hiragana, number_numeric, plate_color").eq("owner_org_id", orgId).in("id", slice).order("id").range(from, to)),
  ]);
  const photos = withPhotos ? await signPhotos(drivers) : new Map<string, string>();
  return new Map<string, Entity>([
    ...drivers.map(row => [row.id, { type: "driver", name: row.name ?? "", photoUrl: photos.get(row.id) ?? null }] as [string, Entity]),
    ...courses.map(row => [row.id, { type: "course", name: row.name ?? "", color: row.color }] as [string, Entity]),
    ...groups.map(row => [row.id, { type: "group", name: row.name }] as [string, Entity]),
    ...vehicles.map(row => [row.id, { type: "vehicle", plate: row }] as [string, Entity]),
  ]);
}
export const nameOf = (entities: Map<string, Entity>, id: string | null) => { const found = id ? entities.get(id) : undefined; return found?.type === "driver" ? found.name : ""; };
