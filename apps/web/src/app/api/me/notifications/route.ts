import { NextRequest, NextResponse } from "next/server";
import { requireAuth, isAuthError } from "@/server/auth";
import { supabase } from "@/server/db/client";
import { resolveIdentityId } from "@/server/identity";
import { ALERT_KINDS, alertVisibleOrgs } from "@/server/notifications/operatorAlert";

export const dynamic = "force-dynamic";

// ============================================================
// アプリ内インボックス（roadmap-2026-07 E⑤）。
// notification-flow §1-2 の「真実」レイヤ。LINE 未連携でもここには必ず届く。
// GET  : 自分宛て通知の一覧（新しい順）＋未読件数
// PATCH: 既読化（ids 指定 or all）
// 受信者の同一性は identity_id で判定する（membership をまたいで1つのインボックス）。
// ============================================================

const PAGE_SIZE = 50;

export async function GET(req: NextRequest) {
  const user = await requireAuth(req, "DRIVER");
  if (isAuthError(user)) return user;

  const identityId = await resolveIdentityId(user);
  if (!identityId) return NextResponse.json({ notifications: [], unreadCount: 0 });

  // 運営へのアラートには他の人の勤怠が載る。退職したり権限をなくしたりした会社の分は見せない
  let hidden: string | null = null;
  try {
    const { data: alert, error: alertError } = await supabase
      .from("notifications") // tenant-scope-ok: 本人（identity_id 一致）宛てに、アラートがあるかだけを見る
      .select("id").eq("identity_id", identityId).in("kind", ALERT_KINDS).limit(1);
    if (alertError) throw alertError;
    if (alert?.length) {
      const orgs = await alertVisibleOrgs(identityId);
      hidden = `kind.not.in.(${ALERT_KINDS.join(",")})${orgs.length ? `,org_id.in.(${orgs.join(",")})` : ""}`;
    }
  } catch (e) {
    console.error("[me/notifications] 権限の確認に失敗", e);
    return NextResponse.json({ error: "取得に失敗しました" }, { status: 500 });
  }

  let list = supabase
    .from("notifications") // tenant-scope-ok: 本人（identity_id 一致）宛てのみ。インボックスは membership をまたいで1つ（§設計）
    .select("id, org_id, kind, title, body, payload, read_at, created_at")
    .eq("identity_id", identityId);
  if (hidden) list = list.or(hidden);
  const { data, error } = await list.order("created_at", { ascending: false }).limit(PAGE_SIZE);
  if (error) {
    console.error("[me/notifications] 取得に失敗", error);
    return NextResponse.json({ error: "取得に失敗しました" }, { status: 500 });
  }

  let unread = supabase
    .from("notifications") // tenant-scope-ok: 上と同じく本人（identity_id 一致）宛ての未読数
    .select("id", { count: "exact", head: true })
    .eq("identity_id", identityId)
    .is("read_at", null);
  if (hidden) unread = unread.or(hidden);
  const { count } = await unread;

  return NextResponse.json({ notifications: data ?? [], unreadCount: count ?? 0 });
}

export async function PATCH(req: NextRequest) {
  const user = await requireAuth(req, "DRIVER");
  if (isAuthError(user)) return user;

  const identityId = await resolveIdentityId(user);
  if (!identityId) return NextResponse.json({ ok: true });

  const body = (await req.json().catch(() => ({}))) as { ids?: string[]; all?: boolean };

  // 自分宛て（identity_id 一致）に限定して更新する＝他人の通知は既読にできない
  let query = supabase
    // tenant-scope-ok: 通知は所属横断の本人受信箱。認証済みidentityId宛てに限定
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("identity_id", identityId)
    .is("read_at", null);

  if (!body.all) {
    if (!Array.isArray(body.ids) || body.ids.length === 0) {
      return NextResponse.json({ error: "ids または all を指定してください" }, { status: 400 });
    }
    query = query.in("id", body.ids);
  }

  const { error } = await query;
  if (error) {
    console.error("[me/notifications] 既読化に失敗", error);
    return NextResponse.json({ error: "既読化に失敗しました" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
