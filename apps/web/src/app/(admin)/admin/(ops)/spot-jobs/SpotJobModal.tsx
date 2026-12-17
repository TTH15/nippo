"use client";

import { useMemo, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faPlus, faXmark, faUserPlus } from "@fortawesome/free-solid-svg-icons";
import { hasCapability } from "@/lib/capabilities";
import { DatePicker } from "@/lib/components/DatePicker";
import { CustomSelect } from "@/lib/components/CustomSelect";
import { ConfirmDialog } from "@/lib/components/ConfirmDialog";
import { EditorModal } from "@/lib/components/EditorModal";
import { VehiclePlatePicker } from "@/lib/components/VehiclePlatePicker";
import { UNAVAILABILITY_KEY } from "@/lib/components/VehicleUnavailabilityEditor";
import { coversDate, type UnavailablePeriod } from "@/lib/vehicleUnavailability";
import { useApi } from "@/lib/useApi";
import { Button } from "@/lib/ui/button";
import { TimePicker } from "@/lib/ui/time-picker";
import { reportDateStrToDate, dateToReportDateStr, todayJST } from "@/lib/date";
import {
  STATUS_LABEL,
  type MemberCandidate,
  type SpotJob,
  type SpotJobSavePayload,
  type SpotJobStatus,
  type SpotVehicle,
} from "./types";

// 参加者の下書き行。type="driver" は登録メンバー（正規/ゲスト）の選択、
// type="name" は「名前だけの同行者」（work-model §3: display_name のみの行）。
type MemberDraft = {
  id?: string;
  key: string;
  type: "driver" | "name";
  driverId: string;
  displayName: string;
  payAmount: string;
  vehicleId: string;
};

let draftSeq = 0;
const nextKey = () => `m${draftSeq++}`;
const blankMember = (patch: Partial<MemberDraft> = {}): MemberDraft =>
  ({ key: nextKey(), type: "driver", driverId: "", displayName: "", payAmount: "", vehicleId: "", ...patch });

function toDrafts(job: SpotJob | undefined, defaultDriverId = ""): MemberDraft[] {
  if (!job) return [blankMember({ driverId: defaultDriverId })];
  return job.members.map((m) => ({
    id: m.id,
    key: nextKey(),
    type: m.driverId ? "driver" : "name",
    driverId: m.driverId ?? "",
    displayName: m.displayName ?? "",
    payAmount: m.payAmount != null ? String(m.payAmount) : "",
    vehicleId: m.vehicleId ?? "",
  }));
}

export function SpotJobModal({
  mode,
  initial,
  defaultDate,
  defaultDriverId,
  drivers,
  vehicles,
  usedByOn,
  onSave,
  onDelete,
  onClose,
  createGuest,
}: {
  mode: "create" | "edit";
  initial?: SpotJob;
  defaultDate: string; // YYYY-MM-DD（create 時の初期日付）
  /** create 時に最初から入れておく人 */
  defaultDriverId?: string;
  drivers: MemberCandidate[];
  vehicles: SpotVehicle[];
  /** その日のシフトで使っている車 → 名前（表示期間の外は分からないので undefined） */
  usedByOn?: (date: string) => Map<string, string> | undefined;
  onSave: (payload: SpotJobSavePayload) => Promise<void>;
  onDelete?: () => Promise<void>;
  onClose: () => void;
  createGuest: (name: string) => Promise<MemberCandidate>;
}) {
  const finance = hasCapability("can_view_sales") && hasCapability("can_view_profit");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [date, setDate] = useState<Date | undefined>(reportDateStrToDate(initial?.jobDate ?? defaultDate));
  const [meetingTime, setMeetingTime] = useState<string | null>(initial?.meetingTime ?? null);
  const [endTime, setEndTime] = useState<string | null>(initial?.endTime ?? null);
  const [meetingPlace, setMeetingPlace] = useState(initial?.meetingPlace ?? "");
  const [clientName, setClientName] = useState(initial?.clientName ?? "");
  const [billingAmount, setBillingAmount] = useState(initial?.billingAmount != null ? String(initial.billingAmount) : "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [status, setStatus] = useState<SpotJobStatus>(initial?.status ?? "planned");
  const [members, setMembers] = useState<MemberDraft[]>(() => toDrafts(initial, defaultDriverId));
  const [guestName, setGuestName] = useState("");
  const [guestBusy, setGuestBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { data: unavailability } = useApi<{ periods: UnavailablePeriod[] }>(UNAVAILABILITY_KEY);

  const driverOptions = useMemo(
    () => drivers.map((d) => ({ value: d.id, label: d.isGuest ? `${d.name}（ゲスト）` : d.name })),
    [drivers],
  );

  const day = date ? dateToReportDateStr(date) : "";
  const vehicleOptions = useMemo(() => {
    const usedBy = usedByOn?.(day);
    const periods = (unavailability?.periods ?? []).filter((p) => day >= todayJST() && coversDate(p, day));
    const picked = new Set(members.map((m) => m.vehicleId));
    return vehicles
      .filter((v) => !v.is_disposed || picked.has(v.id))
      .map((v) => {
        const reason = periods.find((p) => p.vehicleId === v.id)?.reason;
        const user = usedBy?.get(v.id);
        return {
          vehicle: { ...v, is_unavailable: false },
          name: [v.manufacturer, v.brand].filter(Boolean).join(" "),
          description: reason ?? (user ? `${user} 使用` : undefined),
          disabled: !!reason,
        };
      });
  }, [vehicles, unavailability, usedByOn, day, members]);

  const setMember = (key: string, patch: Partial<MemberDraft>) =>
    setMembers((prev) => prev.map((m) => (m.key === key ? { ...m, ...patch } : m)));
  const removeMember = (key: string) => setMembers((prev) => prev.filter((m) => m.key !== key));

  async function addGuest() {
    const name = guestName.trim();
    if (!name || guestBusy) return;
    setGuestBusy(true);
    setError(null);
    try {
      const guest = await createGuest(name);
      setMembers((prev) => [
        ...prev.filter((m) => m.type !== "driver" || m.driverId || m.vehicleId || m.payAmount),
        blankMember({ driverId: guest.id }),
      ]);
      setGuestName("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "ゲストの作成に失敗しました");
    } finally {
      setGuestBusy(false);
    }
  }

  async function save() {
    if (saving) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("案件名を入力してください");
      return;
    }
    if (!date) {
      setError("日付を選択してください");
      return;
    }
    if (members.some((m) => m.vehicleId && !(m.type === "driver" ? m.driverId : m.displayName.trim()))) {
      setError("車両を使う人を選んでください");
      return;
    }
    const payload: SpotJobSavePayload = {
      title: trimmedTitle,
      jobDate: dateToReportDateStr(date),
      meetingPlace: meetingPlace.trim() || null,
      meetingTime,
      endTime,
      clientName: clientName.trim() || null,
      ...(finance ? { billingAmount: billingAmount.trim() === "" ? null : Number(billingAmount) } : {}),
      expectedVersion: initial?.updatedAt,
      note: note.trim() || null,
      status,
      members: members
        .filter((m) => (m.type === "driver" ? m.driverId : m.displayName.trim()))
        .map((m) => ({
          ...(m.id ? { id: m.id } : {}),
          driverId: m.type === "driver" ? m.driverId : null,
          displayName: m.type === "name" ? m.displayName.trim() : null,
          vehicleId: m.vehicleId || null,
          ...(finance ? { payAmount: m.payAmount.trim() === "" ? null : Number(m.payAmount) } : {}),
        })),
    };
    setSaving(true);
    setError(null);
    try {
      await onSave(payload);
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存に失敗しました");
      setSaving(false);
    }
  }

  return (
    <EditorModal
      title={mode === "create" ? "単発案件を追加" : "単発案件を編集"}
      variant="shift"
      trapFocus
      dismissible={!saving}
      onClose={onClose}
      footer={
        <div className="space-y-2">
          {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
          <div className="flex items-center justify-end gap-2">
          {onDelete && (
            <Button variant="ghost" disabled={saving} onClick={() => setConfirmDelete(true)} className="mr-auto text-slate-500">削除</Button>
          )}
          <Button variant="outline" disabled={saving} onClick={onClose}>キャンセル</Button>
          <Button disabled={saving} onClick={save}>{saving ? "保存中…" : "保存"}</Button>
          </div>
        </div>
      }
    >
        <div className="space-y-4 text-sm">
          <Field label="案件名">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-2 py-1.5 border border-slate-300 rounded"
              placeholder="例: ○○倉庫 引越し応援"
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="日付">
              <DatePicker displayFormat="M月d日（E）" value={date} onChange={(d) => d && setDate(d)} />
            </Field>
            <Field label="状態">
              <CustomSelect
                size="sm"
                clearable={false}
                value={status}
                onChange={(v) => setStatus(v as SpotJobStatus)}
                options={(Object.keys(STATUS_LABEL) as SpotJobStatus[]).map((s) => ({
                  value: s,
                  label: STATUS_LABEL[s],
                }))}
              />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="集合時刻">
              <TimePicker value={meetingTime} onChange={setMeetingTime} placeholder="--:--" />
            </Field>
            <Field label="終業時刻">
              <TimePicker value={endTime} onChange={setEndTime} placeholder="--:--" />
            </Field>
          </div>

          <Field label="集合場所">
            <input
              value={meetingPlace}
              onChange={(e) => setMeetingPlace(e.target.value)}
              className="w-full px-2 py-1.5 border border-slate-300 rounded"
              placeholder="例: ○○センター 北口"
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="依頼元（任意）">
              <input
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                className="w-full px-2 py-1.5 border border-slate-300 rounded"
                placeholder="例: ○○運輸"
              />
            </Field>
            {finance && <Field label="請求額（参考・円）">
              <input
                type="number"
                min={0}
                value={billingAmount}
                onChange={(e) => setBillingAmount(e.target.value)}
                className="w-full px-2 py-1.5 border border-slate-300 rounded text-right"
                placeholder="未定"
              />
            </Field>}
          </div>

          {/* 参加者 */}
          <div>
            <div className="block text-[11px] font-medium text-slate-500 mb-1">参加者</div>
            <div className="divide-y divide-slate-100">
              {members.map((m, index) => (
                <div key={m.key} className="space-y-1.5 py-3 first:pt-0">
                  <div className="flex items-center gap-1.5">
                    <div className="min-w-0 flex-1">
                      {m.type === "driver" ? (
                        <CustomSelect
                          size="sm"
                          clearable={false}
                          value={m.driverId || undefined}
                          onChange={(v) => setMember(m.key, { driverId: v, ...(v !== m.driverId ? { id: undefined } : {}) })}
                          options={driverOptions}
                          placeholder="メンバーを選択"
                        />
                      ) : (
                        <input
                          aria-label={`参加者${index + 1}の名前`}
                          value={m.displayName}
                          onChange={(e) => setMember(m.key, { displayName: e.target.value, id: undefined })}
                          className="w-full px-2 py-1.5 border border-slate-300 rounded"
                          placeholder="名前"
                        />
                      )}
                    </div>
                    {finance && <input
                      type="number"
                      min={0}
                      aria-label={`参加者${index + 1}の日当（参考・円）`}
                      value={m.payAmount}
                      onChange={(e) => setMember(m.key, { payAmount: e.target.value })}
                      className="w-24 px-2 py-1.5 border border-slate-300 rounded text-right"
                      placeholder="日当"
                      title="日当（参考・円）"
                    />}
                    <button
                      type="button"
                      onClick={() => removeMember(m.key)}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      aria-label={`参加者${index + 1}を外す`}
                    >
                      <FontAwesomeIcon icon={faXmark} className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <VehiclePlatePicker
                    label={`参加者${index + 1}の車両`}
                    value={m.vehicleId}
                    options={vehicleOptions}
                    onChange={(vehicleId) => setMember(m.key, { vehicleId })}
                  />
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2 text-xs">
              {([["driver", "メンバー"], ["name", "名前だけ"]] as const).map(([type, label]) => (
                <button
                  key={type}
                  type="button"
                  aria-label={`${label}を追加`}
                  onClick={() => setMembers((prev) => [...prev, blankMember({ type })])}
                  className="inline-flex min-h-9 items-center rounded-lg border border-dashed border-slate-300 px-3 text-slate-600 hover:bg-slate-50"
                >
                  <FontAwesomeIcon icon={faPlus} className="mr-1.5 h-3 w-3" />
                  {label}
                </button>
              ))}
            </div>
            {/* ゲスト登録: 繰り返し来る人を選択肢に昇格させる（名前だけで作成・ログイン不可） */}
            <div className="mt-2 flex items-center gap-1.5">
              <input
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addGuest()}
                className="flex-1 px-2 py-1.5 border border-slate-200 rounded text-xs"
                aria-label="ゲストの名前"
                placeholder="ゲストの名前"
              />
              <button
                onClick={addGuest}
                disabled={guestBusy || !guestName.trim()}
                className="shrink-0 px-2.5 py-1.5 text-[11px] rounded border border-slate-300 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
              >
                <FontAwesomeIcon icon={faUserPlus} className="mr-1 w-3 h-3" />
                ゲスト登録
              </button>
            </div>
          </div>

          <Field label="メモ（任意）">
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              className="w-full px-2 py-1.5 border border-slate-300 rounded resize-none"
              placeholder="持ち物・注意事項など"
            />
          </Field>
        </div>
        <ConfirmDialog
          open={confirmDelete}
          message={`「${initial?.title ?? ""}」を削除しますか？`}
          confirmLabel="削除"
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            setConfirmDelete(false);
            setSaving(true);
            setError(null);
            try {
              await onDelete?.();
            } catch (e) {
              setError(e instanceof Error ? e.message : "削除できませんでした");
              setSaving(false);
            }
          }}
        />
    </EditorModal>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-[11px] font-medium text-slate-500 mb-1">{label}</label>
      {children}
    </div>
  );
}
