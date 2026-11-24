"use client";
import { useEffect, useRef, useState } from "react";
import type { ParkingMapProps } from "./ReportParkingMap";
import { type MapPoint, validParkingPoint } from "./reportParkingLocation";
import { mapImageOffset, mapImagePoint } from "./reportParkingProjection";

const controls = "grid h-11 w-11 place-items-center border-b border-slate-200 bg-white text-lg text-slate-900 last:border-0 disabled:text-slate-400";
// The initial frame can come from a device fix. Send only an area (~100 m grid),
// not the exact fix or selected pin. User-initiated moves use the rounded frame.
const initial = (point: MapPoint, precision = 3) => ({
  center: { lng: Number(point.lng.toFixed(precision)), lat: Number(Math.max(-85, Math.min(85, point.lat)).toFixed(precision)) },
  zoom: 16,
});
export default function ReportParkingImageMap({ center, defaultCenter, places, pin, selectedPlaceId, onPin, onPlace, token, onRetry }: ParkingMapProps & {
  defaultCenter: MapPoint;
  token: string;
  onRetry: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [frame, setFrame] = useState(() => ({ ...initial(center ?? defaultCenter), zoom: center ? 16 : 10 }));
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [loaded, setLoaded] = useState("");
  const [failed, setFailed] = useState("");
  useEffect(() => {
    if (center) setFrame(initial(center));
  }, [center]);
  useEffect(() => {
    if (!host.current) return;
    const el = host.current;
    const measure = () => setSize(s => {
      const width = Math.min(1280, el.clientWidth), height = Math.min(1280, el.clientHeight);
      return s.width === width && s.height === height ? s : { width, height };
    });
    measure();
    if (typeof ResizeObserver === "undefined") { window.addEventListener("resize", measure); return () => window.removeEventListener("resize", measure); }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const request = size.width && size.height ? `https://api.mapbox.com/styles/v1/mapbox/streets-v12/static/${frame.center.lng},${frame.center.lat},${frame.zoom}/${size.width}x${size.height}@2x?access_token=${encodeURIComponent(token)}` : "";
  const ready = !!request && loaded === request;
  const error = !!request && failed === request;
  useEffect(() => {
    if (!request || ready || error) return;
    const timer = setTimeout(() => setFailed(request), 10_000);
    return () => clearTimeout(timer);
  }, [request, ready, error]);
  const placeOnImage = (p: MapPoint) => {
    const offset = mapImageOffset(p, frame.center, frame.zoom);
    if (Math.abs(offset.x) > size.width / 2 - 12 || Math.abs(offset.y) > size.height / 2 - 12) return null;
    return { left: `calc(50% + ${offset.x}px)`, top: `calc(50% + ${offset.y}px)` };
  };
  const pinStyle = pin && placeOnImage(pin);
  const updateZoom = (amount: number) => setFrame(f => ({ ...f, zoom: Math.max(4, Math.min(20, f.zoom + amount)) }));
  const shift = (x: number, y: number) => setFrame(f => ({ ...initial(mapImagePoint(f.center, f.zoom, x, y), 5), zoom: f.zoom }));

  return <div className="space-y-2">
    <div ref={host} data-testid="parking-image-map" className="relative isolate h-56 touch-none overflow-hidden rounded-xl bg-slate-100 sm:h-72">
      {request && <>
        {/* Direct image preserves Mapbox's supplied logo and copyright, and does not require WebGL or a worker. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img key={request} src={request} alt="駐車場所の地図" draggable={false} onLoad={() => { setLoaded(request); setFailed(""); }} onError={() => setFailed(request)}
          className="pointer-events-none absolute left-1/2 top-1/2 max-w-none -translate-x-1/2 -translate-y-1/2" width={size.width} height={size.height} />
      </>}
      {ready && <>
        <button type="button" className="absolute inset-0 cursor-crosshair outline-offset-[-3px]" aria-label="地図の中央にピンを置く。矢印キーで移動"
          onKeyDown={e => {
            const off = { ArrowLeft: [-80, 0], ArrowRight: [80, 0], ArrowUp: [0, -80], ArrowDown: [0, 80] }[e.key];
            if (off) { e.preventDefault(); shift(off[0], off[1]); }
          }}
          onPointerDown={e => { drag.current = { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture?.(e.pointerId); }}
          onPointerCancel={() => { drag.current = null; }}
          onPointerUp={e => {
            const start = drag.current;
            drag.current = null;
            if (!start) return;
            const dx = e.clientX - start.x, dy = e.clientY - start.y;
            if (Math.hypot(dx, dy) > 8) { shift(-dx, -dy); return; }
            const rect = e.currentTarget.getBoundingClientRect();
            onPin(mapImagePoint(frame.center, frame.zoom, e.clientX - rect.left - rect.width / 2, e.clientY - rect.top - rect.height / 2));
          }}
          onClick={e => { if (e.detail === 0) onPin(frame.center); }} />
        {places.filter(validParkingPoint).map(place => {
          const position = placeOnImage(place);
          const selected = place.id === selectedPlaceId;
          return position && <button key={place.id} type="button" style={position} aria-label={`地図で ${place.name} を選ぶ`} aria-pressed={selected}
            onClick={() => onPlace(place.id)} className={`absolute grid h-10 w-10 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-white text-sm font-bold text-white shadow ${selected ? "bg-slate-950 ring-2 ring-slate-900" : "bg-slate-700"}`}>{selected ? "✓" : "P"}</button>;
        })}
        {pinStyle && <span aria-hidden="true" style={pinStyle} className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-slate-950 shadow" />}
        <div className="absolute right-2 top-2 overflow-hidden rounded-lg shadow">
          <button type="button" aria-label="拡大" className={controls} disabled={frame.zoom >= 20} onClick={() => updateZoom(1)}>+</button>
          <button type="button" aria-label="縮小" className={controls} disabled={frame.zoom <= 4} onClick={() => updateZoom(-1)}>−</button>
        </div>
      </>}
      {error && !ready && <div className="absolute inset-0 bg-slate-100 p-3 text-sm text-slate-700" role="status">
        <p>地図を読み込めません。</p>
        <button type="button" className="min-h-11 font-semibold underline" onClick={onRetry}>地図を再読み込み</button>
      </div>}
    </div>
    {ready ? <button type="button" className="min-h-11 rounded px-1 text-sm text-slate-700 underline decoration-slate-400 underline-offset-4" onClick={() => onPin(frame.center)}>地図の中央にピンを置く</button> : !error && <span className="sr-only" role="status">地図を読み込み中</span>}
  </div>;
}
