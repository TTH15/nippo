"use client";

import { useEffect, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCheck, faTriangleExclamation, faXmark } from "@fortawesome/free-solid-svg-icons";
import { Skeleton } from "@/lib/components/Skeleton";
import { ErrorDialog } from "@/lib/components/ErrorDialog";
import { Button } from "@/lib/ui/button";
import { apiFetch } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import { PersonChip } from "@/lib/components/EntityLabel";
import { SelectionToggle } from "@/lib/components/SelectionToggle";
import { OPERATOR_ALERT_CHOICES, type AlertCandidate, type AlertPerson, type OperatorAlertSettings } from "@/lib/notifications/operatorAlert";
import { MAX_REPEATS, PARKING_NOTICE_CHOICES, type ParkingNoticeSettings } from "@/lib/notifications/parkingNotice";

// ============================================================
// 自動配信の設定（notification-flow §3 モード1・2 / §5）。
// LINE 等へ送るものの既定は全て OFF。ここで有効にしたものだけが cron / イベントで自動送信される。
// 駐車の記録はドライバーのアプリが端末内で出す（既定 ON・LINE の通数は使わない）。
// ============================================================

type Settings = {
  assignmentEnabled: boolean;
  assignmentSendAt: string;
  assignmentIncludeMeeting: boolean;
  assignmentIncludeVehicle: boolean;
  restDayEnabled: boolean;
  changeEnabled: boolean;
  lineMonthlyLimit: number | null;
  alertRecipientIds: string[];
  alertMutedDriverIds: string[];
} & ParkingNoticeSettings & OperatorAlertSettings;

const minutesLabel = (minutes: number) =>
  minutes < 60 ? `${minutes}分` : minutes % 60 ? `${Math.floor(minutes / 60)}時間${minutes % 60}分` : `${minutes / 60}時間`;

/** 文の途中に置く選択欄。「終了予定から [1時間] たったら」 */
function InlineSelect({ label, before, after, value, values, format, disabled, onChange }: {
  label: string;
  before?: string;
  after?: string;
  value: number;
  values: readonly number[];
  format: (value: number) => string;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
      {before && <span>{before}</span>}
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="min-h-11 rounded-lg border border-slate-300 bg-white pl-3 text-sm text-slate-900 focus:border-slate-500 focus:outline-none disabled:bg-slate-50"
      >
        {values.map((v) => <option key={v} value={v}>{format(v)}</option>)}
      </select>
      {after && <span>{after}</span>}
    </div>
  );
}

/** ON/OFF 行。LINE 等へ送るものは説明を必ず添える（何が送られるのか分からないまま有効化させない）。 */
function ToggleRow({
  label,
  description,
  checked,
  disabled,
  onChange,
  children,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (v: boolean) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="border-b border-slate-100 py-4 last:border-b-0">
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-slate-800"
        />
        <span className="flex-1">
          <span className="block text-sm font-medium text-slate-800">{label}</span>
          {description && <span className="mt-0.5 block text-sm text-slate-500">{description}</span>}
        </span>
      </label>
      {checked && children && <div className="mt-3 pl-7">{children}</div>}
    </div>
  );
}

export function SettingsTab({ canWrite }: { canWrite: boolean }) {
  const { data, isInitialLoading, refresh } = useApi<{ settings: Settings; alertCandidates: AlertCandidate[]; alertPeople: AlertPerson[]; appCheckInSeen?: boolean }>(
    "/api/admin/notifications/settings",
    // フォーカス復帰の再検証で編集中のトグルが巻き戻らないようにする
    { revalidateOnFocus: false },
  );
  const [settings, setSettings] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  // 未保存の編集がある間はサーバー値で上書きしない（dirty フラグ・2026-08 監査）
  const dirtyRef = useRef(false);

  useEffect(() => {
    if (data?.settings && !dirtyRef.current) setSettings(data.settings);
  }, [data]);

  if (isInitialLoading || !settings) {
    return <Skeleton className="mt-4 h-64 w-full rounded-lg" />;
  }

  const update = (patch: Partial<Settings>) => {
    dirtyRef.current = true;
    setSettings((s) => (s ? { ...s, ...patch } : s));
    setSavedAt(null);
  };

  const candidates = data?.alertCandidates ?? [];
  const people = data?.alertPeople ?? [];
  const muted = people.filter((p) => settings.alertMutedDriverIds.includes(p.id));
  const alertOn = settings.alertCheckInEnabled || settings.alertParkingEnabled;
  const needsRecipient = alertOn && settings.alertRecipientIds.length === 0;
  const toggleRecipient = (id: string) => update({
    alertRecipientIds: settings.alertRecipientIds.includes(id)
      ? settings.alertRecipientIds.filter((v) => v !== id)
      : [...settings.alertRecipientIds, id],
  });

  const save = async () => {
    setSaving(true);
    try {
      await apiFetch("/api/admin/notifications/settings", {
        method: "PUT",
        body: JSON.stringify(settings),
      });
      dirtyRef.current = false; // 保存済み＝以降はサーバー値の同期を受け入れる
      setSavedAt(Date.now());
      void refresh(); // 保存は確定済み。再取得は待たない
    } catch (e) {
      setError({
        title: "保存に失敗しました",
        message: e instanceof Error ? e.message : "不明なエラーが発生しました",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="mt-4 rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-bold text-slate-700">自動配信</h2>
        <p className="mt-1 text-sm text-slate-500">
          有効にした通知が、条件を満たしたときに自動で送られます。手動の一斉配信とは別枠です。
        </p>

        <div className="mt-2">
          <ToggleRow
            label="翌日のアサイン通知"
            description="翌日シフトが入っている人に、コース・集合・車両を前日に送ります。"
            checked={settings.assignmentEnabled}
            disabled={!canWrite}
            onChange={(v) => update({ assignmentEnabled: v })}
          >
            <div className="space-y-3">
              <label className="flex items-center gap-2 text-sm text-slate-700">
                送信時刻
                <input
                  type="time"
                  value={settings.assignmentSendAt}
                  disabled={!canWrite}
                  onChange={(e) => update({ assignmentSendAt: e.target.value })}
                  className="rounded-lg border border-slate-300 px-2 py-1 text-sm text-slate-900 focus:border-slate-500 focus:outline-none disabled:bg-slate-50"
                />
                <span className="text-xs text-slate-400">（前日・日本時間）</span>
              </label>
              <div className="flex flex-col gap-2 sm:flex-row sm:gap-4">
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={settings.assignmentIncludeMeeting}
                    disabled={!canWrite}
                    onChange={(e) => update({ assignmentIncludeMeeting: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300 accent-slate-800"
                  />
                  集合場所・時刻を含める
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={settings.assignmentIncludeVehicle}
                    disabled={!canWrite}
                    onChange={(e) => update({ assignmentIncludeVehicle: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300 accent-slate-800"
                  />
                  車両ナンバーを含める
                </label>
              </div>
            </div>
          </ToggleRow>

          <ToggleRow
            label="休みの通知"
            description="翌日のシフトが入っていない人にも「明日は休みです」と送ります。"
            checked={settings.restDayEnabled}
            disabled={!canWrite}
            onChange={(v) => update({ restDayEnabled: v })}
          />

          <ToggleRow
            label="変更のお知らせ"
            description="通知を送ったあとに予定が変わったら、シフト管理の画面で知らせます。内容を確認して送信したときだけ届きます（自動では送りません）。"
            checked={settings.changeEnabled}
            disabled={!canWrite}
            onChange={(v) => update({ changeEnabled: v })}
          />
        </div>

        {settings.assignmentEnabled && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            <FontAwesomeIcon icon={faTriangleExclamation} className="mt-0.5 shrink-0" />
            <span>
              シフトが未確定のまま送信時刻を迎えると、その時点の内容で送られます。
              確定を送信時刻より前に済ませてください。
            </span>
          </div>
        )}

        <div className="mt-6 border-t border-slate-100 pt-4">
          <h3 className="text-sm font-bold text-slate-700">駐車の記録</h3>
          <p className="mt-0.5 text-sm text-slate-500">ドライバーのアプリにだけ出ます。変更は、次にアプリを開いたときから反映されます。</p>
          <ToggleRow
            label="登録車庫に停まったとき"
            checked={settings.parkingArrivalEnabled}
            disabled={!canWrite}
            onChange={(v) => update({ parkingArrivalEnabled: v })}
          >
            <InlineSelect label="停まってからの時間" before="停まって" after="たったら" value={settings.parkingArrivalMinutes}
              values={PARKING_NOTICE_CHOICES.parkingArrivalMinutes} format={minutesLabel} disabled={!canWrite}
              onChange={(v) => update({ parkingArrivalMinutes: v })} />
          </ToggleRow>
          <ToggleRow
            label="終了予定を過ぎても記録がないとき"
            checked={settings.parkingReminderEnabled}
            disabled={!canWrite}
            onChange={(v) => update({ parkingReminderEnabled: v })}
          >
            <div className="space-y-3">
              <InlineSelect label="終了予定からの時間" before="終了予定の" value={settings.parkingReminderMinutes}
                values={PARKING_NOTICE_CHOICES.parkingReminderMinutes} format={(v) => (v ? `${minutesLabel(v)}後` : "時刻ちょうど")} disabled={!canWrite}
                onChange={(v) => update({ parkingReminderMinutes: v })} />
              <InlineSelect label="終了予定がない日の時間" before="終了予定がない日は、稼働開始から" after="後" value={settings.parkingReminderWorkHours}
                values={PARKING_NOTICE_CHOICES.parkingReminderWorkHours} format={(v) => `${v}時間`} disabled={!canWrite}
                onChange={(v) => update({ parkingReminderWorkHours: v })} />
              <InlineSelect label="くり返し" before="くり返し" value={settings.parkingReminderRepeatMinutes}
                values={PARKING_NOTICE_CHOICES.parkingReminderRepeatMinutes} format={(v) => (v ? `${minutesLabel(v)}ごとに、あと${MAX_REPEATS}回まで` : "なし")} disabled={!canWrite}
                onChange={(v) => update({ parkingReminderRepeatMinutes: v })} />
            </div>
          </ToggleRow>
        </div>

        <div className="mt-6 border-t border-slate-100 pt-4">
          <h3 className="text-sm font-bold text-slate-700">運営へのアラート</h3>
          <ToggleRow
            label="出勤していない人がいるとき"
            description="集合時刻がない予定は対象外です。"
            checked={settings.alertCheckInEnabled}
            disabled={!canWrite}
            onChange={(v) => update({ alertCheckInEnabled: v })}
          >
            {data?.appCheckInSeen === false && (
              <div role="status" className="mb-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                <FontAwesomeIcon icon={faTriangleExclamation} className="mt-0.5 shrink-0" />
                <span>この30日、アプリで出勤した人がいません。このままでは、予定のある全員を知らせます。</span>
              </div>
            )}
            <InlineSelect label="集合時刻からの時間" before="集合時刻の" value={settings.alertCheckInMinutes}
              values={OPERATOR_ALERT_CHOICES.alertCheckInMinutes} format={(v) => (v ? `${minutesLabel(v)}後` : "時刻ちょうど")} disabled={!canWrite}
              onChange={(v) => update({ alertCheckInMinutes: v })} />
          </ToggleRow>
          <ToggleRow
            label="駐車の記録がない人がいるとき"
            checked={settings.alertParkingEnabled}
            disabled={!canWrite}
            onChange={(v) => update({ alertParkingEnabled: v })}
          >
            <div className="space-y-3">
              <InlineSelect label="アラートまでの終了予定からの時間" before="終了予定の" value={settings.alertParkingMinutes}
                values={OPERATOR_ALERT_CHOICES.alertParkingMinutes} format={(v) => `${minutesLabel(v)}後`} disabled={!canWrite}
                onChange={(v) => update({ alertParkingMinutes: v })} />
              <InlineSelect label="アラートまでの終了予定がない日の時間" before="終了予定がない日は、稼働開始から" after="後" value={settings.alertParkingWorkHours}
                values={OPERATOR_ALERT_CHOICES.alertParkingWorkHours} format={(v) => `${v}時間`} disabled={!canWrite}
                onChange={(v) => update({ alertParkingWorkHours: v })} />
            </div>
          </ToggleRow>
          {alertOn && (
            <fieldset disabled={!canWrite} aria-labelledby="alert-recipients" className="py-4 disabled:opacity-60">
              <p id="alert-recipients" className="text-sm font-medium text-slate-800">届ける人</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {candidates.map((c) => (
                  <SelectionToggle key={c.id} selected={settings.alertRecipientIds.includes(c.id)} onClick={() => toggleRecipient(c.id)}>
                    {c.name}{!c.lineLinked && <span className="ml-1.5 font-normal opacity-70">LINE未連携</span>}
                  </SelectionToggle>
                ))}
              </div>
              {candidates.length === 0 && <p className="mt-2 text-sm text-slate-500">車両の閲覧権限を持つ人がいません。</p>}
              {needsRecipient && candidates.length > 0 && <p className="mt-2 text-sm text-red-600">届ける人を選んでください</p>}
            </fieldset>
          )}
          {alertOn && (
            <fieldset disabled={!canWrite} aria-labelledby="alert-muted" className="border-t border-slate-100 py-4 disabled:opacity-60">
              <p id="alert-muted" className="text-sm font-medium text-slate-800">鳴らさない人</p>
              {muted.length > 0 && (
                <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                  {muted.map((p) => (
                    <li key={p.id} className="flex min-w-0 max-w-full items-center">
                      <PersonChip name={p.name} />
                      <button type="button" aria-label={`${p.name}を鳴らさない人から外す`}
                        onClick={() => update({ alertMutedDriverIds: settings.alertMutedDriverIds.filter((id) => id !== p.id) })}
                        className="flex size-11 shrink-0 items-center justify-center rounded-full text-slate-400 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 sm:size-9">
                        <FontAwesomeIcon icon={faXmark} className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <select aria-label="鳴らさない人を追加" value="" disabled={!canWrite || muted.length === people.length}
                onChange={(e) => update({ alertMutedDriverIds: [...settings.alertMutedDriverIds, e.target.value] })}
                className="mt-2 min-h-11 w-full max-w-60 rounded-lg border border-slate-300 bg-white pl-3 text-sm text-slate-900 focus:border-slate-500 focus:outline-none disabled:bg-slate-50">
                <option value="" disabled>人を追加</option>
                {people.filter((p) => !settings.alertMutedDriverIds.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </fieldset>
          )}
        </div>

        {/* org 別 LINE 上限（複数org運用の土台）。空欄=上限なし。 */}
        <div className="mt-6 border-t border-slate-100 pt-4">
          <h3 className="text-sm font-medium text-slate-800">LINE 月間上限</h3>
          <p className="mt-0.5 text-sm text-slate-500">
            この会社が今月LINEで送れる通数の上限です。空欄なら上限なし。
          </p>
          <label className="mt-2 flex items-center gap-2 text-sm text-slate-700">
            <input
              type="number"
              min={0}
              step={100}
              value={settings.lineMonthlyLimit ?? ""}
              disabled={!canWrite}
              onChange={(e) =>
                update({
                  lineMonthlyLimit: e.target.value === "" ? null : Math.max(0, Number(e.target.value)),
                })
              }
              placeholder="上限なし"
              className="w-32 rounded-lg border border-slate-300 px-2 py-1 text-sm text-slate-900 focus:border-slate-500 focus:outline-none disabled:bg-slate-50"
            />
            通 / 月
          </label>
        </div>

        <div className="mt-4 flex items-center justify-end gap-3">
          {savedAt && <span className="inline-flex items-center gap-1.5 text-sm text-emerald-600"><FontAwesomeIcon icon={faCheck} className="h-3 w-3" />保存しました</span>}
          <Button size="touch" onClick={save} disabled={!canWrite || saving || needsRecipient}>
            {saving ? "保存中..." : "保存"}
          </Button>
        </div>
        {!canWrite && (
          <p className="mt-2 text-sm text-slate-500">このロールには設定を変更する権限がありません。</p>
        )}
      </div>

      <ErrorDialog
        open={!!error}
        title={error?.title ?? ""}
        message={error?.message ?? ""}
        onClose={() => setError(null)}
      />
    </>
  );
}
