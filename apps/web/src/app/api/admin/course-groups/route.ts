import { NextRequest, NextResponse } from "next/server";
import { isAuthError, requirePermission } from "@/server/auth";
import { isUuid } from "@/server/db/adminResourceScope";
import { supabase } from "@/server/db/client";
import { resolveOrgId } from "@/server/db/tenant";
import { loadOrgCarrierIds } from "@/server/carriers/orgCarriers";
import { MAX_GROUP_NAME } from "@/lib/courseGroups";
import { todayJST } from "@/lib/date";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** コースの区分を保存する。id があれば名前を直す。入れるコースと外すコースだけを受け取り、ほかのコースは触らない。 */
export async function POST(req: NextRequest) {
  const user = await requirePermission(req, "can_manage_courses");
  if (isAuthError(user)) return user;
  const orgId = await resolveOrgId(user.driverId);
  const body = await req.json().catch(() => null) as { id?: unknown; carrierId?: unknown; name?: unknown; addCourseIds?: unknown; removeCourseIds?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const add = body?.addCourseIds ?? [];
  const remove = body?.removeCourseIds ?? [];
  if (!name || name.length > MAX_GROUP_NAME) return fail(`区分の名前を${MAX_GROUP_NAME}文字以内で入力してください`, 400);
  if (!Array.isArray(add) || !add.every(isUuid) || !Array.isArray(remove) || !remove.every(isUuid)) return fail("コースを選び直してください", 400);
  const id = body?.id ?? null;
  const carrierId = body?.carrierId ?? null;
  if (id !== null && !isUuid(id)) return fail("区分が見つかりません", 404);
  if (id === null) {
    const allowed = await loadOrgCarrierIds(supabase, orgId);
    if (!isUuid(carrierId) || (allowed && !allowed.includes(carrierId))) return fail("キャリアが見つかりません", 400);
  }
  const { data, error } = await supabase.rpc("save_course_group", { p_org: orgId, p_group: id, p_carrier: carrierId, p_name: name, p_add: add, p_remove: remove });
  if (!error) return NextResponse.json({ id: data });
  if (error.code === "23505") return fail("同じ名前の区分があります", 409);
  if (error.code === "CGR01") return fail("区分が見つかりません", 404);
  if (error.code === "CGR02" || error.code === "23503") return fail("コースが変更されています。読み込み直してください", 409);
  console.error("[course-groups] save", error.code);
  return fail("保存できませんでした。もう一度お試しください", 503);
}

/** 区分を消す。コースは残り、区分なしに戻る。 */
export async function DELETE(req: NextRequest) {
  const user = await requirePermission(req, "can_manage_courses");
  if (isAuthError(user)) return user;
  const orgId = await resolveOrgId(user.driverId);
  const id = req.nextUrl.searchParams.get("id");
  if (!isUuid(id)) return fail("区分が見つかりません", 404);
  // 区分が消えると「ECに入れない」のようなルールが黙って効かなくなるため、先にルールを片付けてもらう。
  const { count, error: ruleError } = await supabase.from("org_operating_rules").select("id", { count: "exact", head: true })
    .eq("org_id", orgId).is("deleted_at", null).contains("group_ids", [id]).or(`valid_until.is.null,valid_until.gte.${todayJST()}`);
  if (ruleError) { console.error("[course-groups] rules", ruleError.code); return fail("削除できませんでした。もう一度お試しください", 503); }
  if (count) return fail("会社のルールで使っている区分です。先に「外部連携」でルールを削除してください", 409);
  const { data, error } = await supabase.from("course_groups").delete().eq("id", id).eq("org_id", orgId).select("id").maybeSingle();
  if (error) { console.error("[course-groups] delete", error.code); return fail("削除できませんでした。もう一度お試しください", 503); }
  return data ? NextResponse.json({ ok: true }) : fail("区分が見つかりません", 404);
}
