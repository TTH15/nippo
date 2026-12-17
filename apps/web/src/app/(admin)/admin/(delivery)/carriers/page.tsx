"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronLeft, faChevronRight, faPen } from "@fortawesome/free-solid-svg-icons";
import Link from "next/link";
import { AdminLayout } from "@/lib/components/AdminLayout";
import { Skeleton } from "@/lib/components/Skeleton";
import { apiFetch } from "@/lib/api";
import { carrierIcon } from "@/lib/carrierIcon";
import { useApi } from "@/lib/useApi";
import { hasCapability } from "@/lib/capabilities";
import { FieldEditor, INPUT_TYPE_LABEL, NameEditor, type FieldDraft, type InputType } from "./CarrierEditors";
import { CourseGroupsCard } from "./CourseGroupsCard";
import { addButtonClass, addIcon, SettingCard } from "./SettingCard";

type BillingType = "PER_PIECE" | "FIXED";

type Field = {
  id: string;
  unit_id: string;
  field_key: string;
  label: string;
  input_type: InputType;
  group_label: string | null;
  is_billable: boolean;
  required: boolean;
  sort_order: number;
};
type Unit = { id: string; carrier_id: string; name: string; code: string | null; billing_type: BillingType; sort_order: number; active: boolean; fields: Field[] };
type Carrier = { id: string; name: string; code: string | null; sort_order: number; active: boolean; units: Unit[] };
type ImageTemplateRow = { id: string; carrier_id: string | null; name: string; version: number; status: string };

const badge = "whitespace-nowrap rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600";
const TEMPLATE_STATUS: Record<string, string> = { active: "運用中", draft: "編集中" };

export default function CarriersPage() {
  const [canWrite, setCanWrite] = useState(false);
  const [canEditCourses, setCanEditCourses] = useState(false);
  const [carriers, setCarriers] = useState<Carrier[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // 左右に並ばない幅では、キャリアの一覧と中身を1つずつ出す
  const [opened, setOpened] = useState(false);

  // 編集画面。対象（carrier / unit / field）が無ければ追加。
  const [carrierModal, setCarrierModal] = useState<{ carrier?: Carrier } | null>(null);
  const [unitModal, setUnitModal] = useState<{ carrierId: string; unit?: Unit } | null>(null);
  const [fieldModal, setFieldModal] = useState<{ unitId: string; field?: Field } | null>(null);

  useEffect(() => {
    setCanWrite(hasCapability("can_manage_carriers"));
    setCanEditCourses(hasCapability("can_manage_courses"));
  }, []);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("carrier")) setOpened(true);
  }, []);

  // SWR でキャッシュし、遷移をまたいで保持する（再訪時の点滅をなくす）。
  const {
    data: carriersData,
    error: carriersError,
    isInitialLoading,
    mutate: mutateCarriers,
  } = useApi<{ carriers: Carrier[] }>("/api/admin/carriers");
  const loading = isInitialLoading;

  useEffect(() => {
    if (!carriersData) return;
    const list = carriersData.carriers ?? [];
    setCarriers(list);
    // コース管理のキャリア名からは ?carrier= 付きで開く
    const linked = new URLSearchParams(window.location.search).get("carrier");
    setSelectedId((prev) => (list.find((c) => c.id === prev) ?? list.find((c) => c.id === linked) ?? list[0])?.id ?? null);
  }, [carriersData]);

  // 書き込み後の再取得（旧 load の代替）。
  const load = useCallback(() => mutateCarriers(), [mutateCarriers]);

  const selected = useMemo(() => carriers.find((c) => c.id === selectedId) ?? null, [carriers, selectedId]);

  // 画像の様式はキャリアの画面を読む設定。報告項目と同じ場所から辿れるようにする
  const { data: templateData } = useApi<{ templates: ImageTemplateRow[]; unavailable?: boolean }>(
    "/api/admin/report-image-templates",
  );
  const carrierTemplates = useMemo(
    () => (templateData?.templates ?? []).filter((template) => template.carrier_id === selectedId),
    [templateData, selectedId],
  );

  // --- 保存系 ---
  // 編集（PATCH）はレスポンスの更新後行をキャッシュへ直接反映する
  // （1項目の変更でキャリア木まるごと再取得しない・2026-08 監査）。
  // 作成（POST）は新規行のツリー位置・採番があるため従来どおり再取得する。
  const applyCarrierPatch = (updated: Partial<Carrier> & { id: string }) => {
    void mutateCarriers(
      (prev) =>
        prev
          ? {
              carriers: prev.carriers.map((c) =>
                c.id === updated.id ? { ...c, ...updated, units: c.units } : c,
              ),
            }
          : prev,
      { revalidate: false },
    );
  };
  const applyUnitPatch = (updated: Partial<Unit> & { id: string }) => {
    void mutateCarriers(
      (prev) =>
        prev
          ? {
              carriers: prev.carriers.map((c) => ({
                ...c,
                units: c.units.map((u) =>
                  u.id === updated.id ? { ...u, ...updated, fields: u.fields } : u,
                ),
              })),
            }
          : prev,
      { revalidate: false },
    );
  };
  const applyFieldPatch = (updated: Partial<Field> & { id: string }) => {
    void mutateCarriers(
      (prev) =>
        prev
          ? {
              carriers: prev.carriers.map((c) => ({
                ...c,
                units: c.units.map((u) => ({
                  ...u,
                  fields: u.fields.map((f) => (f.id === updated.id ? { ...f, ...updated } : f)),
                })),
              })),
            }
          : prev,
      { revalidate: false },
    );
  };

  // 失敗は投げたままにし、開いている編集画面が理由を出す。
  async function saveCarrier(name: string) {
    const carrier = carrierModal?.carrier;
    if (!carrier) {
      const res = await apiFetch<{ carrier?: Carrier }>("/api/admin/carriers", { method: "POST", body: JSON.stringify({ name }) });
      await load();
      if (res?.carrier) open(res.carrier.id);
      return;
    }
    const res = await apiFetch<{ carrier: Carrier }>(`/api/admin/carriers/${carrier.id}`, { method: "PATCH", body: JSON.stringify({ name }) });
    if (res?.carrier) applyCarrierPatch(res.carrier);
    else void load();
  }
  async function saveUnit(name: string) {
    if (!unitModal) return;
    const { unit, carrierId } = unitModal;
    if (!unit) {
      await apiFetch("/api/admin/units", { method: "POST", body: JSON.stringify({ carrier_id: carrierId, name, billing_type: "PER_PIECE" }) });
      await load();
      return;
    }
    const res = await apiFetch<{ unit: Unit }>(`/api/admin/units/${unit.id}`, { method: "PATCH", body: JSON.stringify({ name, billing_type: unit.billing_type }) });
    if (res?.unit) applyUnitPatch(res.unit);
    else void load();
  }
  async function saveField(d: FieldDraft) {
    if (!fieldModal) return;
    const { field, unitId } = fieldModal;
    const body = { label: d.label, input_type: d.inputType, group_label: d.groupLabel || null, is_billable: d.isBillable, required: d.required };
    if (!field) {
      await apiFetch("/api/admin/unit-fields", { method: "POST", body: JSON.stringify({ ...body, unit_id: unitId }) });
      await load();
      return;
    }
    const res = await apiFetch<{ field: Field }>(`/api/admin/unit-fields/${field.id}`, { method: "PATCH", body: JSON.stringify(body) });
    if (res?.field) applyFieldPatch(res.field);
    else void load();
  }
  const removal = (message: string, path: string) => ({
    message,
    run: async () => {
      await apiFetch(path, { method: "DELETE" });
      await load();
      if (path.startsWith("/api/admin/carriers/")) setOpened(false);
    },
  });

  const open = (id: string) => { setSelectedId(id); setOpened(true); };

  const editButton = (carrier: Carrier, className = "flex") => (
    <button type="button" aria-label={`${carrier.name}を編集`} onClick={() => setCarrierModal({ carrier })}
      className={`${className} size-11 shrink-0 items-center justify-center text-slate-400 hover:text-slate-700`}>
      <FontAwesomeIcon icon={faPen} className="size-3.5" />
    </button>
  );

  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl px-4 py-6">
        <h1 className="mb-5 whitespace-nowrap text-xl font-bold text-slate-900">キャリア設定</h1>
        {loading ? (
          <Skeleton className="h-[28rem] w-full" />
        ) : carriersError && !carriersData ? (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-1 text-sm text-red-600">
            読み込めませんでした<button type="button" className="min-h-11 whitespace-nowrap underline" onClick={() => void load()}>再読み込み</button>
          </div>
        ) : (
          <div className="grid items-start gap-5 lg:grid-cols-[15rem_minmax(0,1fr)]">
            <div className={opened && selected ? "hidden lg:block" : undefined}>
              <SettingCard title="キャリア"
                action={canWrite && <button type="button" onClick={() => setCarrierModal({})} className={addButtonClass}>{addIcon}追加</button>}>
                {carriers.length === 0 ? <p className="px-4 py-3 text-sm text-slate-500">まだありません</p> : (
                  <ul className="divide-y divide-slate-100">
                    {carriers.map((c) => {
                      const on = selectedId === c.id;
                      return (
                        <li key={c.id} className={`flex items-center transition-colors ${on ? "lg:bg-amber-100/70" : ""}`}>
                          <button type="button" aria-current={on || undefined} onClick={() => open(c.id)} title={c.name}
                            className={`flex min-h-14 min-w-0 flex-1 items-center gap-2.5 pl-4 pr-4 text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-500 ${on ? "lg:pr-0 lg:text-amber-900" : "text-slate-700 hover:bg-slate-50"}`}>
                            <FontAwesomeIcon icon={carrierIcon(c.code)} aria-hidden="true" className="size-4 shrink-0 text-slate-400" />
                            <span className="min-w-0 flex-1 truncate">{c.name}</span>
                            {!c.active && <span className="shrink-0 text-xs font-normal text-slate-500">無効</span>}
                            <span className={on && canWrite ? "lg:hidden" : undefined}><FontAwesomeIcon icon={faChevronRight} aria-hidden="true" className="size-2.5 text-slate-300" /></span>
                          </button>
                          {on && canWrite && editButton(c, "hidden lg:flex")}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </SettingCard>
            </div>

            {selected && <div className={`min-w-0 flex-col gap-5 ${opened ? "flex" : "hidden lg:flex"}`}>
              <div className="flex min-h-11 items-center lg:hidden">
                <button type="button" aria-label="キャリアへ戻る" onClick={() => setOpened(false)} className="flex size-11 shrink-0 items-center justify-center text-slate-500"><FontAwesomeIcon icon={faChevronLeft} className="size-3.5" /></button>
                <h2 title={selected.name} className="truncate text-base font-bold text-slate-900">{selected.name}</h2>
                {canWrite && editButton(selected)}
              </div>

              <CourseGroupsCard key={selected.id} carrier={selected} editable={canEditCourses} />

              <SettingCard title="日報の項目"
                action={canWrite && <button type="button" onClick={() => setUnitModal({ carrierId: selected.id })} className={addButtonClass}>{addIcon}荷物の種類</button>}>
                {selected.units.length === 0 && <p className="px-4 py-3 text-sm text-slate-500">まだありません</p>}
                {selected.units.map((u) => (
                  <div key={u.id} role="group" aria-label={u.name} className="border-b border-slate-200 last:border-b-0">
                    <div className="flex min-h-11 items-center justify-between gap-2 bg-slate-50 pl-4 pr-1">
                      {canWrite ? (
                        <button type="button" aria-label={`${u.name}を編集`} onClick={() => setUnitModal({ carrierId: selected.id, unit: u })}
                          className="inline-flex min-h-11 min-w-0 items-center gap-2 text-left text-sm font-semibold text-slate-700 hover:text-slate-900">
                          <span className="truncate">{u.name}</span><FontAwesomeIcon icon={faPen} aria-hidden="true" className="size-3 shrink-0 text-slate-400" />
                        </button>
                      ) : <span className="truncate text-sm font-semibold text-slate-700">{u.name}</span>}
                      {canWrite && <button type="button" aria-label={`${u.name}に項目を追加`} onClick={() => setFieldModal({ unitId: u.id })} className={addButtonClass}>{addIcon}項目</button>}
                    </div>
                    {u.fields.length === 0 ? <p className="px-4 py-3 text-sm text-slate-500">まだありません</p> : (
                      <ul className="divide-y divide-slate-100">
                        {u.fields.map((f) => {
                          const body = <>
                            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                              <span className="min-w-0 break-words text-sm font-medium text-slate-900 sm:w-40">
                                {f.group_label && <span className="mr-1.5 font-normal text-slate-500">{f.group_label}</span>}{f.label}
                              </span>
                              <span className="whitespace-nowrap text-sm text-slate-500 sm:w-20">{INPUT_TYPE_LABEL[f.input_type]}</span>
                              {f.required && <span className={badge}>必須</span>}
                              {f.is_billable && <span className={badge}>計算に使う</span>}
                            </span>
                            {canWrite && <FontAwesomeIcon icon={faChevronRight} aria-hidden="true" className="size-2.5 shrink-0 text-slate-300" />}
                          </>;
                          const row = "flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left";
                          return <li key={f.id}>{canWrite
                            ? <button type="button" onClick={() => setFieldModal({ unitId: u.id, field: f })} className={`${row} transition-colors hover:bg-slate-50`}>{body}</button>
                            : <div className={row}>{body}</div>}</li>;
                        })}
                      </ul>
                    )}
                  </div>
                ))}
              </SettingCard>

              {/* このキャリアの画面を読んで、日報の項目へ入れる決め */}
              <SettingCard title="画像の様式"
                action={canWrite && <Link href={`/admin/report-image-templates?carrier=${selected.id}`} className={addButtonClass}>{addIcon}追加</Link>}>
                {carrierTemplates.length === 0 ? <p className="px-4 py-3 text-sm text-slate-500">まだありません</p> : (
                  <ul className="divide-y divide-slate-100">
                    {carrierTemplates.map((template) => (
                      <li key={template.id}>
                        <Link href={`/admin/report-image-templates?carrier=${selected.id}&template=${template.id}`}
                          className="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors hover:bg-slate-50">
                          <span className="min-w-0 flex-1 break-words text-sm font-medium text-slate-900">{template.name}</span>
                          <span className={template.status === "active" ? "whitespace-nowrap rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700" : badge}>{TEMPLATE_STATUS[template.status] ?? "停止"}</span>
                          <FontAwesomeIcon icon={faChevronRight} aria-hidden="true" className="size-2.5 shrink-0 text-slate-300" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </SettingCard>
            </div>}
          </div>
        )}
      </div>

      {carrierModal && <NameEditor title={carrierModal.carrier ? "キャリアを編集" : "キャリアを追加"} label="キャリア名" placeholder="例: ヤマト"
        initial={carrierModal.carrier?.name ?? ""} onSave={saveCarrier} onClose={() => setCarrierModal(null)}
        remove={carrierModal.carrier && removal(`キャリア「${carrierModal.carrier.name}」を削除しますか？`, `/api/admin/carriers/${carrierModal.carrier.id}`)} />}
      {unitModal && <NameEditor title={unitModal.unit ? "荷物の種類を編集" : "荷物の種類を追加"} label="名前" placeholder="例: 宅急便"
        initial={unitModal.unit?.name ?? ""} onSave={saveUnit} onClose={() => setUnitModal(null)}
        remove={unitModal.unit && removal(`「${unitModal.unit.name}」を削除しますか？`, `/api/admin/units/${unitModal.unit.id}`)} />}
      {fieldModal && <FieldEditor title={fieldModal.field ? "項目を編集" : "項目を追加"} onSave={saveField} onClose={() => setFieldModal(null)}
        initial={fieldModal.field ? { label: fieldModal.field.label, inputType: fieldModal.field.input_type, groupLabel: fieldModal.field.group_label ?? "", isBillable: fieldModal.field.is_billable, required: fieldModal.field.required } : null}
        remove={fieldModal.field && removal(`項目「${fieldModal.field.label}」を削除しますか？`, `/api/admin/unit-fields/${fieldModal.field.id}`)} />}
    </AdminLayout>
  );
}
