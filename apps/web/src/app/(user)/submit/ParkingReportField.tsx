"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ParkingPlaceOption } from "@repo/core/types";
import ReportParkingMap from "@/lib/map/ReportParkingMap";
import { getParkingFix, getParkingPermission, parkingLocationMode, usableParkingFix, validParkingPoint, type DeviceFix, type MapPoint } from "@/lib/map/reportParkingLocation";
import { snapParkingCoords } from "@/lib/map/parkingSnap";

export type ParkingChoice = { placeId: string | null; slotId: string | null; pin: MapPoint | null; note: string; time: string; nextDay: boolean };
export const EMPTY_PARKING_CHOICE: ParkingChoice = { placeId: null, slotId: null, pin: null, note: "", time: "", nextDay: false };
const EMPTY_PLACES: ParkingPlaceOption[] = [];
const buttonClass = "min-h-11 rounded-lg border px-3 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-600";
const choiceTone = (selected: boolean) => selected
  ? "border-teal-700 bg-teal-50 font-semibold text-teal-950 ring-1 ring-teal-700"
  : "border-slate-300 bg-white text-slate-800";
const check = <span className="mr-1.5 font-bold text-teal-800" aria-hidden="true">✓</span>;
export const parkingChoiceError = (choice: ParkingChoice | null) =>
  choice && (choice.placeId || (choice.pin && validParkingPoint(choice.pin))) ? null : "車を停めた場所を地図で確認してください";

export function ParkingLocationForm({ places = EMPTY_PLACES, loading, lookupError = false, locatingAllowed, value, error, onConfirm }: {
  places?: ParkingPlaceOption[]; loading: boolean; lookupError?: boolean; locatingAllowed: boolean; value: ParkingChoice;
  error: string | null; onConfirm: (choice: ParkingChoice) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [fix, setFix] = useState<DeviceFix | null>(null);
  const mode = parkingLocationMode();
  const shouldLocate = locatingAllowed && !value.placeId && !value.pin;
  const [locating, setLocating] = useState(shouldLocate && mode === "automatic");
  const [attempted, setAttempted] = useState(false);
  const [permission, setPermission] = useState<PermissionState | null>(null);
  const interacted = useRef(false);
  const attemptRef = useRef(0);
  const locate = useCallback(async () => {
    if (!shouldLocate) return;
    const attempt = ++attemptRef.current;
    setLocating(true);
    setAttempted(true);
    try {
      const result = await getParkingFix();
      if (attempt !== attemptRef.current || interacted.current) return;
      if (usableParkingFix(result)) { setFix(result); setPermission("granted"); }
      else {
        const state = await getParkingPermission();
        if (attempt === attemptRef.current) setPermission(state);
      }
    } catch {
      if (attempt === attemptRef.current) setPermission(null);
    } finally {
      if (attempt === attemptRef.current) setLocating(false);
    }
  }, [shouldLocate]);
  useEffect(() => {
    if (shouldLocate && mode === "automatic") void locate();
    return () => { ++attemptRef.current; };
  }, [locate, mode, shouldLocate]);
  const recommendation = fix ? snapParkingCoords(fix, places.filter(validParkingPoint)) : null;
  const suggested = places.find(p => p.id === recommendation?.placeId);
  const chosen = places.find(p => p.id === draft.placeId);
  const center = useMemo(() => {
    const oldPlace = places.find(p => p.id === value.placeId);
    return value.pin ?? (oldPlace && validParkingPoint(oldPlace) ? oldPlace : fix) ?? places.find(validParkingPoint) ?? null;
  }, [fix, places, value.pin, value.placeId]);
  const confirmable = (!!chosen || !!(draft.pin && validParkingPoint(draft.pin))) && (locatingAllowed || /^([01]\d|2[0-3]):[0-5]\d$/.test(draft.time));
  const choosePlace = (id: string) => { interacted.current = true; setDraft(x => ({ ...x, placeId: id, slotId: x.placeId === id ? x.slotId : null, pin: null })); };
  const placeChoice = (place: ParkingPlaceOption, recommended = false) => {
    const selected = chosen?.id === place.id;
    const slots = selected && place.slots.length > 0;
    return <div key={place.id} className={slots ? "w-full rounded-xl border border-teal-700 bg-teal-50" : recommended ? "w-full" : ""}>
      <button type="button" aria-pressed={selected} onClick={() => choosePlace(place.id)}
        className={`${buttonClass} ${recommended || slots ? "flex w-full min-h-12 items-center gap-2 rounded-xl py-2.5 text-left" : ""} ${slots ? "border-transparent text-teal-950" : choiceTone(selected)}`}>
        {selected ? check : recommended ? <span className="shrink-0 rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">近くの候補</span> : null}
        <span className={`${recommended ? "min-w-0 flex-1" : ""} ${selected ? "font-semibold" : ""}`}>{place.name}</span>
        {recommended && !selected && <span className="shrink-0 text-sm font-semibold text-slate-700">選ぶ</span>}
      </button>
      {slots && <div role="group" aria-label={`${place.name}の区画`} className="mx-3 flex flex-wrap items-center gap-2 border-t border-teal-200 pb-3 pt-2">
        <span className="text-xs text-slate-600">区画</span>
        {place.slots.map(slot => <button key={slot.id} type="button" aria-pressed={draft.slotId === slot.id}
          className={`${buttonClass} ${choiceTone(draft.slotId === slot.id)}`}
          onClick={() => setDraft(x => ({ ...x, slotId: x.slotId === slot.id ? null : slot.id }))}>{draft.slotId === slot.id && check}{slot.label}</button>)}
      </div>}
    </div>;
  };
  return <div className="space-y-3">
      <ReportParkingMap center={center} pin={draft.pin} places={places} selectedPlaceId={draft.placeId} onPlace={choosePlace}
        onPin={pin => { interacted.current = true; if (validParkingPoint(pin)) setDraft(x => ({ ...x, placeId: null, slotId: null, pin })); }} />
      {locating && <span className="sr-only" role="status">現在地を確認中</span>}
      {mode === "permission_demo" && shouldLocate && !attempted && !fix && !chosen && !draft.pin && (
        <button type="button" className={`${buttonClass} border-slate-300 bg-white`} onClick={() => void locate()}>位置情報を許可</button>
      )}
      {shouldLocate && attempted && !locating && !fix && !chosen && !draft.pin && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <span role="status">{permission === "denied" ? "ブラウザの設定で位置情報を許可してください。" : "現在地を確認できません。"}</span>
          <button type="button" className={`${buttonClass} border-slate-300 bg-white`} onClick={() => void locate()}>位置情報を再取得</button>
        </div>
      )}
      {mode === "permission_demo" && permission === "granted" && <span className="text-sm text-teal-800" role="status">位置情報：許可済み</span>}
      {loading && <span className="sr-only" role="status">登録場所を読み込み中</span>}
      {lookupError && <p role="status" className="text-sm text-amber-800">登録場所を読み込めません。地図にピンを置いてください。</p>}
      {suggested && placeChoice(suggested, true)}
      {places.some(p => p.id !== suggested?.id) && <div className="flex flex-wrap gap-2" aria-label="登録場所の一覧">
        {places.filter(p => p.id !== suggested?.id).map(place => placeChoice(place))}
      </div>}
      <p className={`min-h-5 text-sm ${confirmable || chosen || draft.pin ? "font-semibold text-teal-800" : "text-slate-600"}`} aria-live="polite">
        {chosen ? `✓ 選択中：${chosen.name}` : draft.pin ? "✓ 選択中：地図のピン" : "未選択"}
      </p>
      {!locatingAllowed && <div className="grid grid-cols-2 gap-2 text-sm font-medium text-slate-800">
        <label className="space-y-1">
          <span>駐車日</span>
          <select value={draft.nextDay ? "next" : "same"} onChange={e => setDraft(x => ({ ...x, nextDay: e.target.value === "next" }))}
            className="block min-h-11 w-full rounded-lg border border-slate-300 px-2">
            <option value="same">日報の日</option><option value="next">日報の翌日</option>
          </select>
        </label>
        <label className="space-y-1">
          <span>駐車時刻</span>
          <input type="time" aria-required="true" value={draft.time} onChange={e => setDraft(x => ({ ...x, time: e.target.value }))}
            className="block min-h-11 w-full rounded-lg border border-slate-300 px-2" />
        </label>
      </div>}
      <input type="text" className="min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm" aria-label="メモ（任意）"
        placeholder="メモ（任意）" value={draft.note} maxLength={200} onChange={e => setDraft(x => ({ ...x, note: e.target.value }))} />
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button type="button" disabled={!confirmable}
        className="min-h-12 w-full rounded-lg bg-slate-900 px-3 font-semibold text-white disabled:bg-slate-200 disabled:text-slate-600"
        onClick={() => { if (confirmable) onConfirm(draft); }}>この場所を記録</button>
  </div>;
}
