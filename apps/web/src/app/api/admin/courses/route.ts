import { serializeOperationalCourse } from "@/server/courses/serialize";
import { NextRequest, NextResponse } from "next/server";
import { requirePermission, isAuthError } from "@/server/auth";
import { resolveOrgId } from "@/server/db/tenant";
import { supabase } from "@/server/db/client";
import { groupErrorMessage, loadCourseGroups } from "@/server/courses/groups";
import { normalizeTimeInput, normalizePlaceInput } from "@/server/shiftSlots/timeInput";

export const dynamic = "force-dynamic";

// GET: 全コース一覧
export async function GET(req: NextRequest) {
  const user = await requirePermission(req, "can_view_org_settings");
  if (isAuthError(user)) return user;
  const orgId = await resolveOrgId(user.driverId);

  // carrier_name はコース選択 UI（CoursePicker）のキャリア別グループ見出しに使う。
  // course_cycles は便（migration 136）。uses_cycles=false のコースでは空配列になる。
  const includeArchived = req.nextUrl.searchParams.get("include_archived") === "1";
  let coursesQuery = supabase
    .from("courses")
    .select(
      `*, carriers ( id, name ),
       course_cycles ( id, cycle_no, label, meeting_place, meeting_time, arrival_time, end_time, max_drivers, sort_order, active )`,
    )
    .eq("org_id", orgId)
    .order("sort_order");
  if (!includeArchived) coursesQuery = coursesQuery.is("archived_at", null);
  const [{ data: courses, error }, groupResult] = await Promise.all([coursesQuery, loadCourseGroups(orgId)]);

  if (error || groupResult.error) {
    console.error(error ?? groupResult.error);
    return NextResponse.json({ error: "DB error" }, { status: 500 });
  }

  const { groups } = groupResult;
  const groupNames = new Map((groups ?? []).map((g) => [g.id, g.name]));
  const rows = (courses ?? []).map((c: Record<string, unknown>) => ({
    ...serializeOperationalCourse(c, user.capabilities),
    carrier_name: (c.carriers as { name?: string } | null)?.name ?? null,
    group_name: groupNames.get(c.group_id as string) ?? null,
    // 便番号順に整える（入れ子 join の順序は保証されない）
    course_cycles: ((c.course_cycles as { cycle_no: number }[] | null) ?? [])
      .slice()
      .sort((a, b) => a.cycle_no - b.cycle_no),
  }));

  return NextResponse.json({ courses: rows, groups });
}

// POST: コース追加
export async function POST(req: NextRequest) {
  const user = await requirePermission(req, "can_manage_courses");
  if (isAuthError(user)) return user;
  const orgId = await resolveOrgId(user.driverId);

  try {
    const body = await req.json();
    const {
      name,
      color = "#3b82f6",
      max_drivers,
      carrier: carrierRaw,
      carrier_id: carrierIdRaw,
      summary_title: summaryTitle,
      daily_lease: dailyLeaseRaw,
      principal_invoice_address_id: principalInvoiceAddressIdRaw,
      counterparty_invoice_address_id: counterpartyInvoiceAddressIdRaw,
      slot_id: slotIdRaw,
      group_id: groupIdRaw,
    } = body as {
      name?: string;
      color?: string;
      max_drivers?: number;
      carrier?: string;
      carrier_id?: string | null;
      summary_title?: string | null;
      daily_lease?: number | null;
      principal_invoice_address_id?: string | null;
      counterparty_invoice_address_id?: string | null;
      slot_id?: string | null;
      group_id?: string | null;
      meeting_place?: string | null;
      meeting_time?: string | null;
      arrival_time?: string | null;
      end_time?: string | null;
    };

    if (!name || typeof name !== "string") {
      return NextResponse.json({ error: "Name is required" }, { status: 400 });
    }

    const capacity =
      typeof max_drivers === "number" && Number.isFinite(max_drivers) && max_drivers >= 1
        ? Math.floor(max_drivers)
        : 1;

    const carrier =
      carrierRaw === "YAMATO" || carrierRaw === "AMAZON" ? carrierRaw : "OTHER";

    const principalInvoiceAddressId =
      typeof principalInvoiceAddressIdRaw === "string"
        ? principalInvoiceAddressIdRaw.trim() || null
        : principalInvoiceAddressIdRaw === null
          ? null
          : null;
    const counterpartyInvoiceAddressId =
      typeof counterpartyInvoiceAddressIdRaw === "string"
        ? counterpartyInvoiceAddressIdRaw.trim() || null
        : counterpartyInvoiceAddressIdRaw === null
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

    // Get max sort order（自社コースの中での採番。org を絞らないと他社の並び順に引きずられる）
    const { data: maxData } = await supabase
      .from("courses")
      .select("sort_order")
      .eq("org_id", orgId)
      .order("sort_order", { ascending: false })
      .limit(1)
      .single();

    const sortOrder = (maxData?.sort_order ?? 0) + 1;

    const insertRow: Record<string, unknown> = {
      org_id: orgId,
      name: name.trim(),
      color,
      sort_order: sortOrder,
      max_drivers: capacity,
      carrier,
      carrier_id: typeof carrierIdRaw === "string" && carrierIdRaw ? carrierIdRaw : null,
      principal_invoice_address_id: principalInvoiceAddressId,
      counterparty_invoice_address_id: counterpartyInvoiceAddressId,
      slot_id: typeof slotIdRaw === "string" && slotIdRaw ? slotIdRaw : null,
    };
    if (typeof groupIdRaw === "string" && groupIdRaw) insertRow.group_id = groupIdRaw;
    if (summaryTitle !== undefined) {
      insertRow.summary_title = typeof summaryTitle === "string" && summaryTitle.trim() !== "" ? summaryTitle.trim() : null;
    }
    if (dailyLeaseRaw !== undefined && (!user.capabilities?.has("can_view_sales") || !user.capabilities.has("can_view_profit"))) return NextResponse.json({ error: "金額を変更する権限がありません" }, { status: 403 });
    if (dailyLeaseRaw !== undefined) {
      insertRow.daily_lease = Math.max(0, Math.trunc(Number(dailyLeaseRaw) || 0));
    }
    // 標準時間・集合場所（A2 時間モデル。未指定・不正は null=未設定）
    insertRow.meeting_place = normalizePlaceInput(body.meeting_place);
    insertRow.meeting_time = normalizeTimeInput(body.meeting_time);
    insertRow.arrival_time = normalizeTimeInput(body.arrival_time);
    insertRow.end_time = normalizeTimeInput(body.end_time);
    const { data: course, error } = await supabase
      .from("courses") // tenant-scope-ok: insertRow に org_id: orgId を含む（上記 insertRow 定義）
      .insert(insertRow)
      .select()
      .single();

    if (error) {
      const groupError = groupErrorMessage(error);
      if (groupError) return NextResponse.json({ error: groupError }, { status: 400 });
      console.error(error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Phase9-C: 旧 course_rates へのデフォルト投入は廃止。
    // 単価は新モデル（course_unit_rates / course_fixed_rates）を CourseRateEditor で設定する。

    return NextResponse.json({ course: serializeOperationalCourse(course, user.capabilities) });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// PATCH: コース並べ替え
export async function PATCH(req: NextRequest) {
  const user = await requirePermission(req, "can_manage_courses");
  if (isAuthError(user)) return user;
  const orgId = await resolveOrgId(user.driverId);

  try {
    const body = await req.json();
    const { order: orderIds } = body as { order?: string[] };

    if (!Array.isArray(orderIds) || orderIds.length === 0) {
      return NextResponse.json({ error: "order array is required" }, { status: 400 });
    }

    // 差分更新: 現在の並びを1回読み、位置が変わる行だけを並列で更新する
    // （旧: コース数ぶんの UPDATE を直列実行。1行の入れ替えでも全行往復していた）。
    const { data: existing, error: exErr } = await supabase
      .from("courses")
      .select("id, sort_order")
      .eq("org_id", orgId);
    if (exErr) {
      console.error(exErr);
      return NextResponse.json({ error: "DB error" }, { status: 500 });
    }
    const currentById = new Map(
      (existing ?? []).map((c: { id: string; sort_order: number | null }) => [c.id, Number(c.sort_order)]),
    );
    const updates: { id: string; sort: number }[] = [];
    orderIds.forEach((id, i) => {
      if (typeof id !== "string") return;
      // id はクライアント指定。org の行だけを対象にする（他社コースの並びは書き換えない）
      const cur = currentById.get(id);
      if (cur === undefined || cur === i) return;
      updates.push({ id, sort: i });
    });
    const results = await Promise.all(
      updates.map((u) =>
        supabase.from("courses").update({ sort_order: u.sort }).eq("id", u.id).eq("org_id", orgId),
      ),
    );
    const failed = results.find((r) => r.error);
    if (failed?.error) {
      console.error(failed.error);
      return NextResponse.json({ error: failed.error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
