"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ParkingMapProps } from "./ReportParkingMap";
import { type MapPoint, validParkingPoint } from "./reportParkingLocation";
import { mapImageAreaCenter, mapImageOffset, mapImagePoint } from "./reportParkingProjection";
import { useParkingLongPress } from "./useParkingLongPress";

const control = "grid h-11 w-11 place-items-center border-b border-slate-200 bg-white text-lg text-slate-900 last:border-0 disabled:text-slate-400";
type Camera = { center: MapPoint; zoom: number };
type ImageFrame = Camera & { width: number; height: number; scale: number; area: MapPoint; url: string };

export default function ReportParkingImageMap({ center, currentFix, defaultCenter, places, pin, selectedPlaceId, onPin, onPlace, onStatus, token, onRetry }: ParkingMapProps & {
  defaultCenter: MapPoint;
  token: string;
  onRetry: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [camera, setCamera] = useState<Camera>(() => ({ center: center ?? defaultCenter, zoom: center ? 16 : 10 }));
  const [settled, setSettled] = useState(camera);
  const [size, setSize] = useState({ width: 0, height: 0, scale: 1 });
  const [presented, setPresented] = useState<ImageFrame | null>(null);
  const [failed, setFailed] = useState("");
  const centerLat = center?.lat, centerLng = center?.lng;
  useEffect(() => {
    if (centerLat !== undefined && centerLng !== undefined) setCamera({ center: { lat: centerLat, lng: centerLng }, zoom: 16 });
  }, [centerLat, centerLng]);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(camera), 120);
    return () => clearTimeout(timer);
  }, [camera]);
  useEffect(() => {
    if (!host.current) return;
    const el = host.current;
    function measure() {
      setSize(prev => {
        const w = el.clientWidth, h = el.clientHeight;
        if (!w || !h) return prev;
        const scale = Math.max(prev.scale, Math.ceil(Math.max(w, h) / 1024));
        // Buffer camera/grid offsets, browser toolbar motion and ordinary viewport resizing.
        const width = Math.min(1280, Math.max(prev.width, Math.ceil((w / scale + 224) / 256) * 256));
        const height = Math.min(1280, Math.max(prev.height, Math.ceil((h / scale + 224) / 256) * 256));
        return prev.width === width && prev.height === height && prev.scale === scale ? prev : { width, height, scale };
      });
    }
    measure();
    if (typeof ResizeObserver === "undefined") { window.addEventListener("resize", measure); return () => window.removeEventListener("resize", measure); }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const request = useMemo<ImageFrame | null>(() => {
    if (!size.width || !size.height) return null;
    const area = mapImageAreaCenter(settled.center, settled.zoom);
    const url = `https://api.mapbox.com/styles/v1/mapbox/streets-v12/static/${area.lng.toFixed(7)},${area.lat.toFixed(7)},${settled.zoom}/${size.width}x${size.height}@2x?logo=false&attribution=false&access_token=${encodeURIComponent(token)}`;
    return { ...settled, ...size, area, url };
  }, [settled, size, token]);
  const pending = request && presented?.url !== request.url ? request : null;
  // Panning within the same provider grid reuses the decoded image and only moves it in the viewport.
  const visible = presented && request?.url === presented.url ? request : presented;
  const error = !!request && failed === request.url;
  useEffect(() => { onStatus(visible ? "ready" : error ? "unavailable" : "loading"); }, [error, onStatus, visible]);
  useEffect(() => {
    if (!pending || error) return;
    const timer = setTimeout(() => setFailed(pending.url), 10_000);
    return () => clearTimeout(timer);
  }, [pending, error]);

  const pinAt = (x: number, y: number) => {
    const rect = host.current?.getBoundingClientRect();
    if (rect && visible) onPin(mapImagePoint(visible.center, visible.zoom, (x - rect.left - rect.width / 2) / visible.scale, (y - rect.top - rect.height / 2) / visible.scale));
  };
  const hold = useParkingLongPress(pinAt);
  const placeOnImage = (p: MapPoint) => {
    if (!visible || !host.current) return null;
    const offset = mapImageOffset(p, visible.center, visible.zoom);
    const x = offset.x * visible.scale, y = offset.y * visible.scale;
    if (Math.abs(x) > host.current.clientWidth / 2 - 14 || Math.abs(y) > host.current.clientHeight / 2 - 14) return null;
    return { left: `calc(50% + ${x}px)`, top: `calc(50% + ${y}px)` };
  };
  const pointStyle = pin && placeOnImage(pin);
  const fixStyle = currentFix && placeOnImage(currentFix);
  const zoom = (amount: number) => setCamera(f => ({ ...f, zoom: Math.max(4, Math.min(20, f.zoom + amount)) }));
  const shift = (x: number, y: number) => setCamera(f => ({ ...f, center: mapImagePoint(f.center, f.zoom, x / (visible?.scale ?? 1), y / (visible?.scale ?? 1)) }));
  const images = visible ? [visible, ...(pending ? [pending] : [])] : pending ? [pending] : [];
  return <div ref={host} data-testid="parking-image-map" className="absolute inset-0 touch-none overflow-hidden bg-slate-100">
    {images.map(frame => {
      const shown = frame.url === visible?.url;
      const offset = mapImageOffset(frame.center, frame.area, frame.zoom);
      return (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img key={frame.url} src={frame.url} alt={shown ? "駐車場所の地図" : ""} draggable={false}
          onLoad={() => { if (pending?.url === frame.url) { setPresented(frame); setFailed(""); } }} onError={() => { if (pending?.url === frame.url) setFailed(frame.url); }}
          className={`pointer-events-none absolute max-w-none -translate-x-1/2 -translate-y-1/2 ${shown ? "" : "invisible"}`}
          style={{ left: `calc(50% + ${-offset.x * frame.scale}px)`, top: `calc(50% + ${-offset.y * frame.scale}px)` }}
          width={frame.width * frame.scale} height={frame.height * frame.scale} />
      );
    })}
    {visible && <>
      <button type="button" className="absolute inset-0 cursor-grab outline-offset-[-3px] active:cursor-grabbing" aria-label="駐車場所の地図。長押しでピンを置く。キーボードでは Enter キー。"
        onKeyDown={e => {
          const off = { ArrowLeft: [-80, 0], ArrowRight: [80, 0], ArrowUp: [0, -80], ArrowDown: [0, 80] }[e.key];
          if (off) { e.preventDefault(); shift(off[0], off[1]); }
        }}
        onPointerDown={e => {
          if (!e.isPrimary || e.button !== 0) { hold.finish(); return; }
          drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
          hold.start(e.pointerId, e.clientX, e.clientY);
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={e => hold.move(e.pointerId, e.clientX, e.clientY)}
        onPointerCancel={() => { drag.current = null; hold.finish(); }}
        onPointerUp={e => {
          const start = drag.current;
          drag.current = null;
          const selected = hold.finish();
          if (selected || !start || start.id !== e.pointerId) return;
          const dx = e.clientX - start.x, dy = e.clientY - start.y;
          if (Math.hypot(dx, dy) > 9) shift(-dx, -dy);
        }}
        onContextMenu={e => {
          e.preventDefault();
          if (e.button === 2 && !hold.finish()) pinAt(e.clientX, e.clientY);
        }}
        onClick={e => { if (e.detail === 0) onPin(visible.center); }} />
      {fixStyle && <span role="img" aria-label="現在地" style={fixStyle} className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-blue-600 shadow" />}
      {places.filter(validParkingPoint).map(place => {
        const position = placeOnImage(place);
        const selected = place.id === selectedPlaceId;
        return position && <button key={place.id} type="button" style={position} aria-label={`地図で ${place.name} を選ぶ`} aria-pressed={selected}
          onClick={() => onPlace(place.id)} className={`absolute min-h-10 -translate-x-1/2 -translate-y-[calc(100%+.375rem)] whitespace-nowrap rounded-full border-2 px-2.5 text-xs font-semibold shadow ${selected ? "border-slate-950 bg-slate-950 text-white" : "border-white bg-white text-slate-900"}`}>{selected ? "✓" : "P"} {place.name}</button>;
      })}
      {pointStyle && <span aria-hidden="true" style={pointStyle} className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-slate-950 shadow" />}
      {currentFix && <button type="button" aria-label="現在地に戻る" className="absolute left-4 top-[max(3.85rem,calc(env(safe-area-inset-top)+3rem))] grid h-11 w-11 place-items-center rounded-full bg-white text-xl text-slate-900 shadow"
        onClick={() => setCamera({ center: currentFix, zoom: 16 })}><span aria-hidden="true">◎</span></button>}
      <div className="absolute right-3 top-[max(2.75rem,calc(env(safe-area-inset-top)+2rem))] overflow-hidden rounded-lg shadow">
        <button type="button" aria-label="拡大" className={control} disabled={camera.zoom >= 20} onClick={() => zoom(1)}>+</button>
        <button type="button" aria-label="縮小" className={control} disabled={camera.zoom <= 4} onClick={() => zoom(-1)}>−</button>
      </div>
      <div className="absolute right-2 top-[max(.35rem,env(safe-area-inset-top))] flex max-w-[52%] flex-wrap items-center gap-x-1.5 rounded bg-white/80 px-1 text-[10px] text-slate-700">
        <a className="mapboxgl-ctrl-logo !h-4 !w-12 !bg-contain" aria-label="Mapbox" href="https://www.mapbox.com/" target="_blank" rel="noreferrer" />
        <a href="https://www.mapbox.com/about/maps/" target="_blank" rel="noreferrer">© Mapbox</a>
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>
        <a href={`https://apps.mapbox.com/feedback/#/${visible.area.lng}/${visible.area.lat}/${visible.zoom}`} target="_blank" rel="noreferrer">地図を改善</a>
      </div>
    </>}
    {error && <div className="absolute inset-x-3 top-28 mx-auto max-w-md rounded-xl bg-white p-3 text-sm text-slate-700 shadow" role="status">
      <p>{visible ? "地図を更新できません。" : "地図を読み込めません。"}</p>
      <button type="button" className="min-h-11 font-semibold underline" onClick={onRetry}>地図を再読み込み</button>
    </div>}
    {!visible && !error && <span className="sr-only" role="status">地図を読み込み中</span>}
  </div>;
}
