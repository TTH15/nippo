"use client";
import { useEffect, useRef, useState } from "react";
import type { Map as MapboxMap, Marker } from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import type { ParkingPlaceOption } from "@repo/core/types";
import { validParkingPoint, type MapPoint } from "./reportParkingLocation";

export type ParkingMapProps = {
  center: MapPoint | null; pin: MapPoint | null; places: ParkingPlaceOption[]; selectedPlaceId: string | null;
  onPin: (point: MapPoint) => void; onPlace: (placeId: string) => void;
};
const DEFAULT_CENTER: MapPoint = { lat: 35.03, lng: 135.76 };
const ll = (p: MapPoint): [number, number] => [p.lng, Math.max(-85, Math.min(p.lat, 85))];

export default function ReportParkingMap(props: ParkingMapProps) {
  const callbacks = useRef(props);
  callbacks.current = props;
  const host = useRef<HTMLDivElement>(null);
  const recordedMap = useRef<MapboxMap | null>(null);
  const pinMarker = useRef<Marker | null>(null);
  const placeButtons = useRef(new Map<string, HTMLButtonElement>());
  const [sdk, setSdk] = useState<typeof import("mapbox-gl").default | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    let map: MapboxMap | null = null;
    let observer: ResizeObserver | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setReady(false); setFailed(false);
    const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
    if (!token) { setFailed(true); return; }
    void import("mapbox-gl").then(({ default: lib }) => {
      if (!active || !host.current) return;
      const start = callbacks.current.center;
      map = new lib.Map({
        container: host.current, accessToken: token, style: "mapbox://styles/mapbox/streets-v12",
        center: ll(start ?? DEFAULT_CENTER), zoom: start ? 16 : 10, language: "ja",
        dragRotate: false, pitchWithRotate: false,
      });
      recordedMap.current = map; setSdk(lib);
      map.addControl(new lib.NavigationControl({ showCompass: false }), "top-right");
      map.getCanvas().setAttribute("aria-label", "駐車場所の地図");
      map.getCanvas().style.cursor = "crosshair";
      map.on("load", () => { if (active) { setReady(true); setFailed(false); } });
      map.on("click", e => {
        const point = { lat: e.lngLat.lat, lng: e.lngLat.wrap().lng };
        if (validParkingPoint(point)) callbacks.current.onPin(point);
      });
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(() => map?.resize());
        observer.observe(host.current);
      }
      timer = setTimeout(() => { if (active && !map?.isStyleLoaded()) setFailed(true); }, 10_000);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; clearTimeout(timer); observer?.disconnect(); pinMarker.current = null; recordedMap.current = null; map?.remove(); };
  }, [retry]);

  useEffect(() => {
    const map = recordedMap.current;
    if (ready && map && props.center) map.jumpTo({ center: ll(props.center), zoom: 16 });
  }, [ready, props.center]);

  useEffect(() => {
    const map = recordedMap.current;
    if (!ready || !map || !sdk) return;
    const markers = props.places.filter(p => validParkingPoint(p)).map(place => {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-label", `地図で ${place.name} を選ぶ`);
      button.className = "grid h-11 w-11 place-items-center rounded-full border-2 border-white text-sm font-bold text-white shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2";
      placeButtons.current.set(place.id, button);
      button.onclick = e => { e.stopPropagation(); callbacks.current.onPlace(place.id); };
      return new sdk.Marker({ element: button }).setLngLat(ll(place)).addTo(map);
    });
    return () => { markers.forEach(m => m.remove()); placeButtons.current.clear(); };
  }, [ready, props.places, sdk]);

  useEffect(() => {
    for (const [id, button] of placeButtons.current) {
      const selected = id === props.selectedPlaceId;
      button.setAttribute("aria-pressed", String(selected));
      button.textContent = selected ? "✓" : "P";
      for (const cls of ["bg-teal-700", "ring-2", "ring-teal-700", "focus-visible:outline-teal-700"]) button.classList.toggle(cls, selected);
      for (const cls of ["bg-slate-900", "focus-visible:outline-slate-900"]) button.classList.toggle(cls, !selected);
      button.style.zIndex = selected ? "1" : "";
    }
  }, [ready, props.places, props.selectedPlaceId, sdk]);

  useEffect(() => {
    const map = recordedMap.current;
    if (!ready || !map || !sdk || !props.pin) { pinMarker.current?.remove(); pinMarker.current = null; return; }
    if (!pinMarker.current) pinMarker.current = new sdk.Marker({ color: "#0f766e" }).setLngLat(ll(props.pin)).addTo(map);
    else pinMarker.current.setLngLat(ll(props.pin));
  }, [ready, props.pin, sdk]);

  return <div className="space-y-2">
    <div ref={host} data-testid="parking-map" className={`h-56 w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100 sm:h-72 ${failed ? "hidden" : ""}`} />
    {failed ? <div className="rounded-xl bg-slate-100 p-3 text-sm text-slate-700" role="status">
      地図を表示できません。登録場所は下から選べます。
      <button type="button" className="ml-2 min-h-11 font-semibold underline" onClick={() => setRetry(x => x + 1)}>地図を再読み込み</button>
    </div> : ready ? <button type="button" className="min-h-11 rounded-lg border px-3 text-sm font-medium" onClick={() => {
      const point = recordedMap.current?.getCenter().wrap();
      if (point) { const p = { lat: point.lat, lng: point.lng }; if (validParkingPoint(p)) props.onPin(p); }
    }}>地図の中央にピンを置く</button> : <p role="status" className="text-xs text-slate-500">地図を読み込み中…</p>}
  </div>;
}
