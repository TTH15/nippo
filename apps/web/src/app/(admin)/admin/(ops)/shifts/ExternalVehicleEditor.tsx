"use client";

import { ExternalVehiclePlate } from "./ExternalVehiclePlate";
import { useEffect, useId, useRef, useState } from "react";
import { useApi } from "@/lib/useApi";
import { CustomSelect } from "@/lib/components/CustomSelect";
import { SmoothCollapse } from "@/lib/components/SmoothCollapse";
import { externalPlateData } from "@/lib/shiftExport/externalPlate";

export type ExternalVehicleFields = {
  external_vehicle_company?: string | null;
  external_vehicle_number?: string | null;
};

export function externalVehicleLabel(row?: ExternalVehicleFields | null) {
  return ["他社車両", row?.external_vehicle_company, row?.external_vehicle_number].filter(Boolean).join(" · ");
}

type Details = { company: string; number: string; expectedCompany: string | null; expectedNumber: string | null };

const field = "mt-1 block h-12 w-full min-w-0 rounded border border-slate-300 bg-white px-2 text-sm text-slate-800";
const regions = ["京都", "大阪", "なにわ", "神戸", "和泉", "堺", "奈良", "滋賀", "姫路", "和歌山"];

function editDetails(row: ExternalVehicleFields) {
  const number = row.external_vehicle_number ?? "";
  const plate = externalPlateData(number);
  return {
    company: row.external_vehicle_company ?? "", expectedCompany: row.external_vehicle_company ?? null,
    expectedNumber: row.external_vehicle_number ?? null, original: number, numberChanged: false,
    full: Boolean(plate?.number_prefix), region: plate?.number_prefix ?? "",
    classification: plate?.number_class ?? "", kana: plate?.number_hiragana ?? "",
    serial: (plate?.number_numeric ?? "").replace(/-/g, ""),
  };
}

type Draft = ReturnType<typeof editDetails>;

function plateNumber(draft: Draft) {
  if (!draft.numberChanged) return draft.original;
  const digits = draft.serial.normalize("NFKC").trim();
  const serial = digits.length === 4 ? digits.slice(0, 2) + "-" + digits.slice(2) : digits;
  return draft.full ? [draft.region.trim(), draft.classification, draft.kana, serial].join(" ").trim() : serial;
}

export function ExternalVehicleEditor({ row, label, disabled, startEditing, onSave }: {
  row: ExternalVehicleFields;
  label: string;
  disabled: boolean;
  startEditing: boolean;
  onSave: (details: Details) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft | null>(() => startEditing ? editDetails(row) : null);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(true);
  const [saveError, setSaveError] = useState("");
  const latest = useRef({ draft, disabled, onSave });
  latest.current = { draft, disabled, onSave };
  const baseline = useRef({ company: row.external_vehicle_company ?? null, number: row.external_vehicle_number ?? null });
  const saving = useRef(false);
  const failed = useRef(false);
  const mounted = useRef(true);
  const [error, setError] = useState("");
  const [manualCompany, setManualCompany] = useState(false);
  const [otherRegion, setOtherRegion] = useState(false);
  const detailId = useId();
  const { data, error: companiesError } = useApi<{ companies: string[] }>(draft ? "/api/admin/shifts/vehicle" : null);
  const companies = data?.companies ?? [];
  const customCompany = manualCompany || Boolean(draft?.company && !companies.includes(draft.company));
  const begin = () => {
    setDraft(editDetails(row));
    setManualCompany(false);
    setOtherRegion(false);
    setError("");
    setSaveError("");
    failed.current = false;
  };
  const updatePlate = (patch: Partial<Pick<Draft, "full" | "region" | "classification" | "kana" | "serial">>) => {
    setDraft(prev => prev && { ...prev, ...patch, numberChanged: true });
    setError("");
  };
  const flush = async () => {
    const current = latest.current;
    const value = current.draft;
    if (!value || current.disabled || saving.current || failed.current) return;
    // フルナンバーの入力途中は、最後に保存できた番号を維持する。
    if (value.numberChanged && (
      ((value.full || value.serial) && !/^\d{1,4}$/.test(value.serial)) ||
      (value.full && (!/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々ー]+$/u.test(value.region.trim()) ||
        !/^[0-9A-Z]{1,3}$/.test(value.classification) || !value.kana))
    )) {
      if (mounted.current) setError("フルナンバーの地域・分類番号・かなと一連番号を入力してください。");
      return;
    }
    const company = value.company.trim();
    const number = plateNumber(value);
    if (company === (baseline.current.company ?? "") && number === (baseline.current.number ?? "")) {
      if (mounted.current) setSaved(true);
      return;
    }
    saving.current = true;
    if (mounted.current) { setPending(true); setSaveError(""); }
    try {
      await current.onSave({
        company, number, expectedCompany: baseline.current.company, expectedNumber: baseline.current.number,
      });
      baseline.current = { company: company || null, number: number || null };
      if (mounted.current) setSaved(latest.current.draft === value);
    } catch (err) {
      failed.current = true;
      if (mounted.current) setSaveError(err instanceof Error ? err.message : "保存できませんでした。");
    } finally {
      saving.current = false;
      if (mounted.current) setPending(false);
    }
    // 応答待ちの間に編集した分も、直前の成功した内容を比較に使って順に保存する。
    if (latest.current.draft !== value && !failed.current) void flushRef.current();
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;

  useEffect(() => {
    if (!draft) return;
    setSaved(draft.company.trim() === (baseline.current.company ?? "") &&
      plateNumber(draft) === (baseline.current.number ?? ""));
    const timer = setTimeout(() => void flushRef.current(), 600);
    return () => clearTimeout(timer);
  }, [draft, disabled]);

  useEffect(() => {
    if (!pending && saved) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending, saved]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // モーダルの完了や外側クリックでも、最後の入力を送信する。
      void flushRef.current();
    };
  }, []);

  return (
    <fieldset disabled={disabled} className="min-w-0 rounded-md border border-amber-200 bg-amber-50/60 p-2">
      <legend className="px-1 text-xs font-semibold text-slate-700">{label}</legend>
      {draft ? (
        <div className="grid gap-2">
          <div className="w-36 max-w-full"><ExternalVehiclePlate editing company={draft.company} number={plateNumber(draft)} /></div>
          <div className="min-w-0">
            <label htmlFor={detailId + "-company"} className="block text-xs font-medium leading-5">会社名</label>
            <CustomSelect id={detailId + "-company"} ariaLabel="会社名" size="md" className="mt-1"
              disabled={disabled} clearable={false}
              value={customCompany ? "manual" : draft.company ? `company:${draft.company}` : ""}
              options={[
                { value: "", label: "取引先を選択" },
                ...companies.map(name => ({ value: `company:${name}`, label: name })),
                { value: "manual", label: "自由入力" },
              ]}
              onChange={value => {
                setManualCompany(value === "manual");
                setDraft({ ...draft, company: value.startsWith("company:") ? value.slice(8) : "" });
              }} />
          </div>
          {customCompany && <input aria-label="会社名を入力" placeholder="会社名を入力" className={field}
            maxLength={80} value={draft.company} onChange={e => {
              setManualCompany(true);
              setDraft({ ...draft, company: e.target.value });
            }} />}
          {companiesError && <p className="text-xs text-slate-600">取引先を取得できません。自由入力を選んでください。</p>}
          <label className="block text-xs font-medium leading-5">一連番号
            <input className={field} inputMode="numeric" placeholder="1234" value={draft.serial}
              onChange={e => {
                const serial = e.target.value.normalize("NFKC").replace(/^(\d{2})-(\d{2})$/, "$1$2");
                if (/^\d{0,4}$/.test(serial)) updatePlate({ serial });
                else setError("一連番号は数字1〜4桁で入力してください。");
              }} />
          </label>
          <button type="button" aria-expanded={draft.full} aria-controls={detailId}
            className="min-h-11 justify-self-start text-xs font-semibold text-slate-700 underline underline-offset-4"
            onClick={() => updatePlate({ full: !draft.full })}>{draft.full ? "番号のみにする" : "フルナンバーを入力"}</button>
          <SmoothCollapse id={detailId} open={draft.full} speed="quick">
            <div className="grid min-w-0 grid-cols-2 gap-2">
              <div className="col-span-2 min-w-0">
                <label htmlFor={detailId + "-region"} className="block text-xs font-medium leading-5">地域</label>
                <CustomSelect id={detailId + "-region"} ariaLabel="地域" size="md" className="mt-1"
                  disabled={disabled} clearable={false}
                  value={otherRegion || (draft.region && !regions.includes(draft.region)) ? "other" : draft.region}
                  options={[
                    { value: "", label: "選択" },
                    ...regions.map(region => ({ value: region, label: region })),
                    { value: "other", label: "その他の地域" },
                  ]}
                  onChange={value => {
                    setOtherRegion(value === "other");
                    updatePlate({ region: value === "other" ? "" : value });
                  }} />
              </div>
              {(otherRegion || (draft.region && !regions.includes(draft.region))) && <input aria-label="地域名" className={field + " col-span-2"}
                placeholder="地域名" maxLength={12} value={draft.region} onChange={e => updatePlate({ region: e.target.value })} />}
              <div className="min-w-0">
                <label htmlFor={detailId + "-classification"} className="block text-xs font-medium leading-5">分類番号</label>
                <input id={detailId + "-classification"} className={field} placeholder="481" value={draft.classification}
                  onChange={e => {
                    const classification = e.target.value.normalize("NFKC").toUpperCase();
                    if (/^[0-9A-Z]{0,3}$/.test(classification)) updatePlate({ classification });
                    else setError("分類番号は英数字3文字以内で入力してください。");
                  }} />
              </div>
              <div className="min-w-0">
                <label htmlFor={detailId + "-kana"} className="block text-xs font-medium leading-5">かな</label>
                <CustomSelect id={detailId + "-kana"} ariaLabel="かな" size="md" className="mt-1"
                  disabled={disabled} clearable={false} value={draft.kana}
                  options={[
                    { value: "", label: "選択" },
                    ...[...new Set(["り", "れ", draft.kana].filter(Boolean))].map(kana => ({ value: kana, label: kana })),
                  ]}
                  onChange={kana => updatePlate({ kana })} />
              </div>
            </div>
          </SmoothCollapse>
          {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
          <div className="flex min-h-6 items-center gap-2 text-xs text-slate-500" role="status">
            {saveError ? <><span className="text-red-700">{saveError}</span>
              <button type="button" className="min-h-11 shrink-0 font-semibold text-slate-800 underline" onClick={() => {
                failed.current = false;
                void flushRef.current();
              }}>再試行</button></> : pending ? "保存中…" : saved ? "保存済み" : "未保存"}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-1">
          <div className="w-32 max-w-full"><ExternalVehiclePlate company={row.external_vehicle_company} number={row.external_vehicle_number} /></div>
          {!disabled && <button type="button" onClick={begin} className="min-h-10 rounded border border-slate-300 bg-white px-2 text-xs font-semibold">会社・番号を編集</button>}
        </div>
      )}
    </fieldset>
  );
}
