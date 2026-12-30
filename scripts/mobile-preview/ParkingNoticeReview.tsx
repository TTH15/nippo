import { useState } from "react";
import { CaptureFlow } from "../../apps/mobile/src/components/CaptureFlow";
import { ParkingRecord } from "../../apps/mobile/src/components/ParkingRecord";
import type { ParkingSpotValue } from "../../apps/mobile/src/components/ParkingSpot";
import { advanceParking, newWatch, usableCandidate, type ParkingWatch } from "../../apps/mobile/src/parkingCandidate";

// 判定・撮影・記録シートは本体のコード。位置と時刻、OSの通知は架空で、実際の測位や通知は出さない。
const garage = { id: "g", name: "伏見車庫", lat: 34.94, lng: 135.76 };
const start = Date.parse("2026-12-28T08:00:00+09:00");
type State = { watch: ParkingWatch; now: number; noticeAt: number | null; overdue?: boolean };
const initial = (): State => ({ watch: newWatch("s", [garage]), now: start, noticeAt: null });
const go = (s: State, minutes: number, north: number): State => {
  const now = s.now + minutes * 60_000, r = advanceParking(s.watch, { lat: garage.lat + north / 111_320, lng: garage.lng, accuracyM: 20, at: new Date(now).toISOString() }, now);
  return { watch: r.watch, now, noticeAt: r.notice ? r.notice.kind === "schedule" ? now + r.notice.delayMs : null : s.noticeAt };
};
const scenes: [string, () => State][] = [
  ["配達先で停車", () => ({ ...go(go(initial(), 5, 6000), 20, 6500), now: start + 60 * 60_000 })],
  ["車庫の前を通過", () => go(go(go(initial(), 60, 6000), 10, 30), 1, 3000)],
  ["車庫で5分停車", () => { const s = go(go(initial(), 60, 6000), 570, 30); return { ...s, now: s.now + 6 * 60_000 }; }],
  ["帰宅してから記録", () => go(go(go(initial(), 60, 6000), 570, 30), 50, 9000)],
  ["現在地を取れない", () => ({ ...go(initial(), 60, 6000), now: start + 11 * 60 * 60_000 })],
  ["記録を忘れた", () => ({ ...go(initial(), 60, 6000), now: start + 11 * 60 * 60_000, noticeAt: start + 11 * 60 * 60_000, overdue: true })],
];
const NO_GPS = 4, places = [garage, { ...garage, id: "k", name: "桂川車庫" }];

export function ParkingNoticeReview() {
  const [scene, setScene] = useState(2);
  const [state, setState] = useState(scenes[2][1]);
  const [capture, setCapture] = useState(false);
  const [open, setOpen] = useState(false);
  const [meter, setMeter] = useState(false);
  const [spot, setSpot] = useState<ParkingSpotValue | null>("here");
  const [placeName, setPlaceName] = useState("");
  const [listed, setListed] = useState(false);
  const [done, setDone] = useState("");
  const candidate = usableCandidate(state.watch, "s", state.now);
  const choose = (i: number) => { setScene(i); setState(scenes[i][1]()); setCapture(false); setOpen(false); setMeter(false); setListed(false); setDone(""); };
  const start = (camera: boolean) => { setSpot(!candidate ? "here" : candidate.leftAt ? null : "stop"); setOpen(true); setCapture(camera); };
  const time = new Date(state.now).toLocaleTimeString("ja-JP", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Tokyo" });
  const notified = state.noticeAt !== null && state.noticeAt <= state.now;
  return <div className="p-4 space-y-4">
    <div className="flex flex-wrap gap-2">{scenes.map(([label], i) => <button key={label} aria-pressed={scene === i} className={`min-h-11 rounded-lg border px-3 text-sm ${scene === i ? "bg-brand-900 text-white" : "bg-white"}`} onClick={() => choose(i)}>{label}</button>)}</div>
    <div data-testid="session-phone" style={{ maxWidth: 390, height: 720, margin: "0 auto", position: "relative", overflow: "auto", border: "1px solid #CBD5E1", borderRadius: 28, background: "#f6f7f8" }}>
      <style>{`[data-testid="session-phone"] [role="dialog"]{align-items:stretch!important}`}</style>
      {open && !capture ? <div className="flex min-h-full flex-col justify-end"><div className="flex flex-col gap-4 rounded-t-2xl bg-white p-5"><ParkingRecord message={listed && !spot ? "現在地を取得できませんでした。停めた場所を選んでください。" : null} places={listed ? places : null} placeName={placeName} onPlaceName={setPlaceName} tasksError={false} busy={false} meterTaken={meter} stopped={candidate} spot={spot} onSpot={setSpot} tasks={[]} captured={{}} onMeter={() => setCapture(true)} onExtra={() => {}} onSubmit={() => {
        if (scene === NO_GPS && spot === "here") { setListed(true); setSpot(null); return; }
        const name = spot === "stop" ? candidate!.placeName : spot === "here" ? "いまいる場所" : spot === "other" ? placeName : places.find(p => spot === `place:${p.id}`)?.name;
        setOpen(false); setDone(`業務終了（${name}・架空）`);
      }} onClose={() => setOpen(false)} /></div></div>
        : <div className="p-5 pt-10 text-center"><p className="text-5xl font-semibold">{time}</p>
          {notified && !done ? <button data-testid="notice" className="mt-8 w-full rounded-2xl bg-white p-4 text-left shadow" onClick={() => start(true)}><span className="block text-xs text-brand-600">ハコ虎</span><b className="block">{state.overdue ? "駐車の記録がまだです" : "駐車を記録しますか？"}</b><span className="text-sm">{state.overdue ? "車を停めたら、記録して業務を終えてください" : garage.name}</span></button> : <p className="mt-8 text-sm text-brand-600">{done || "通知なし"}</p>}
          {!notified && (candidate || scene === NO_GPS) && !done && <button className="mt-4 min-h-12 rounded-xl border bg-white px-4 font-bold" onClick={() => start(false)}>駐車を記録して業務終了</button>}</div>}
      <CaptureFlow visible={capture} steps={["meter"]} headline="駐車の記録" onQrScanned={async () => ({ ok: false, message: "" })} onComplete={() => { setMeter(true); setCapture(false); }} onCancel={() => setCapture(false)} />
    </div>
  </div>;
}
