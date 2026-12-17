"use client";

// 承認画面の「返却場所」と「提出された写真」。一覧には場所の名前と枚数だけを出し、写真は開いたときに読み込む。
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faImages, faLocationDot } from "@fortawesome/free-solid-svg-icons";
import { EditorModal } from "@/lib/components/EditorModal";
import { Skeleton } from "@/lib/components/Skeleton";
import { useApi } from "@/lib/useApi";
import { DAILY_PHOTO_GROUPS, type DailyAttachmentDetail, type DailyAttachmentSummary, type DailyReturnPlace } from "@/lib/dailyAttachments";

const ReportParkingMap = dynamic(() => import("@/lib/map/ReportParkingMap"), { ssr: false });
const NO_PLACES: never[] = [];
const ignore = () => {};
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo" });

/** 一覧の行に置く入口。記録がなければ何も出さない。 */
export function DailyAttachmentLinks({ summary, onOpen }: { summary?: DailyAttachmentSummary; onOpen?: (first: "place" | "photo") => void }) {
  if (!summary || (!summary.places.length && !summary.photoCount)) return null;
  const style = "inline-flex min-h-9 min-w-0 items-center gap-1.5 rounded-md text-left text-xs text-slate-700 hover:text-slate-950 hover:underline";
  return <div className="flex flex-wrap items-center gap-x-4">
    {summary.places.length > 0 && <button type="button" className={style} onClick={() => onOpen?.("place")} aria-label={`返却場所 ${summary.places.map(place => place.name).join("、")}`}>
      <FontAwesomeIcon icon={faLocationDot} className="size-3 shrink-0 text-slate-400" />
      <span className="min-w-0 break-words">{summary.places.map(place => place.name).join("、")}</span>
    </button>}
    {summary.photoCount > 0 && <button type="button" className={`${style} whitespace-nowrap`} onClick={() => onOpen?.("photo")} aria-label={`写真 ${summary.photoCount}枚を見る`}>
      <FontAwesomeIcon icon={faImages} className="size-3 shrink-0 text-slate-400" />
      写真 <span className="tabular-nums">{summary.photoCount}</span>
    </button>}
  </div>;
}

type Item = { id: string; group: string; label: string; url: string | null; place?: DailyReturnPlace };

export function DailyAttachmentModal({ driverId, driverName, date, dateLabel, first, onClose }: {
  driverId: string; driverName: string; date: string; dateLabel: string; first: "place" | "photo"; onClose: () => void;
}) {
  // 写真のURLは短時間だけ有効。開いている間に差し替わると表示がちらつくので、自動の再取得はしない
  const { data, error, isInitialLoading, refresh } = useApi<DailyAttachmentDetail>(
    `/api/admin/daily/attachments?driverId=${encodeURIComponent(driverId)}&date=${date}`,
    { revalidateOnFocus: false, revalidateOnReconnect: false, revalidateIfStale: true },
  );
  const groups = useMemo(() => [
    { label: "返却場所", items: (data?.places ?? []).map((place): Item => ({ id: place.id, group: "place", label: place.name, url: null, place })) },
    ...DAILY_PHOTO_GROUPS.map(group => ({ label: group.label, items: (data?.photos ?? []).filter(photo => photo.group === group.value) as Item[] })),
  ].filter(group => group.items.length > 0), [data]);
  const items = useMemo(() => groups.flatMap(group => group.items), [groups]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [broken, setBroken] = useState<string | null>(null);
  const selected = items.find(item => item.id === selectedId)
    ?? items.find(item => first === "place" ? item.group === "place" : item.group !== "place") ?? items[0];
  const pin = useMemo(() => selected?.place?.lat != null && selected.place.lng != null ? { lat: selected.place.lat, lng: selected.place.lng } : null, [selected]);

  const select = (id: string) => { setSelectedId(id); setZoomed(false); };
  useEffect(() => {
    const move = (event: KeyboardEvent) => {
      if ((event.key !== "ArrowLeft" && event.key !== "ArrowRight") || !selected || (event.target as HTMLElement).closest?.("[data-attachment-map]")) return;
      const next = items[items.indexOf(selected) + (event.key === "ArrowRight" ? 1 : -1)];
      if (next) { event.preventDefault(); select(next.id); }
    };
    window.addEventListener("keydown", move);
    return () => window.removeEventListener("keydown", move);
  }, [items, selected]);

  return <EditorModal title={`${driverName}　${dateLabel}`} onClose={onClose} trapFocus>
    {isInitialLoading ? <Skeleton className="h-[50svh] w-full" />
      : error ? <div className="flex flex-wrap items-center gap-3 py-6 text-sm text-slate-700" role="alert">
        読み込めませんでした
        <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-4 font-medium" onClick={() => void refresh()}>再読み込み</button>
      </div>
      : !selected ? <p className="py-6 text-sm text-slate-600">写真と返却場所の記録はありません</p>
      : <div className="space-y-4">
        <figure>
          <div className="relative h-[46svh] overflow-auto rounded-lg bg-slate-100">
            {selected.place ? pin
              ? <div className="absolute inset-0" data-attachment-map><ReportParkingMap key={selected.id} center={pin} currentFix={null} pin={pin} places={NO_PLACES} selectedPlaceId={null} onPin={ignore} onPlace={ignore} onStatus={ignore} /></div>
              : <p className="grid h-full place-items-center text-sm text-slate-600">地図の位置は記録されていません</p>
              : selected.url && broken !== selected.url
                ? <button type="button" className={`block ${zoomed ? "w-[250%] cursor-zoom-out" : "h-full w-full cursor-zoom-in"}`} aria-label={zoomed ? "元の大きさに戻す" : "拡大"} onClick={() => setZoomed(value => !value)}>
                  <img src={selected.url} alt={selected.label} className={zoomed ? "block w-full max-w-none" : "h-full w-full object-contain"} onError={() => setBroken(selected.url)} />
                </button>
                : <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-slate-600" role="alert">
                  写真を表示できません
                  <button type="button" className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 font-medium text-slate-700" onClick={() => void refresh()}>再読み込み</button>
                </div>}
          </div>
          <figcaption className="mt-2 flex flex-wrap items-baseline gap-x-3 text-sm text-slate-800">
            <span className="font-medium">{selected.label}</span>
            {selected.place && <span className="tabular-nums text-slate-500">{timeOf(selected.place.at)}</span>}
            {selected.place?.note && <span className="min-w-0 break-words text-slate-600">{selected.place.note}</span>}
          </figcaption>
        </figure>
        {items.length > 1 && <div className="flex gap-5 overflow-x-auto pb-1">
          {groups.map(group => <section key={group.label} className="shrink-0" aria-label={group.label}>
            <h3 className="mb-1.5 text-xs font-medium text-slate-500">{group.label}</h3>
            <div className="flex gap-2">
              {group.items.map(item => <button key={item.id} type="button" onClick={() => select(item.id)} aria-pressed={item === selected} aria-label={item.label}
                className={`grid size-16 shrink-0 place-items-center overflow-hidden rounded-md border-2 bg-slate-100 ${item === selected ? "border-slate-900" : "border-transparent hover:border-slate-300"}`}>
                {item.url ? <img src={item.url} alt="" loading="lazy" className="size-full object-cover" /> : <FontAwesomeIcon icon={item.place ? faLocationDot : faImages} className="size-5 text-slate-500" />}
              </button>)}
            </div>
          </section>)}
        </div>}
      </div>}
  </EditorModal>;
}
