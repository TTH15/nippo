import { NextRequest, NextResponse } from "next/server";
import { requirePermission, isAuthError } from "@/server/auth";
import { resolveOrgId } from "@/server/db/tenant";
import { supabase } from "@/server/db/client";
import { groupErrorMessage } from "@/server/courses/groups";
import { belongsToOrg } from "@/server/db/adminResourceScope";
import { normalizeTimeInput, normalizePlaceInput } from "@/server/shiftSlots/timeInput";

export const dynamic = "force-dynamic";

// PUT: コース名・色の更新
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await requirePermission(req, "can_manage_courses");
  if (isAuthError(user)) return user;
  const orgId = await resolveOrgId(user.driverId);

  const { id } = await params;
  if (!id) {
    return NextResponse.json({ error: "Invalid course id" }, { status: 400 });
  }

  try {
    const body = await req.json();
    const {
      name,
      color,
      max_drivers,
      carrier: carrierRaw,
      summary_title: summaryTitle,
      daily_lease: dailyLeaseRaw,
      principal_invoice_address_id: principalInvoiceAddressIdRaw,
      counterparty_invoice_address_id: counterpartyInvoiceAddressIdRaw,
    } = body as {
      name?: string;
      color?: string;
      max_drivers?: number;
      carrier?: string;
      summary_title?: string | null;
      daily_lease?: number | null;
      principal_invoice_address_id?: string | null;
      counterparty_invoice_address_id?: string | null;
    };

    const updates: Record<string, unknown> = {};
    if (typeof name === "string") {
      const trimmed = name.trim();
      if (!trimmed) {
        return NextResponse.json({ error: "Name is required" }, { status: 400 });
      }
      updates.name = trimmed;
    }
    if (typeof color === "string") {
      updates.color = color;
    }
    if (carrierRaw === "YAMATO" || carrierRaw === "AMAZON" || carrierRaw === "OTHER") {
      updates.carrier = carrierRaw;
    }
    if ("carrier_id" in (body as Record<string, unknown>)) {
      const cid = (body as { carrier_id?: unknown }).carrier_id;
      updates.carrier_id = typeof cid === "string" && cid ? cid : null;
    }
    if ("slot_id" in (body as Record<string, unknown>)) {
      const sid = (body as { slot_id?: unknown }).slot_id;
      updates.slot_id = typeof sid === "string" && sid ? sid : null;
    }
    if ("group_id" in (body as Record<string, unknown>)) {
      const gid = (body as { group_id?: unknown }).group_id;
      updates.group_id = typeof gid === "string" && gid ? gid : null;
    }
    if (summaryTitle !== undefined) {
      updates.summary_title = typeof summaryTitle === "string" && summaryTitle.trim() !== "" ? summaryTitle.trim() : null;
    }
    if (dailyLeaseRaw !== undefined && (!user.capabilities?.has("can_view_sales") || !user.capabilities.has("can_view_profit"))) return NextResponse.json({ error: "金額を変更する権限がありません" }, { status: 403 });
    if (dailyLeaseRaw !== undefined) {
      updates.daily_lease = Math.max(0, Math.trunc(Number(dailyLeaseRaw) || 0));
    }
    // 標準時間・集合場所（A2 時間モデル。キーが来た項目のみ更新。空・不正は null=未設定）
    const bodyRec = body as Record<string, unknown>;
    if ("meeting_place" in bodyRec) updates.meeting_place = normalizePlaceInput(bodyRec.meeting_place);
    if ("meeting_time" in bodyRec) updates.meeting_time = normalizeTimeInput(bodyRec.meeting_time);
    if ("arrival_time" in bodyRec) updates.arrival_time = normalizeTimeInput(bodyRec.arrival_time);
    if ("end_time" in bodyRec) updates.end_time = normalizeTimeInput(bodyRec.end_time);

    if (principalInvoiceAddressIdRaw !== undefined) {
      const principalInvoiceAddressId =
        typeof principalInvoiceAddressIdRaw === "string"
          ? principalInvoiceAddressIdRaw.trim() || null
          : principalInvoiceAddressIdRaw === null
            ? null
            : null;

      if (principalInvoiceAddressId) {
        const { data: addr, error: addrErr } = await supabase
          .from("invoice_addresses")
          .select("id")
          .eq("id", principalInvoiceAddressId)
          .eq("org_id", orgId)
          .maybeSingle();

        if (addrErr || !addr) {
          return NextResponse.json({ error: "指定された元請け（請求元）が存在しません" }, { status: 400 });
        }
      }

      updates.principal_invoice_address_id = principalInvoiceAddressId;
    }
    if (counterpartyInvoiceAddressIdRaw !== undefined) {
      const counterpartyInvoiceAddressId =
        typeof counterpartyInvoiceAddressIdRaw === "string"
          ? counterpartyInvoiceAddressIdRaw.trim() || null
          : counterpartyInvoiceAddressIdRaw === null
            ? null
            : null;

      if (counterpartyInvoiceAddressId) {
        const { data: addr, error: addrErr } = await supabase
          .from("invoice_addresses")
          .select("id")
          .eq("id", counterpartyInvoiceAddressId)
          .eq("org_id", orgId)
          .maybeSingle();

        if (addrErr || !addr) {
          return NextResponse.json({ error: "指定された取引先（請求先）が存在しません" }, { status: 400 });
        }
      }
      updates.counterparty_invoice_address_id = counterpartyInvoiceAddressId;
    }

    if (max_drivers !== undefined) {
      const capacity =
        typeof max_drivers === "number" && Number.isFinite(max_drivers) && max_drivers >= 1
          ? Math.floor(max_drivers)
          : 1;
      updates.max_drivers = capacity;
    }
    if ("report_image_auto_fill" in bodyRec) {
      // 画像から読んだ件数の目視確認を省くコースか（件数が報酬に効かないコース向け）
      updates.report_image_auto_fill = bodyRec.report_image_auto_fill === true;
    }
    if ("archived" in bodyRec) {
      updates.archived_at = bodyRec.archived === true ? new Date().toISOString() : null;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "No fields to update" }, { status: 400 });
    }

    const { data: updatedCourse, error } = await supabase
      .from("courses")
      .update(updates)
      .eq("id", id)
      .eq("org_id", orgId)
      .select("id")
      .maybeSingle();

    const groupError = groupErrorMessage(error);
    if (groupError) return NextResponse.json({ error: groupError }, { status: 400 });
    if (error) throw error;
    if (!updatedCourse) return NextResponse.json({ error: "Course not found" }, { status: 404 });

    // 担当割当は現在の運用情報なので、アーカイブ時だけ解除する。
    // 日報・シフト・単価履歴は過去計算に必要なため保持する。
    if (bodyRec.archived === true) {
      const { error: assignmentError } = await supabase
        // tenant-scope-ok: 直上の .eq("org_id", orgId) 付き更新が成功した（＝自社の）コースの id
        .from("driver_courses")
        .delete()
        .eq("course_id", id);
      if (assignmentError) throw assignmentError;
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// DELETE: コース削除
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await requirePermission(req, "can_manage_courses");
  if (isAuthError(user)) return user;
  const orgId = await resolveOrgId(user.driverId);

  const { id } = await params;
  if (!id) {
    return NextResponse.json({ error: "Invalid course id" }, { status: 400 });
  }

  // ★関連レコードの削除は course_id だけを条件にするので、先に自社のコースか確かめる。
  //   これが無いと、他社のコースIDを渡すだけで他社のシフト・担当・単価を消せてしまう
  //   （courses 自体は下の .eq("org_id") で守られるため、コースだけ残って中身が消える）。
  if (!(await belongsToOrg("courses", id, orgId))) {
    return NextResponse.json({ error: "対象のコースが見つかりません。" }, { status: 404 });
  }

  try {
    // 関連レコードを先に削除
    // tenant-scope-ok: 直上の belongsToOrg で自社のコースと確認済みの id
    await supabase.from("driver_courses").delete().eq("course_id", id);
    // tenant-scope-ok: 直上の belongsToOrg で自社のコースと確認済みの id
    await supabase.from("course_rates").delete().eq("course_id", id);
    // tenant-scope-ok: 直上の belongsToOrg で自社のコースと確認済みの id
    await supabase.from("shifts").delete().eq("course_id", id);

    const { error } = await supabase.from("courses").delete().eq("id", id).eq("org_id", orgId);
    if (error) throw error;

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
