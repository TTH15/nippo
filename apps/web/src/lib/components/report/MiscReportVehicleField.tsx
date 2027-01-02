"use client";

import { useState } from "react";
import type { ReportField, VehicleMode, VehiclePlateData as Vehicle } from "@repo/core/types";
import { useBodyScrollLock } from "@/lib/hooks/useBodyScrollLock";
import { Skeleton } from "@/lib/components/Skeleton";
import { VehiclePlate } from "@/lib/components/VehiclePlate";

type VehicleField = { type: "vehicle"; label: string; required: boolean };
type MiscReportField = VehicleField | { type: "answer"; field: ReportField };

/** vehicleMode から表示用項目を生成する。車両は answers ではなく、従来通り vehicleId で送る。 */
export function buildMiscReportFields(kind: { vehicleMode: VehicleMode; fields: ReportField[] }): MiscReportField[] {
  const answers: MiscReportField[] = kind.fields.map((field) => ({ type: "answer", field }));
  return kind.vehicleMode === "none"
    ? answers
    : [{ type: "vehicle", label: "実施車両", required: kind.vehicleMode === "required" }, ...answers];
}

type Props = {
  field: VehicleField;
  selectedVehicleId: string | null;
  displayedVehicles: Vehicle[];
  vehicleCandidates: Vehicle[];
  vehiclesLoading: boolean;
  vehiclesError: unknown;
  refreshVehicles: () => unknown;
  onChange: (id: string | null) => void;
  onChooseOther: (vehicle: Vehicle) => void;
};

export function MiscReportVehicleField({
  field, selectedVehicleId, displayedVehicles, vehicleCandidates, vehiclesLoading, vehiclesError,
  refreshVehicles, onChange, onChooseOther,
}: Props) {
  const [showVehicleModal, setShowVehicleModal] = useState(false);
  const [confirmVehicle, setConfirmVehicle] = useState<Vehicle | null>(null);
  useBodyScrollLock(showVehicleModal);
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-medium text-slate-700">{field.label}{!field.required && "（任意）"}</legend>
      {!field.required && (
        <button type="button" aria-pressed={selectedVehicleId === null} onClick={() => onChange(null)}
          className={`mb-2 min-h-11 rounded-lg border px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-slate-400 ${selectedVehicleId === null ? "border-slate-900 bg-slate-100 text-slate-900" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}>
          車両なし
        </button>
      )}
      {vehiclesLoading ? (
        <div>
          <div className="flex gap-2 overflow-x-auto pb-2">
            {[1, 2].map((i) => (
              <Skeleton key={i} className="h-24 w-40 flex-shrink-0 rounded-lg" />
            ))}
          </div>
        </div>
      ) : (
        <div>
          {vehiclesError ? (
            <div className="text-xs text-red-600" role="alert">
              車両を取得できませんでした。
              <button type="button" onClick={() => void refreshVehicles()} className="ml-2 underline">再読み込み</button>
            </div>
          ) : displayedVehicles.length > 0 ? (
            <div className="space-y-2">
              <div className="flex gap-2 overflow-x-auto">
                {displayedVehicles.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => onChange(v.id)}
                    aria-pressed={selectedVehicleId === v.id}
                    className={`flex-shrink-0 w-52 rounded-lg border px-1 pt-1 pb-2 ${
                      selectedVehicleId === v.id
                        ? "border-slate-900"
                        : "border-slate-200 hover:border-slate-400"
                    }`}
                  >
                    <div className="w-[200px] mx-auto">
                      <VehiclePlate
                        vehicle={v}
                        selected={selectedVehicleId === v.id}
                        glow={false}
                        className="w-full max-w-[200px]"
                      />
                    </div>
                  </button>
                ))}
              </div>
              {vehicleCandidates.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setShowVehicleModal(true);
                    setConfirmVehicle(null);
                  }}
                  className="px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                >
                  他の車両を選択
                </button>
              )}
            </div>
          ) : field.required ? (
            <div className="text-xs text-slate-500">
              選択可能な車両がありません。管理者に連絡してください。
            </div>
          ) : null}
        </div>
      )}
      {showVehicleModal && (
        <div
          className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4"
          onClick={() => {
            setShowVehicleModal(false);
            setConfirmVehicle(null);
          }}
        >
          <div className="bg-white rounded-xl shadow-lg max-w-md w-full p-5" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-sm font-semibold text-slate-900 mb-2">他の車両を選択</h2>
            <p className="text-xs text-slate-500 mb-4">報告に紐づける車両を選択してください。</p>
            {vehicleCandidates.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">選択できる車両がありません。</p>
            ) : (
              <>
                <div className="flex items-center overflow-x-auto pb-2 gap-2">
                  {vehicleCandidates.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setConfirmVehicle(v)}
                      className={`flex-shrink-0 w-52 rounded-lg border px-1 pt-1 pb-2 ${
                        confirmVehicle?.id === v.id
                          ? "border-slate-900"
                          : "border-slate-200 hover:border-slate-400"
                      }`}
                    >
                      <div className="w-[200px] mx-auto">
                        <VehiclePlate vehicle={v} glow={false} className="w-full max-w-[200px]" />
                      </div>
                    </button>
                  ))}
                </div>
                {confirmVehicle && (
                  <div className="mt-2 border-t border-slate-200 pt-3">
                    <p className="text-xs text-slate-700 mb-2">この車両で正しいですか？</p>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmVehicle(null)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-800"
                      >
                        戻る
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!confirmVehicle) return;
                          onChooseOther(confirmVehicle);
                          setShowVehicleModal(false);
                          setConfirmVehicle(null);
                        }}
                        className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-slate-800 text-white hover:bg-slate-700"
                      >
                        この車両を使う
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setShowVehicleModal(false);
                  setConfirmVehicle(null);
                }}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-800"
              >
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}
    </fieldset>
  );
}
