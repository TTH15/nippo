import { NextRequest, NextResponse } from "next/server";
import { requireAnyPermission, isAuthError } from "@/server/auth";
import { hasCapabilityCached } from "@/server/auth/permissions";
import { fetchAllRows, IN_CLAUSE_BATCH_SIZE } from "@/server/aggregation/pagination";
import { supabase } from "@/server/db/client";
import { adminMutationError, belongsToOrg, isDateOnly, isUuid } from "@/server/db/adminResourceScope";
import { logShiftChange } from "@/server/shiftLog";
import { loadSpotVehicleUse } from "@/server/spotJobs";
import { todayJST } from "@/lib/date";
import { daysBetween, nextDay, PERIOD_MAX_DAYS, REASON_MAX_LENGTH, unavailablePeriods } from "@/lib/vehicleUnavailability";

export const dynamic = "force-dynamic";

// ============================================================
// 車が使えない期間（貸出・故障・整備など）。
// 終わりが決まっている期間は vehicle_loans の1日1行、終わり未定は vehicles.is_unavailable に保存する。
// 過去の日は変えない（実際に走った日の記録を動かさないため、追加も解除も今日以降だけ）。
// ============================================================

type Range = { start: string | null; end: string | null };

/** 終わり未定は両方 null。 */
function parseRange(value: unknown): Range | null {
  if (!value || typeof value !== "object") return null;
  const { start, end } = value as Record<string, unknown>;
  if (start === null && end === null) return { start: null, end: null };
  if (!isDateOnly(start) || !isDateOnly(end) || end < start || daysBetween(start, end).length > PERIOD_MAX_DAYS) return null;
  return { start, end };
}

// GET: 今日以降にかかる期間の一覧
export async function GET(req: NextRequest) {
  const user = await requireAnyPermission(req, ["can_view_vehicles", "can_view_shifts"]);
  if (isAuthError(user)) return user;
  try {
    const today = todayJST();
    const vehicles = await fetchAllRows<{ id: string; is_disposed: boolean | null; is_unavailable: boolean | null; unavailable_reason: string | null }>((from, to) =>
      supabase.from("vehicles").select("id, is_disposed, is_unavailable, unavailable_reason").eq("owner_org_id", user.orgId).order("id").range(from, to));
    const ids = vehicles.filter(vehicle => !vehicle.is_disposed).map(vehicle => vehicle.id);
    const loans: { vehicle_id: string; loan_date: string; note: string | null }[] = [];
    for (let i = 0; i < ids.length; i += IN_CLAUSE_BATCH_SIZE) {
      const slice = ids.slice(i, i + IN_CLAUSE_BATCH_SIZE);
      // 続いている期間の始まりを出すため、上限の日数だけさかのぼる
      loans.push(...await fetchAllRows<{ vehicle_id: string; loan_date: string; note: string | null }>((from, to) => supabase.from("vehicle_loans")
        // tenant-scope-ok: slice は自社の vehicles（owner_org_id）から作った集合
        .select("vehicle_id, loan_date, note").in("vehicle_id", slice).gte("loan_date", nextDay(today, -PERIOD_MAX_DAYS)).order("id").range(from, to)));
    }
    return NextResponse.json({ periods: unavailablePeriods(loans, vehicles, today) });
  } catch (error) {
    return adminMutationError(error);
  }
}

// POST: 登録・変更・解除。
//   { vehicleId, period: {start,end}|null, reason, replace?: {start,end}, detach?: boolean }
//   period が null なら replace の解除だけを行う。
//   配車が入っている日があれば保存せず { conflicts } を返し、detach: true で外してから保存する。
export async function POST(req: NextRequest) {
  const user = await requireAnyPermission(req, ["can_dispatch", "can_manage_vehicles"]);
  if (isAuthError(user)) return user;
  try {
    const body = await req.json().catch(() => ({}));
    const vehicleId = body?.vehicleId;
    const period = body?.period === null ? null : parseRange(body?.period);
    const replace = body?.replace == null ? null : parseRange(body.replace);
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    const today = todayJST();
    if (!isUuid(vehicleId) || (body?.period !== null && !period) || (body?.replace != null && !replace) || (!period && !replace) ||
      (period && (!reason || reason.length > REASON_MAX_LENGTH || (period.end !== null && period.end < today)))) {
      return NextResponse.json({ error: "期間と理由を確認してください。" }, { status: 400 });
    }
    if (!await belongsToOrg("vehicles", vehicleId, user.orgId)) {
      return NextResponse.json({ error: "車両が見つかりません。" }, { status: 404 });
    }
    const days = period?.start && period.end ? daysBetween(period.start, period.end).filter(day => day >= today) : [];

    if (period) {
      const assigned = await fetchAllRows<{ id: string; shift_date: string; course_id: string; cycle_no: number | null; slot: number | null; drivers: { name: string } | { name: string }[] | null }>((from, to) => {
        const query = supabase.from("shifts")
          // tenant-scope-ok: 次の courses.org_id で自社コースのシフトに限定し、車両は上で所有会社を確認済み
          .select("id, shift_date, course_id, cycle_no, slot, courses!inner(org_id), drivers(name)")
          .eq("courses.org_id", user.orgId).eq("vehicle_id", vehicleId).gte("shift_date", days[0] ?? today);
        return (period.end ? query.lte("shift_date", period.end) : query).order("shift_date").order("id").range(from, to);
      });
      const spotUse = await loadSpotVehicleUse(user.orgId, { start: days[0] ?? today, end: period.end, vehicleId });
      if (assigned.length > 0 || spotUse.length > 0) {
        const canDispatch = (!assigned.length || await hasCapabilityCached(user, "can_dispatch"))
          && (!spotUse.length || await hasCapabilityCached(user, "can_manage_shifts"));
        if (body?.detach !== true || !canDispatch) {
          return NextResponse.json({ ok: false, canDetach: canDispatch, conflicts: [...assigned.map(row => ({
            date: row.shift_date, driverName: (Array.isArray(row.drivers) ? row.drivers[0] : row.drivers)?.name ?? "担当なし",
          })), ...spotUse.map(use => ({ date: use.date, driverName: use.name }))].sort((a, b) => a.date.localeCompare(b.date)) });
        }
        // 1回の更新でまとめて外す。確定済みの日が混ざっていればDBが全体を断り、期間も保存しない。
        if (assigned.length) {
          const { error } = await supabase
            // tenant-scope-ok: id は直上で自社コースのシフトに限って集めたもの
            .from("shifts").update({ vehicle_id: null, updated_at: new Date().toISOString() })
            .in("id", assigned.map(row => row.id)).eq("vehicle_id", vehicleId);
          if (error) throw error;
        }
        if (spotUse.length) {
          const { error } = await supabase
            // tenant-scope-ok: id は直上で自社の単発案件に限って集めたもの
            .from("spot_job_members").update({ vehicle_id: null }).in("id", spotUse.map(use => use.id)).eq("vehicle_id", vehicleId);
          if (error) throw error;
        }
        for (const row of assigned) void logShiftChange({ orgId: user.orgId, actorDriverId: user.driverId, action: "assign_vehicle",
          shiftDate: row.shift_date, courseId: row.course_id, cycleNo: row.cycle_no, slot: row.slot, before: { vehicleId }, after: { vehicleId: null, reason } });
      }
    }

    // 先に新しい期間を入れ、あとから古い日を消す。途中で失敗しても「使える車」に戻ってしまわない。
    if (days.length) {
      const { error } = await supabase.from("vehicle_loans")
        .upsert(days.map(day => ({ vehicle_id: vehicleId, loan_date: day, note: reason })), { onConflict: "vehicle_id,loan_date" });
      if (error) throw error;
    }
    const openEnded = period !== null && period.end === null;
    if (openEnded || (replace && replace.end === null)) {
      const { error } = await supabase.from("vehicles")
        .update({ is_unavailable: openEnded, unavailable_reason: openEnded ? reason : null, updated_at: new Date().toISOString() })
        .eq("id", vehicleId).eq("owner_org_id", user.orgId);
      if (error) throw error;
    }
    if (replace?.start && replace.end) {
      const kept = new Set(days);
      const removed = daysBetween(replace.start, replace.end).filter(day => day >= today && !kept.has(day));
      if (removed.length) {
        const { error } = await supabase.from("vehicle_loans").delete().eq("vehicle_id", vehicleId).in("loan_date", removed);
        if (error) throw error;
      }
    }

    void logShiftChange({ orgId: user.orgId, actorDriverId: user.driverId, action: period ? "loan_on" : "loan_off",
      shiftDate: days[0] ?? today, before: replace ? { vehicleId, ...replace } : null, after: period ? { vehicleId, reason, ...period } : { vehicleId } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return adminMutationError(error);
  }
}
