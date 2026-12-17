// コースの区分（キャリアとコースの間に、会社が作るまとまり）。
import { supabase } from "@/server/db/client";
import type { CourseGroup } from "@/lib/courseGroups";

type DbError = { code?: string; message?: string } | null;

/** 表がまだ無い環境（20261217110000 の適用前）では groups を null にし、コース画面は区分なしで動かす。 */
export async function loadCourseGroups(orgId: string): Promise<{ groups: CourseGroup[] | null; error: DbError }> {
  const { data, error } = await supabase.from("course_groups").select("id, carrier_id, name").eq("org_id", orgId).order("created_at").order("id");
  if (error && (error.code === "PGRST205" || error.code === "42P01")) return { groups: null, error: null };
  return { groups: (data ?? []) as CourseGroup[], error };
}

/** 他社・別キャリアの区分は、DBの外部キーと制約が断る。 */
export const groupErrorMessage = (error: DbError) =>
  error && /courses_group_(fk|needs_carrier)/.test(error.message ?? "") ? "区分が見つかりません。選び直してください" : null;
