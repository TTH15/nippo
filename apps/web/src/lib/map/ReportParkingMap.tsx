"use client";
import { useEffect, useRef, useState } from "react";
import type { Map as MapboxMap, Marker } from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import type { ParkingPlaceOption } from "@repo/core/types";
import { validParkingPoint, type MapPoint } from "./reportParkingLocation";
import ReportParkingImageMap from "./ReportParkingImageMap";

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
  const [failure, setFailure] = useState<"data" | "access" | "webgl" | null>(null);
  const [retry, setRetry] = useState(0);
  const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
  const previewImage = process.env.NEXT_PUBLIC_PREVIEW_MAPBOX_ENABLED === "true" && typeof window !== "undefined" &&
    new URLSearchParams(location.search).get("map") === "image";
  const imageFallback = !!token && (!!failure || previewImage);

  useEffect(() => {
    let active = true;
    let map: MapboxMap | null = null;
    let observer: ResizeObserver | null = null;
    let painted = false;
    setReady(false); setFailure(null);
    const diagnose = (reason: string) => {
      // Local preview diagnostics contain a category only, never the token, URL or coordinates.
      if (["127.0.0.1", "localhost", "[::1]"].includes(location.hostname)) console.info("[parking-map]", reason);
    };
    if (previewImage) return;
    if (!token) { diagnose("public-map-config-missing"); setFailure("access"); return; }
    // Include SDK load time; don't fail an already drawn map because an optional tile is still loading.
    const deadline = setTimeout(() => {
      if (active && !painted) {
        diagnose("initial-draw-timeout");
        setFailure(current => current ?? "data");
      }
    }, 7000);
    const markReady = () => {
      if (!active || painted) return;
      painted = true;
      clearTimeout(deadline);
      setReady(true);
      setFailure(null);
    };
    void import("mapbox-gl").then(({ default: lib }) => {
      if (!active || !host.current) return;
      if (!lib.supported()) { clearTimeout(deadline); diagnose("webgl-unsupported"); setFailure("webgl"); return; }
      const start = callbacks.current.center;
      map = new lib.Map({
        container: host.current, accessToken: token, style: "mapbox://styles/mapbox/streets-v12",
        center: ll(start ?? DEFAULT_CENTER), zoom: start ? 16 : 10, language: "ja",
        dragRotate: false, pitchWithRotate: false, attributionControl: false,
      });
      recordedMap.current = map; setSdk(lib);
      map.addControl(new lib.AttributionControl({ compact: true }), "bottom-right");
      map.addControl(new lib.NavigationControl({ showCompass: false }), "top-right");
      map.getCanvas().setAttribute("aria-label", "駐車場所の地図");
      map.getCanvas().style.cursor = "crosshair";
      map.on("load", markReady);
      map.on("render", () => {
        if (!painted && map?.isStyleLoaded()) markReady();
      });
      map.on("error", event => {
        const status = (event.error as { status?: number } | undefined)?.status;
        if (active && !painted && (status === 401 || status === 403)) {
          clearTimeout(deadline);
          diagnose("provider-access-refused");
          setFailure("access");
        }
      });
      map.on("webglcontextlost", () => { if (active) { diagnose("webgl-context-lost"); setFailure("webgl"); } });
      map.on("webglcontextrestored", () => {
        if (!active) return;
        if (painted) setFailure(null);
        else map?.triggerRepaint();
      });
      map.on("click", e => {
        const point = { lat: e.lngLat.lat, lng: e.lngLat.wrap().lng };
        if (validParkingPoint(point)) callbacks.current.onPin(point);
      });
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(() => map?.resize());
        observer.observe(host.current);
      }
    }).catch(() => { if (active) { clearTimeout(deadline); diagnose("sdk-or-map-initialization-failed"); setFailure("data"); } });
    return () => { active = false; clearTimeout(deadline); observer?.disconnect(); pinMarker.current = null; recordedMap.current = null; map?.remove(); };
  }, [previewImage, retry, token]);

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
      button.className = "grid h-11 w-11 place-items-center rounded-full border-2 border-white text-sm font-bold text-white shadow-lg focus-visible:outline-slate-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2";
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
      for (const cls of ["bg-slate-950", "ring-2", "ring-slate-900"]) button.classList.toggle(cls, selected);
      for (const cls of ["bg-slate-700"]) button.classList.toggle(cls, !selected);
      button.style.zIndex = selected ? "1" : "";
    }
  }, [ready, props.places, props.selectedPlaceId, sdk]);

  useEffect(() => {
    const map = recordedMap.current;
    if (!ready || !map || !sdk || !props.pin) { pinMarker.current?.remove(); pinMarker.current = null; return; }
    if (!pinMarker.current) pinMarker.current = new sdk.Marker({ color: "#0f172a" }).setLngLat(ll(props.pin)).addTo(map);
    else pinMarker.current.setLngLat(ll(props.pin));
  }, [ready, props.pin, sdk]);

  // Retain the same map host while the fallback runs; a late vector load can still recover.
  return <div className="space-y-2">
    {imageFallback && token && <ReportParkingImageMap key={retry} {...props} token={token} defaultCenter={DEFAULT_CENTER} onRetry={() => setRetry(x => x + 1)} />}
    <div className="relative isolate overflow-hidden rounded-xl">
      <div ref={host} data-testid="parking-map"
        className={`h-56 w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100 sm:h-72 ${failure || previewImage ? "pointer-events-none absolute inset-x-0 top-0 opacity-0" : "relative"}`}
        aria-hidden={!!failure || previewImage} inert={!!failure || previewImage} />
      {failure && !imageFallback && <div className="relative rounded-xl bg-slate-100 p-3 text-sm text-slate-700" role="status">
        <p>{failure === "webgl" ? "このブラウザでは地図を表示できません。" : "地図を読み込めません。"}</p>
        <button type="button" className="min-h-11 font-semibold underline" onClick={() => setRetry(x => x + 1)}>地図を再読み込み</button>
      </div>}
    </div>
    {failure || previewImage ? null : ready ? <button type="button" className="min-h-11 rounded px-1 text-sm text-slate-700 underline decoration-slate-400 underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-slate-900" onClick={() => {
      const point = recordedMap.current?.getCenter().wrap();
      if (point) { const p = { lat: point.lat, lng: point.lng }; if (validParkingPoint(p)) props.onPin(p); }
    }}>地図の中央にピンを置く</button> : <span role="status" className="sr-only">地図を読み込み中</span>}
  </div>;
}
