import { NextRequest, NextResponse } from "next/server";
import { requirePermission, isAuthError } from "@/server/auth";
import { resolveOrgId } from "@/server/db/tenant";
import { supabase } from "@/server/db/client";
import { parkingNoticeColumns, parkingNoticeFromRow } from "@/server/notifications/parkingNotice";
import { hasRecentCheckIn, loadAlertCandidates, loadAlertPeople, operatorAlertColumns, operatorAlertFromRow } from "@/server/notifications/operatorAlert";
import { OPERATOR_ALERT_DEFAULTS, type AlertCandidate, type AlertPerson, type OperatorAlertSettings } from "@/lib/notifications/operatorAlert";
import { PARKING_NOTICE_DEFAULTS, type ParkingNoticeSettings } from "@/lib/notifications/parkingNotice";

export const dynamic = "force-dynamic";

// ============================================================
// 自動配信の設定（roadmap-2026-07 E④ / notification-flow §5）。
// GET: 現在の設定（未作成なら既定値を返す＝行が無くても画面が壊れない）
// PUT: 更新（upsert）
// LINE 等へ送るものの既定は全て OFF。有効化は運営が明示的に行う。
// 駐車の記録の通知だけは、記録忘れで位置の共有が続かないよう既定で ON（端末内で出すだけ）。
// ============================================================

type Settings = {
  assignmentEnabled: boolean;
  assignmentSendAt: string; // "HH:MM"
  assignmentIncludeMeeting: boolean;
  assignmentIncludeVehicle: boolean;
  restDayEnabled: boolean;
  changeEnabled: boolean;
  /** org の月間 LINE 上限（通）。null=上限なし。複数org運用の土台。 */
  lineMonthlyLimit: number | null;
  /** 運営へのアラートを届ける人（drivers.id） */
  alertRecipientIds: string[];
  /** アラートの対象から外す人（drivers.id） */
  alertMutedDriverIds: string[];
} & ParkingNoticeSettings & OperatorAlertSettings;

const DEFAULTS: Settings = {
  assignmentEnabled: false,
  assignmentSendAt: "20:00",
  assignmentIncludeMeeting: true,
  assignmentIncludeVehicle: true,
  restDayEnabled: false,
  changeEnabled: false,
  lineMonthlyLimit: null,
  alertRecipientIds: [],
  alertMutedDriverIds: [],
  ...PARKING_NOTICE_DEFAULTS,
  ...OPERATOR_ALERT_DEFAULTS,
};

/** DB の time 型は "20:00:00" で返るため画面用に "20:00" へ丸める。 */
function toHHMM(value: string | null | undefined): string {
  if (!value) return DEFAULTS.assignmentSendAt;
  return value.slice(0, 5);
}

export async function GET(req: NextRequest) {
  const user = await requirePermission(req, "can_send_notifications");
  if (isAuthError(user)) return user;
  const orgId = await resolveOrgId(user.driverId);

  const { data, error } = await supabase
    .from("org_notification_settings")
    .select("*")
    .eq("org_id", orgId)
    .maybeSingle();
  if (error) {
    console.error("[notification-settings] 取得に失敗", error);
    return NextResponse.json({ error: "取得に失敗しました" }, { status: 500 });
  }

  let alertCandidates: AlertCandidate[];
  let alertPeople: AlertPerson[];
  let appCheckInSeen: boolean;
  try {
    const [candidates, people, seen] = await Promise.all([loadAlertCandidates(orgId), loadAlertPeople(orgId), hasRecentCheckIn(orgId)]);
    appCheckInSeen = seen;
    alertPeople = people;
    alertCandidates = candidates.map(({ id, name, lineLinked }) => ({ id, name, lineLinked }));
  } catch (e) {
    console.error("[notification-settings] アラートの対象者の取得に失敗", e);
    return NextResponse.json({ error: "取得に失敗しました" }, { status: 500 });
  }
  if (!data) return NextResponse.json({ settings: DEFAULTS, alertCandidates, alertPeople, appCheckInSeen });

  const selectable = new Set(alertCandidates.map((c) => c.id));
  const active = new Set(alertPeople.map((p) => p.id));
  return NextResponse.json({
    alertCandidates,
    alertPeople,
    appCheckInSeen,
    settings: {
      assignmentEnabled: data.assignment_enabled,
      assignmentSendAt: toHHMM(data.assignment_send_at as string),
      assignmentIncludeMeeting: data.assignment_include_meeting,
      assignmentIncludeVehicle: data.assignment_include_vehicle,
      restDayEnabled: data.rest_day_enabled,
      changeEnabled: data.change_enabled,
      lineMonthlyLimit: (data.line_monthly_limit as number | null) ?? null,
      // 退職した人・権限がなくなった人は選択から外して見せる
      alertRecipientIds: ((data.alert_recipient_ids as string[] | null) ?? []).filter((id) => selectable.has(id)),
      alertMutedDriverIds: ((data.alert_muted_driver_ids as string[] | null) ?? []).filter((id) => active.has(id)),
      ...parkingNoticeFromRow(data),
      ...operatorAlertFromRow(data),
    } satisfies Settings,
  });
}

export async function PUT(req: NextRequest) {
  const user = await requirePermission(req, "can_send_notifications");
  if (isAuthError(user)) return user;
  const orgId = await resolveOrgId(user.driverId);

  const input = (await req.json().catch(() => ({}))) as Partial<Settings>;

  // 送信時刻は "HH:MM" のみ受け付ける（不正値で cron が壊れないように）
  const sendAt = input.assignmentSendAt ?? DEFAULTS.assignmentSendAt;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(sendAt)) {
    return NextResponse.json({ error: "送信時刻の形式が不正です" }, { status: 400 });
  }

  // 月上限は 0 以上の整数 or null（上限なし）のみ
  const rawLimit = input.lineMonthlyLimit;
  let lineMonthlyLimit: number | null = null;
  if (rawLimit !== null && rawLimit !== undefined) {
    if (!Number.isInteger(rawLimit) || rawLimit < 0) {
      return NextResponse.json({ error: "月間上限は0以上の整数で入力してください" }, { status: 400 });
    }
    lineMonthlyLimit = rawLimit;
  }

  const parkingColumns = parkingNoticeColumns(input);
  if (!parkingColumns) return NextResponse.json({ error: "駐車の記録の通知を選び直してください" }, { status: 400 });

  const alertColumns = operatorAlertColumns(input);
  if (!alertColumns) return NextResponse.json({ error: "運営へのアラートを選び直してください" }, { status: 400 });
  if (input.alertRecipientIds !== undefined) {
    const ids = input.alertRecipientIds;
    if (!Array.isArray(ids)) return NextResponse.json({ error: "アラートを届ける人を選び直してください" }, { status: 400 });
    let selectable: Set<string>;
    try {
      selectable = new Set((await loadAlertCandidates(orgId)).map((c) => c.id));
    } catch (e) {
      console.error("[notification-settings] アラートを届ける人の取得に失敗", e);
      return NextResponse.json({ error: "保存に失敗しました" }, { status: 500 });
    }
    if (ids.some((id) => !selectable.has(id))) return NextResponse.json({ error: "アラートを届ける人を選び直してください" }, { status: 400 });
    alertColumns.alert_recipient_ids = [...new Set(ids)];
  }
  // 送られていない項目は保存済みの値のまま残るので、合わせた結果で確かめる
  if (["alert_check_in_enabled", "alert_parking_enabled", "alert_recipient_ids"].some((key) => key in alertColumns)) {
    const { data: saved, error: savedError } = await supabase.from("org_notification_settings").select("*").eq("org_id", orgId).maybeSingle();
    if (savedError) return NextResponse.json({ error: "保存に失敗しました" }, { status: 500 });
    const next = { ...saved, ...alertColumns };
    if ((next.alert_check_in_enabled || next.alert_parking_enabled) && !(next.alert_recipient_ids as string[] | null)?.length) {
      return NextResponse.json({ error: "アラートを届ける人を選んでください" }, { status: 400 });
    }
  }
  if (input.alertMutedDriverIds !== undefined) {
    const ids = input.alertMutedDriverIds;
    if (!Array.isArray(ids)) return NextResponse.json({ error: "鳴らさない人を選び直してください" }, { status: 400 });
    try {
      // 編集中に退職した人で保存が止まらないよう、在籍していない人は落とす
      const active = new Set(ids.length ? (await loadAlertPeople(orgId)).map((p) => p.id) : []);
      alertColumns.alert_muted_driver_ids = [...new Set(ids)].filter((id) => active.has(id));
    } catch (e) {
      console.error("[notification-settings] 鳴らさない人の確認に失敗", e);
      return NextResponse.json({ error: "保存に失敗しました" }, { status: 500 });
    }
  }

  const { error } = await supabase.from("org_notification_settings").upsert(
    {
      org_id: orgId,
      assignment_enabled: input.assignmentEnabled ?? DEFAULTS.assignmentEnabled,
      assignment_send_at: sendAt,
      assignment_include_meeting:
        input.assignmentIncludeMeeting ?? DEFAULTS.assignmentIncludeMeeting,
      assignment_include_vehicle:
        input.assignmentIncludeVehicle ?? DEFAULTS.assignmentIncludeVehicle,
      rest_day_enabled: input.restDayEnabled ?? DEFAULTS.restDayEnabled,
      change_enabled: input.changeEnabled ?? DEFAULTS.changeEnabled,
      line_monthly_limit: lineMonthlyLimit,
      ...parkingColumns,
      ...alertColumns,
      updated_at: new Date().toISOString(),
      updated_by: user.driverId,
    },
    { onConflict: "org_id" },
  );
  if (error) {
    console.error("[notification-settings] 保存に失敗", error);
    return NextResponse.json({ error: "保存に失敗しました" }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
