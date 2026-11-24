"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faLocationDot } from "@fortawesome/free-solid-svg-icons";
import type { ParkingPlaceOption } from "@repo/core/types";
import { EditorModal } from "@/lib/components/EditorModal";
import ReportParkingMap from "@/lib/map/ReportParkingMap";
import { getParkingFix, usableParkingFix, validParkingPoint, type DeviceFix, type MapPoint } from "@/lib/map/reportParkingLocation";
import { snapParkingCoords } from "@/lib/map/parkingSnap";

export type ParkingChoice = { placeId: string | null; slotId: string | null; pin: MapPoint | null; note: string; time: string; nextDay: boolean };
export const EMPTY_PARKING_CHOICE: ParkingChoice = { placeId: null, slotId: null, pin: null, note: "", time: "", nextDay: false };
const EMPTY_PLACES: ParkingPlaceOption[] = [];
const buttonClass = "min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-600";
export const parkingChoiceError = (choice: ParkingChoice | null) =>
  choice && (choice.placeId || (choice.pin && validParkingPoint(choice.pin))) ? null : "車を停めた場所を地図で確認してください";

function ParkingSheet({ places, loading, lookupError, locatingAllowed, value, onConfirm, onClose }: {
  places: ParkingPlaceOption[]; loading: boolean; lookupError: boolean; locatingAllowed: boolean; value: ParkingChoice;
  onConfirm: (choice: ParkingChoice) => void; onClose: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const [fix, setFix] = useState<DeviceFix | null>(null);
  const [locating, setLocating] = useState(locatingAllowed);
  const interacted = useRef(false);
  useEffect(() => {
    if (!locatingAllowed) return;
    let active = true;
    void getParkingFix().then(f => { if (active && !interacted.current && usableParkingFix(f)) setFix(f); }).catch(() => {}).finally(() => { if (active) setLocating(false); });
    return () => { active = false; };
  }, [locatingAllowed]);
  const recommendation = fix ? snapParkingCoords(fix, places.filter(validParkingPoint)) : null;
  const suggested = places.find(p => p.id === recommendation?.placeId);
  const chosen = places.find(p => p.id === draft.placeId);
  const center = useMemo(() => {
    const oldPlace = places.find(p => p.id === value.placeId);
    return value.pin ?? (oldPlace && validParkingPoint(oldPlace) ? oldPlace : fix) ?? places.find(validParkingPoint) ?? null;
  }, [fix, places, value.pin, value.placeId]);
  const confirmable = (!!chosen || !!(draft.pin && validParkingPoint(draft.pin))) && (locatingAllowed || /^([01]\d|2[0-3]):[0-5]\d$/.test(draft.time));
  const choosePlace = (id: string) => { interacted.current = true; setDraft(x => ({ ...x, placeId: id, slotId: x.placeId === id ? x.slotId : null, pin: null })); };
  return <EditorModal title="車を停めた場所" variant="driver" trapFocus onClose={onClose}
    footer={<button type="button" disabled={!confirmable}
      className="min-h-12 w-full rounded-lg bg-slate-900 px-3 font-semibold text-white disabled:opacity-40"
      onClick={() => { if (confirmable) onConfirm(draft); }}>この場所で確定</button>}>
    <div className="space-y-3">
      <ReportParkingMap center={center} pin={draft.pin} places={places} onPlace={choosePlace}
        onPin={pin => { interacted.current = true; if (validParkingPoint(pin)) setDraft(x => ({ ...x, placeId: null, slotId: null, pin })); }} />
      <p className="text-sm text-slate-600" role="status">{!locatingAllowed ? "過去の日報です。実際に停めた場所を選んでください。" :
        locating ? "近くの駐車場所を確認中…" : !fix ? "現在地を確認できません。地図か下の一覧で停めた場所を選んでください。" :
        !suggested ? "近くの登録場所を特定できません。地図で停めた場所にピンを置けます。" : "近くの登録場所が見つかりました。"}</p>
      {suggested && <button type="button" className={`w-full rounded-xl border border-amber-300 bg-amber-50 px-3 py-3 text-left text-sm font-semibold text-slate-900 ${chosen?.id === suggested.id ? "ring-2 ring-amber-600" : ""}`}
        aria-pressed={chosen?.id === suggested.id} onClick={() => choosePlace(suggested.id)}>
        <span className="block text-xs text-amber-800">現在地からの候補</span>{suggested.name}
      </button>}
      {loading && <p className="text-xs text-slate-500">登録場所を読み込み中…</p>}
      {lookupError && <p role="status" className="text-sm text-amber-800">登録場所を読み込めません。地図にピンを置くか、もう一度開いてください。</p>}
      {places.some(p => p.id !== suggested?.id) && <div className="flex flex-wrap gap-2" aria-label="登録場所の一覧">
        {places.filter(p => p.id !== suggested?.id).map(place =>
          <button key={place.id} type="button" className={`${buttonClass} ${chosen?.id === place.id ? "ring-2 ring-amber-600" : ""}`}
            aria-pressed={chosen?.id === place.id} onClick={() => choosePlace(place.id)}>{place.name}</button>)}
      </div>}
      {chosen?.slots.length ? <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-slate-600">区画（任意）</span>
        {chosen.slots.map(slot => <button key={slot.id} type="button" aria-pressed={draft.slotId === slot.id}
          className={`${buttonClass} ${draft.slotId === slot.id ? "ring-2 ring-amber-600" : ""}`}
          onClick={() => setDraft(x => ({ ...x, slotId: x.slotId === slot.id ? null : slot.id }))}>{slot.label}</button>)}
      </div> : null}
      <p className="text-sm font-semibold text-slate-900" aria-live="polite">{chosen ? `選択中：${chosen.name}` : draft.pin ? "選択中：地図のピン" : "場所がまだ選ばれていません"}</p>
      {!locatingAllowed && <div className="grid grid-cols-2 gap-2 text-sm font-medium text-slate-800">
        <label className="space-y-1">
          <span>実際に停めた日</span>
          <select value={draft.nextDay ? "next" : "same"} onChange={e => setDraft(x => ({ ...x, nextDay: e.target.value === "next" }))}
            className="block min-h-11 w-full rounded-lg border border-slate-300 px-2">
            <option value="same">日報の日</option><option value="next">日報の翌日</option>
          </select>
        </label>
        <label className="space-y-1">
          <span>実際に停めた時刻（必須）</span>
          <input type="time" value={draft.time} onChange={e => setDraft(x => ({ ...x, time: e.target.value }))}
            className="block min-h-11 w-full rounded-lg border border-slate-300 px-2" />
        </label>
      </div>}
      <input type="text" className="min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm" aria-label="鍵の場所・目印（任意）"
        placeholder="鍵の場所・目印（任意）" value={draft.note} maxLength={200} onChange={e => setDraft(x => ({ ...x, note: e.target.value }))} />
    </div>
  </EditorModal>;
}

export function ParkingReportField({ places = EMPTY_PLACES, loading, lookupError = false, locatingAllowed, choice, onChange, error, disabled }: {
  places?: ParkingPlaceOption[]; loading: boolean; lookupError?: boolean; locatingAllowed: boolean;
  choice: ParkingChoice | null; onChange: (next: ParkingChoice) => void; error: string | null; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const place = places.find(p => p.id === choice?.placeId);
  const slot = place?.slots.find(s => s.id === choice?.slotId);
  const label = place ? place.name + (slot ? `（${slot.label}）` : "") : choice?.pin ? "地図で選んだ場所" : choice?.placeId ? "登録済みの場所" : null;
  return <section className="space-y-2" aria-label="車の置き場所">
    <h2 className="text-sm font-medium text-slate-700">車の置き場所 <span className="text-red-600">*</span></h2>
    <button type="button" disabled={disabled} className="flex min-h-12 w-full items-center gap-2 rounded-xl border border-amber-400 bg-amber-50 px-3 text-left text-sm font-semibold text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-600 disabled:opacity-50"
      onClick={() => setOpen(true)}><FontAwesomeIcon icon={faLocationDot} className="h-4 w-4" />{label ? `${label} · 地図で変更` : "地図で駐車場所を確認"}</button>
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    {open && <ParkingSheet places={places} loading={loading} lookupError={lookupError} locatingAllowed={locatingAllowed}
      value={choice ?? EMPTY_PARKING_CHOICE} onClose={() => setOpen(false)} onConfirm={value => { onChange(value); setOpen(false); }} />}
  </section>;
}
