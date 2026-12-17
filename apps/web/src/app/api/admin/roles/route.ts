import { NextRequest, NextResponse } from "next/server";
import { requirePermission, isAuthError } from "@/server/auth";
import { CAPABILITIES, PERMISSION_ROWS, type Capability } from "@/server/auth";
import { isFixedRole } from "@/server/auth/capabilities";
import { resolveOrgId } from "@/server/db/tenant";
import { supabase } from "@/server/db/client";

export const dynamic = "force-dynamic";

// ============================================================
// ロール・権限管理（§2-6）。
// GET: org のロール一覧＋各ロールの capability ＋ capability カタログ（UI 用）。
// POST: カスタムロールを新規作成（label＋capabilities）。key は自動採番。
// 読み取り=can_view_members / 書き込み=can_manage_members でゲート。
// ============================================================

const VALID = new Set<string>(CAPABILITIES);

// org 内で一意な key を採番（カスタムロール用）。CUSTOM_XXXXX。
function genRoleKey(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 紛らわしい文字を除外
  let s = "";
  for (let i = 0; i < 5; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return `CUSTOM_${s}`;
}

export async function GET(req: NextRequest) {
  const user = await requirePermission(req, "can_view_members");
  if (isAuthError(user)) return user;
  const orgId = await resolveOrgId(user.driverId);

  const { data: roles, error } = await supabase
    .from("roles")
    .select("id, key, label, is_system, sort_order, works_as_driver")
    .eq("org_id", orgId)
    .order("sort_order", { ascending: true });
  if (error) {
    console.error("[roles] list error", error);
    return NextResponse.json({ error: "取得に失敗しました" }, { status: 500 });
  }

  const roleIds = (roles ?? []).map((r) => r.id);
  const { data: caps } = roleIds.length
    ? await supabase.from("role_capabilities").select("role_id, capability").in("role_id", roleIds)
    : { data: [] as { role_id: string; capability: string }[] };
  const byRole = new Map<string, string[]>();
  for (const c of caps ?? []) {
    const arr = byRole.get(c.role_id) ?? [];
    arr.push(c.capability);
    byRole.set(c.role_id, arr);
  }

  // 割当 UI（ロールごとのメンバー表示・D&D）用に active メンバーを返す。
  // works_as_driver は個人単位の「ドライバーとして扱う」設定（メンバーチップでトグル）。
  const { data: members } = await supabase
    .from("drivers")
    .select("id, name, role_id, works_as_driver")
    .eq("org_id", orgId)
    .eq("status", "active")
    .order("name", { ascending: true });

  const memberIds = (members ?? []).map((member) => member.id);
  const { data: individual, error: individualError } = memberIds.length
    ? await supabase.from("member_capability_grants").select("driver_id, capability").in("driver_id", memberIds)
    : { data: [], error: null };
  if (individualError) return NextResponse.json({ error: "権限を読み込めませんでした" }, { status: 500 });
  const byMember = new Map<string, string[]>();
  for (const grant of individual ?? []) byMember.set(grant.driver_id, [...(byMember.get(grant.driver_id) ?? []), grant.capability]);

  return NextResponse.json({
    roles: (roles ?? []).map((r) => ({
      id: r.id,
      key: r.key,
      label: r.label,
      isSystem: isFixedRole(r),
      sortOrder: r.sort_order,
      worksAsDriver: r.works_as_driver,
      capabilities: byRole.get(r.id) ?? [],
    })),
    members: (members ?? []).map((m) => ({
      id: m.id,
      name: m.name,
      roleId: m.role_id,
      worksAsDriver: m.works_as_driver === true,
      additionalCapabilities: byMember.get(m.id) ?? [],
    })),
    // 権限設定 UI の行定義（Discord 風の 許可なし/閲覧のみ/編集可能）
    rows: PERMISSION_ROWS,
  });
}

// PATCH: ロールの並べ替え（{ order: roleId[] }）。org 内の全ロールを対象に 0,10,20… で振り直す。
export async function PATCH(req: NextRequest) {
  const user = await requirePermission(req, "can_manage_members");
  if (isAuthError(user)) return user;
  const orgId = await resolveOrgId(user.driverId);

  try {
    const body = await req.json();
    const order: string[] = Array.isArray(body.order) ? body.order : [];
    if (order.length === 0) {
      return NextResponse.json({ error: "order array is required" }, { status: 400 });
    }
    // 差分更新: 現在の並びを1回読み、位置が変わる行だけを並列で更新する
    // （旧: ロール数ぶんの UPDATE を直列実行）。
    const { data: existing, error: exErr } = await supabase
      .from("roles")
      .select("id, sort_order")
      .eq("org_id", orgId); // 他 org のロールを触らせない
    if (exErr) {
      console.error("[roles] reorder read error", exErr);
      return NextResponse.json({ error: "並べ替えに失敗しました" }, { status: 500 });
    }
    const currentById = new Map(
      (existing ?? []).map((r: { id: string; sort_order: number | null }) => [r.id, Number(r.sort_order)]),
    );
    const updates: { id: string; sort: number }[] = [];
    order.forEach((id, i) => {
      if (typeof id !== "string") return;
      const cur = currentById.get(id);
      if (cur === undefined || cur === i * 10) return;
      updates.push({ id, sort: i * 10 });
    });
    const results = await Promise.all(
      updates.map((u) =>
        supabase.from("roles").update({ sort_order: u.sort }).eq("id", u.id).eq("org_id", orgId),
      ),
    );
    const failed = results.find((r) => r.error);
    if (failed?.error) {
      console.error("[roles] reorder error", failed.error);
      return NextResponse.json({ error: "並べ替えに失敗しました" }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[roles] PATCH", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const user = await requirePermission(req, "can_manage_members");
  if (isAuthError(user)) return user;
  const orgId = await resolveOrgId(user.driverId);

  try {
    const body = await req.json();
    const label = typeof body.label === "string" ? body.label.trim() : "";
    const capabilities: string[] = Array.isArray(body.capabilities) ? body.capabilities : [];
    const worksAsDriver = body.worksAsDriver === true;
    if (!label) return NextResponse.json({ error: "ロール名を入力してください" }, { status: 400 });
    const invalid = capabilities.filter((c) => !VALID.has(c));
    if (invalid.length) return NextResponse.json({ error: `未知の権限: ${invalid.join(", ")}` }, { status: 400 });

    // 末尾に並べる sort_order
    const { data: maxRow } = await supabase
      .from("roles")
      .select("sort_order")
      .eq("org_id", orgId)
      .order("sort_order", { ascending: false })
      .limit(1)
      .maybeSingle();
    const sortOrder = (maxRow?.sort_order ?? 0) + 10;

    // key 一意リトライ
    let roleId: string | null = null;
    for (let attempt = 0; attempt < 5 && !roleId; attempt++) {
      const key = genRoleKey();
      const { data, error } = await supabase
        .from("roles")
        .insert({ org_id: orgId, key, label, is_system: false, sort_order: sortOrder, works_as_driver: worksAsDriver })
        .select("id")
        .single();
      if (!error && data) roleId = data.id;
      else if (error && error.code !== "23505") {
        console.error("[roles] create error", error);
        return NextResponse.json({ error: "作成に失敗しました" }, { status: 500 });
      }
    }
    if (!roleId) return NextResponse.json({ error: "作成に失敗しました（key 採番）" }, { status: 500 });

    const rows = (capabilities as Capability[]).map((c) => ({ role_id: roleId!, capability: c }));
    if (rows.length) {
      const { error: capErr } = await supabase.from("role_capabilities").insert(rows);
      if (capErr) {
        console.error("[roles] capability insert error", capErr);
        return NextResponse.json({ error: "権限の保存に失敗しました" }, { status: 500 });
      }
    }
    return NextResponse.json({ ok: true, id: roleId });
  } catch (err) {
    console.error("[roles] POST", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
