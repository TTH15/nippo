import { supabase } from "@/server/db/client";
import { hasParkingInspectionPhotos } from "./inspectionPolicy";

/** 業務終了の点検写真（前・右・後・左）がそろった最新の点検。null=まだ無い、undefined=確認できない。 */
export async function findPostInspection(input: { orgId: string; driverId: string; sessionId: string }): Promise<{ id: string } | null | undefined> {
  const { data: inspections, error } = await supabase.from("vehicle_inspections")
    .select("id, created_at")
    .eq("session_id", input.sessionId).eq("org_id", input.orgId).eq("recorded_by", input.driverId).eq("phase", "post")
    .order("created_at", { ascending: false });
  if (error) return undefined;
  if (!inspections?.length) return null;
  const { data: photos, error: photoError } = await supabase.from("vehicle_inspection_photos")
    .select("inspection_id, angle, photo_path").in("inspection_id", inspections.map(row => row.id));
  if (photoError) return undefined;
  const found = inspections.find(row => hasParkingInspectionPhotos((photos ?? []).filter(photo => photo.inspection_id === row.id)));
  return found ? { id: found.id as string } : null;
}
