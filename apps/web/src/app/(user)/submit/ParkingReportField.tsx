"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ParkingPlaceOption } from "@repo/core/types";
import ReportParkingMap from "@/lib/map/ReportParkingMap";
import { getParkingFix, getParkingPermission, usableParkingFix, validParkingPoint, type DeviceFix, type MapPoint } from "@/lib/map/reportParkingLocation";
import { snapParkingCoords } from "@/lib/map/parkingSnap";

export type ParkingChoice = { placeId: string | null; slotId: string | null; pin: MapPoint | null; note: string; time: string; nextDay: boolean };
export const EMPTY_PARKING_CHOICE: ParkingChoice = { placeId: null, slotId: null, pin: null, note: "", time: "", nextDay: false };
const EMPTY_PLACES: ParkingPlaceOption[] = [];
const buttonClass = "min-h-11 rounded-lg border px-2.5 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900";
const choiceTone = (selected: boolean) => selected
  ? "border-slate-900 bg-slate-100 font-semibold text-slate-950 ring-1 ring-inset ring-slate-900"
  : "border-slate-300 bg-white text-slate-700";

export function ParkingLocationForm({ places = EMPTY_PLACES, loading, lookupError = false, locatingAllowed, value, error, onConfirm }: {
  places?: ParkingPlaceOption[]; loading: boolean; lookupError?: boolean; locatingAllowed: boolean; value: ParkingChoice;
  error: string | null; onConfirm: (choice: ParkingChoice) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [fix, setFix] = useState<DeviceFix | null>(null);
  const shouldLocate = locatingAllowed && !value.placeId && !value.pin;
  const [locating, setLocating] = useState(shouldLocate);
  const [attempted, setAttempted] = useState(false);
  const [mapStatus, setMapStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const [showPlaces, setShowPlaces] = useState(false);
  const [cameraPlace, setCameraPlace] = useState<ParkingPlaceOption | null>(null);
  const [permission, setPermission] = useState<PermissionState | null>(null);
  const interacted = useRef(false);
  const attemptRef = useRef(0);
  const firstFix = useRef<Promise<DeviceFix | null> | null>(null);
  const locate = useCallback(async (initial = false) => {
    if (!shouldLocate) return;
    const attempt = ++attemptRef.current;
    setLocating(true);
    setAttempted(true);
    try {
      // Development/preview StrictMode can re-run the effect. Reuse the one browser request.
      const request = initial ? (firstFix.current ??= getParkingFix()) : getParkingFix();
      const result = await request;
      if (attempt !== attemptRef.current || interacted.current) return;
      if (usableParkingFix(result)) setFix(result);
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
    if (shouldLocate) void locate(true);
    return () => { ++attemptRef.current; };
  }, [locate, shouldLocate]);
  useEffect(() => {
    const root = document.documentElement, body = document.body;
    const priorRoot = root.style.overflow, priorBody = body.style.overflow;
    root.style.overflow = body.style.overflow = "hidden";
    return () => { root.style.overflow = priorRoot; body.style.overflow = priorBody; };
  }, []);
  const recommendation = fix ? snapParkingCoords(fix, places.filter(validParkingPoint)) : null;
  // A nearby place is only reordered. It is never preselected or promoted into a separate card.
  const ordered = recommendation?.placeId
    ? [...places].sort((a, b) => Number(b.id === recommendation.placeId) - Number(a.id === recommendation.placeId))
    : places;
  const chosen = places.find(p => p.id === draft.placeId);
  const center = useMemo(() => {
    const oldPlace = places.find(p => p.id === value.placeId);
    return cameraPlace ?? value.pin ?? (oldPlace && validParkingPoint(oldPlace) ? oldPlace : fix) ?? places.find(validParkingPoint) ?? null;
  }, [cameraPlace, fix, places, value.pin, value.placeId]);
  const confirmable = (!!chosen || !!(draft.pin && validParkingPoint(draft.pin))) && (locatingAllowed || /^([01]\d|2[0-3]):[0-5]\d$/.test(draft.time));
  const choosePlace = (id: string, moveCamera = false) => {
    interacted.current = true;
    if (moveCamera) {
      const place = places.find(p => p.id === id);
      if (place && validParkingPoint(place)) setCameraPlace({ ...place });
    }
    setDraft(x => ({ ...x, placeId: id, slotId: x.placeId === id ? x.slotId : null, pin: null }));
  };
  const hasMap = mapStatus === "ready";
  const placesExpanded = showPlaces || mapStatus === "unavailable";
  return <div className="absolute inset-0 flex h-full flex-col justify-end overscroll-none">
      <ReportParkingMap center={center} currentFix={fix} pin={draft.pin} places={places} selectedPlaceId={draft.placeId}
        onStatus={setMapStatus} onPlace={id => { setShowPlaces(false); choosePlace(id); }}
        onPin={pin => { interacted.current = true; setShowPlaces(false); if (validParkingPoint(pin)) setDraft(x => ({ ...x, placeId: null, slotId: null, pin })); }} />
      <footer className="pointer-events-none relative z-10 mx-auto w-full max-w-lg px-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="pointer-events-auto flex max-h-[53dvh] flex-col gap-2 rounded-3xl bg-white/95 p-3 shadow-lg">
          <section className="min-h-0 space-y-2 overflow-y-auto overscroll-contain" aria-label="返却の詳細">
            {locating && <span className="sr-only" role="status">現在地を確認中</span>}
            {shouldLocate && attempted && !locating && !fix && !chosen && !draft.pin && (
              <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                <span role="status">{permission === "denied" ? "ブラウザの設定で位置情報を許可してください。" : "現在地を確認できません。"}</span>
                <button type="button" className={`${buttonClass} border-slate-300 bg-white`} onClick={() => void locate()}>位置情報を再取得</button>
              </div>
            )}
            {loading && <span className="sr-only" role="status">登録場所を読み込み中</span>}
            {lookupError && <p role="status" className="text-sm text-slate-700">登録場所を読み込めません。地図にピンを置いてください。</p>}
            {ordered.length > 0 && (hasMap || mapStatus === "loading") && <button type="button" aria-expanded={showPlaces}
              className="min-h-10 rounded-full border border-slate-200 px-3 text-sm font-medium text-slate-800"
              onClick={() => setShowPlaces(x => !x)}>登録済み駐車場</button>}
            {ordered.length > 0 && placesExpanded && <div role="group" aria-label="駐車場所の候補"
              className="grid grid-flow-col auto-cols-[minmax(5.5rem,1fr)] gap-2 overflow-x-auto py-0.5 px-0.5">
              {ordered.map(place => {
                const selected = chosen?.id === place.id;
                return <button key={place.id} type="button" aria-pressed={selected}
                  className={`min-w-0 rounded-lg border px-1.5 py-1.5 text-xs leading-snug sm:text-sm min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-slate-900 ${choiceTone(selected)}`}
                  onClick={() => { setShowPlaces(false); choosePlace(place.id, true); }}>{place.name}</button>;
              })}
            </div>}
            {chosen && <p className="text-sm font-semibold text-slate-900">{chosen.name}</p>}
            {draft.pin && <p className="text-sm font-semibold text-slate-900">地図のピン</p>}
            {!!chosen?.slots.length && <div role="group" aria-label={`${chosen.name}の区画`} className="flex flex-wrap items-center gap-2">
              <span className="mr-0.5 text-xs text-slate-600">区画</span>
              {chosen.slots.map(slot => {
                const selected = draft.slotId === slot.id;
                return <button key={slot.id} type="button" aria-pressed={selected} className={`${buttonClass} ${choiceTone(selected)}`}
                  onClick={() => setDraft(x => ({ ...x, slotId: x.slotId === slot.id ? null : slot.id }))}>{slot.label}</button>;
              })}
            </div>}
            <span className="sr-only" aria-live="polite">{draft.pin ? "地図のピンを選択中" : ""}</span>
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
            {(chosen || draft.pin) && <input type="text" className="min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm" aria-label="メモ（任意）"
              placeholder="メモ（任意）" value={draft.note} maxLength={200} onChange={e => setDraft(x => ({ ...x, note: e.target.value }))} />}
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          </section>
          <button type="button" disabled={!confirmable}
            className="min-h-12 w-full shrink-0 rounded-full bg-slate-900 px-3 font-semibold text-white disabled:bg-slate-200 disabled:text-slate-600"
            onClick={() => { if (confirmable) onConfirm(draft); }}>ここに返却</button>
        </div>
      </footer>
  </div>;
}
