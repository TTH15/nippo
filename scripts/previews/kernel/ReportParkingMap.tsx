import type { ParkingMapProps } from "../../../apps/web/src/lib/map/ReportParkingMap";
export default function ReportParkingMap({ center, pin, onPin, places, onPlace, selectedPlaceId }: ParkingMapProps) {
  if (new URL(location.href).searchParams.get("scenario") === "parking-map-error")
    return <p role="status" className="rounded-xl bg-slate-100 p-3">地図を表示できません。登録場所は下から選べます。</p>;
  const point = center ?? { lat: 34.7, lng: 135.5 };
  return <div className="space-y-2">
    <div aria-label="駐車場所の地図（架空）" className="relative grid h-56 place-items-center overflow-hidden rounded-xl bg-emerald-50"
      style={{ background: "repeating-linear-gradient(42deg,#e3f2e7 0 34px,#f8fafc 34px 40px,#dbeaf1 40px 63px)" }}>
      <button type="button" className="absolute inset-0" aria-label="架空の地図にピンを置く"
        onClick={() => onPin({ lat: point.lat + 0.002, lng: point.lng + 0.001 })} />
      <span className="pointer-events-none z-10 rounded-full bg-white px-3 py-1 text-xs text-slate-700">{pin ? "📍 選んだ場所" : "サンプル地図"}</span>
      <div className="absolute bottom-3 z-10 flex gap-2">
        {places.slice(0,2).map(place => <button key={place.id} className={`min-h-11 rounded-lg px-2 text-xs shadow ${selectedPlaceId === place.id ? "bg-slate-900 text-white" : "bg-white"}`} aria-pressed={selectedPlaceId === place.id}
          type="button" aria-label={`地図で ${place.name} を選ぶ`} onClick={() => onPlace(place.id)}>{selectedPlaceId === place.id ? "✓" : "P"} {place.name}</button>)}
      </div>
    </div>
    <button type="button" className="min-h-11 rounded-lg border px-3 text-sm font-medium" onClick={() => onPin(point)}>地図の中央にピンを置く</button>
  </div>;
}
