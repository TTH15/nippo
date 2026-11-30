"use client";

import { useEffect, useRef, useState } from "react";
import { CustomSelect } from "@/lib/components/CustomSelect";
import { CheckboxField } from "@/lib/components/CheckboxField";
import { ConfirmDialog } from "@/lib/components/ConfirmDialog";
import { DatePicker } from "@/lib/components/DatePicker";
import { dateToReportDateStr, reportDateStrToDate } from "@/lib/date";
import { groupFieldsByLabel, type ReportContentUnit } from "@/lib/reportContent";

// 編集で送信する 1 フィールド分の値（report_entries 縦持ち）
export type EditEntryValue = {
  unitId: string;
  fieldKey: string;
  valueNum: number | null;
  valueText: string | null;
};

type ReportData = {
  id?: string;
  report_date: string;
  submitted_at: string;
  carrier_name?: string | null;
  course_name?: string | null;
  cycle_label?: string | null;
  approved_at?: string | null;
  rejected_at?: string | null;
  content?: ReportContentUnit[];
};

type Entry = {
  driver: { id: string; name: string; display_name?: string | null };
  report: ReportData;
};

type EditForm = Record<string, string>;

interface EditReportModalProps {
  editingEntry: { entry: Entry; groupDate: string } | null;
  editForm: EditForm;
  setEditForm: (updater: (prev: EditForm) => EditForm) => void;
  savingEdit: boolean;
  saveError?: string | null;
  contentSaved?: boolean;
  onClose: () => void;
  onSave: (entries: EditEntryValue[] | undefined) => void;
}

// content の値を入力欄の文字列へ
function initialValues(units: ReportContentUnit[]): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  units.forEach((u) => {
    out[u.unitId] = {};
    u.fields.forEach((f) => {
      out[u.unitId][f.fieldKey] =
        f.inputType === "BOOL"
          ? f.valueText === "true" || f.valueNum === 1
            ? "true"
            : "false"
          : f.inputType === "INT"
            ? f.valueNum != null
              ? String(f.valueNum)
              : ""
            : (f.valueText ?? "");
    });
  });
  return out;
}

export default function EditReportModal({
  editingEntry,
  editForm,
  setEditForm,
  savingEdit,
  saveError,
  contentSaved = false,
  onClose,
  onSave,
}: EditReportModalProps) {
  const units = editingEntry?.entry.report.content ?? [];
  // 親は編集を閉じるたびにunmountする。再取得で編集中の値を上書きしない。
  const [values, setValues] = useState(() => initialValues(units));
  const initialForm = useRef(editForm);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const dirty = !contentSaved && (
    JSON.stringify(values) !== JSON.stringify(initialValues(units)) ||
    editForm.report_date !== initialForm.current.report_date ||
    editForm.status !== initialForm.current.status
  );
  const requestClose = () => {
    if (savingEdit) return;
    if (dirty) setConfirmDiscard(true);
    else onClose();
  };

  useEffect(() => {
    if (!editingEntry || (!dirty && !savingEdit)) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [editingEntry, dirty, savingEdit]);

  if (!editingEntry) return null;

  const statusValue = (editForm.status as "approved" | "rejected" | undefined) ?? undefined;

  const originalStatus = editingEntry.entry.report.approved_at ? "approved" : editingEntry.entry.report.rejected_at ? "rejected" : "";
  const effectiveStatus = statusValue || originalStatus;
  const actionLabel = effectiveStatus === "approved" ? "この内容で承認" : effectiveStatus === "rejected" ? "保存して却下" : "変更を保存";
  const retryLabel = effectiveStatus === "approved" ? "承認を再試行" : "却下を再試行";
  const inputsDisabled = savingEdit || contentSaved;
  const savingLabel = contentSaved
    ? effectiveStatus === "approved" ? "承認中..." : "却下中..."
    : effectiveStatus === "approved" ? "保存・承認中..." : effectiveStatus === "rejected" ? "保存・却下中..." : "保存中...";

  const reportDateValue =
    editForm.report_date && /^\d{4}-\d{2}-\d{2}$/.test(editForm.report_date)
      ? reportDateStrToDate(editForm.report_date)
      : undefined;

  const setVal = (unitId: string, fieldKey: string, v: string) =>
    setValues((prev) => ({
      ...prev,
      [unitId]: { ...prev[unitId], [fieldKey]: v },
    }));

  const buildEntries = (): EditEntryValue[] =>
    units.flatMap((u) =>
      u.fields.map((f) => {
        const raw = values[u.unitId]?.[f.fieldKey] ?? "";
        if (f.inputType === "INT") {
          return { unitId: u.unitId, fieldKey: f.fieldKey, valueNum: raw.trim() ? Number(raw) : 0, valueText: null };
        }
        if (f.inputType === "BOOL") {
          return { unitId: u.unitId, fieldKey: f.fieldKey, valueNum: null, valueText: raw === "true" ? "true" : "false" };
        }
        return { unitId: u.unitId, fieldKey: f.fieldKey, valueNum: null, valueText: raw };
      }),
    );

  const carrierName = editingEntry.entry.report.carrier_name;

  return (
    <>
      <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={requestClose}>
        <div role="dialog" aria-modal="true" aria-label="日報の編集" aria-busy={savingEdit} className="bg-white rounded-lg shadow-lg w-full max-w-lg max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
          <div className="p-6">
            <h2 className="text-lg font-semibold text-slate-900 mb-1">
              日報の編集 — {editingEntry.entry.driver.display_name ?? editingEntry.entry.driver.name}
              {carrierName ? <span className="text-sm font-normal text-slate-500"> / {carrierName}</span> : null}
            </h2>
            {editingEntry.entry.report.course_name && <div className="mb-2 text-sm font-medium text-slate-700">{editingEntry.entry.report.course_name} {editingEntry.entry.report.cycle_label}</div>}
            <p className="text-xs text-slate-500 mb-4">
              承認済みの日報を変更すると、売上・報酬も変わります。
            </p>
            {saveError ? (
              <div role="alert" className="mb-4 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
                {saveError}
              </div>
            ) : null}
            <fieldset disabled={inputsDisabled} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">日付</label>
                <DatePicker
                  ariaLabel="日付"
                  disabled={inputsDisabled}
                  value={reportDateValue}
                  onChange={(d) =>
                    setEditForm((f) => ({
                      ...f,
                      report_date: d ? dateToReportDateStr(d) : "",
                    }))
                  }
                  className="w-full"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">保存後の状態</label>
                <CustomSelect
                  ariaLabel="保存後の状態"
                  disabled={inputsDisabled}
                  options={[
                    { value: "", label: "変更しない" },
                    { value: "approved", label: "承認する" },
                    { value: "rejected", label: "却下する" },
                  ]}
                  value={statusValue ?? undefined}
                  onChange={(v) =>
                    setEditForm((f) => ({
                      ...f,
                      status: v,
                    }))
                  }
                  placeholder="変更しない"
                  clearable={false}
                  size="sm"
                />
                {effectiveStatus && <p className="mt-1 text-xs text-slate-500">
                  {effectiveStatus === "approved" ? "同じ日・同じドライバーの他の日報も承認します。" : "同じ日・同じドライバーの他の日報も却下します。"}
                </p>}
              </div>

              {units.length === 0 ? (
                <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-800">
                  この日報には編集できる報告項目がありません。
                </div>
              ) : (
                <div className="space-y-4">
                  {units.map((u) => (
                    <div key={u.unitId} className="rounded-lg border border-slate-200">
                      <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50 rounded-t-lg">
                        <span className="text-sm font-semibold text-slate-800">{u.unitName}</span>
                      </div>
                      <div className="p-4 space-y-4">
                        {groupFieldsByLabel(u.fields).map((g, gi) => (
                          <div key={`${u.unitId}-${gi}`}>
                            {g.label && (
                              <div className="text-xs font-semibold text-amber-600 mb-2">{g.label}</div>
                            )}
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              {g.fields.map((f) => {
                                const val = values[u.unitId]?.[f.fieldKey] ?? "";
                                if (f.inputType === "BOOL") {
                                  return (
                                    <CheckboxField
                                      key={f.fieldKey}
                                      label={f.label}
                                      checked={val === "true"}
                                      disabled={inputsDisabled}
                                      onCheckedChange={(checked) => setVal(u.unitId, f.fieldKey, checked ? "true" : "false")}
                                      variant="row"
                                    />
                                  );
                                }
                                const isInt = f.inputType === "INT";
                                return (
                                  <div key={f.fieldKey}>
                                    <label className="block text-xs font-medium text-slate-600 mb-1">{f.label}</label>
                                    <input
                                      aria-label={f.label}
                                      disabled={inputsDisabled}
                                      type={isInt ? "number" : f.inputType === "TIME" ? "time" : "text"}
                                      inputMode={isInt ? "numeric" : undefined}
                                      min={isInt ? 0 : undefined}
                                      placeholder={isInt ? "0" : ""}
                                      value={val}
                                      onChange={(e) => setVal(u.unitId, f.fieldKey, e.target.value)}
                                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded"
                                    />
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </fieldset>
            {dirty && <p role="status" className="mt-4 text-sm font-medium text-amber-700">未保存の変更があります</p>}
            <div className="flex flex-wrap justify-end gap-2 mt-6">
              <button
                type="button"
                onClick={requestClose}
                disabled={savingEdit}
                className="px-3 py-1.5 text-sm text-slate-600 hover:text-slate-800"
              >
                {contentSaved ? "閉じる" : "キャンセル"}
              </button>
              <button
                type="button"
                onClick={() => onSave(units.length ? buildEntries() : undefined)}
                disabled={savingEdit}
                className="px-4 py-1.5 bg-slate-800 text-white text-sm font-medium rounded hover:bg-slate-700 disabled:opacity-50"
              >
                {savingEdit ? savingLabel : contentSaved ? retryLabel : actionLabel}
              </button>
            </div>
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={confirmDiscard}
        title="変更を保存せず閉じますか？"
        message="変更した内容は保存・承認されません。"
        confirmLabel="変更を破棄して閉じる"
        cancelLabel="編集に戻る"
        onConfirm={onClose}
        onClose={() => setConfirmDiscard(false)}
      />
    </>
  );
}
