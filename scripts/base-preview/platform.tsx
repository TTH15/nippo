import { useEffect, useRef, useState } from "react";
import type { BasePlatform, Saved } from "../../apps/base/src/platform";
import { BaseError, type Damage, type Handoff, type HandoffInput, type Operator, type Photo } from "../../apps/base/src/model/types";
import { effectiveHandoffs, latestHandoffId, previousPhoto, vehicleState } from "../../apps/base/src/model/handoff";
import front from "../preview-photos/front.jpg";
import right from "../preview-photos/right.jpg";
import rear from "../preview-photos/rear.jpg";
import left from "../preview-photos/left.jpg";
import { PreviewQr } from "../preview-qr";
import { SideShotTracker, sideCheckMessage } from "@repo/core/logic/sideShot";
import { playMotion, setAim } from "../preview-motion";
import { damages as savedDamages, operators, snapshot, START } from "./fixtures";

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
/** 実写の代わりに、街の3Dから書き出した軽バンの写真（scripts/render-preview-vehicle-photos.mjs）。追加の写真は後ろの右下を拡大したもの。 */
const photos: Record<string, string> = { front, right, rear, left, extra: rear } as never;

export async function createPreview(scenario: string) {
  const photo = (angle: Photo["angle"]) => photos[angle];
  const data = snapshot(scenario, photo);
  let online = scenario !== "offline", skew = 0, sequence = 100, conflictPending = scenario === "conflict", failPending = scenario === "error";
  const booted = Date.now(), listeners = new Set<() => void>(), seen = new Set<string>();
  const now = () => START + (Date.now() - booted) + skew;
  let current: Operator = operators[0], expired = false, failRecords = scenario === "records-error", photosGone = scenario === "photos-gone";
  let damages: (Damage & { vehicleId: string })[] = scenario === "empty" ? [] : savedDamages(photo);
  const uploaded = new Map<string, string>();
  // persist=1 のときだけ、ページを開き直しても未送信と入力中が残る（アプリを閉じて開き直した状態の確認用）
  const persist = new URLSearchParams(location.search).has("persist");
  let memory: string | null = persist ? sessionStorage.getItem("base-preview") : null;
  const check = () => {
    if (!online) throw new BaseError("offline");
    if (expired) throw new BaseError("ended");
  };
  const find = (id: string) => data.vehicles.find(v => v.id === id)!;
  let ask: (resolve: (o: Operator | null) => void) => void = r => r(null);
  let toast: (text: string) => void = () => {};

  const append = (input: Omit<HandoffInput, "requestId" | "expectedLatestId">, operatorName: string) => {
    const row: Handoff = { ...input, id: `h${++sequence}`, receivedAt: new Date(now()).toISOString(), operatorName };
    const rows = data.handoffs.filter(h => h.vehicleId === row.vehicleId).reverse();
    for (const { mark, uri } of row.photos) {
      if (!mark) continue;
      const before = mark.isNew ? previousPhoto(rows, mark.angle) : null, view = row.photos.find(p => p.angle === mark.angle)!;
      const span = before ? effectiveHandoffs(rows).filter(h => h.vehicleMoved && data.handoffs.indexOf(h) >= data.handoffs.indexOf(before.handoff)).reverse().map(h => h.to) : [];
      const holders = before ? [...new Set([...span, row.from])].map(id => id ? { id, name: data.people.find(p => p.id === id)!.name } : null) : [];
      damages = [{ id: `d${++sequence}`, vehicleId: row.vehicleId, ...mark, uri, viewPath: view.path!, viewUri: view.uri, foundAt: row.handedAt, operatorName, since: before?.handoff.handedAt ?? null, holders }, ...damages];
    }
    data.handoffs = [...data.handoffs, { ...row, photos: row.photos.map(({ mark: _, ...p }) => p) }];
  };
  const platform: BasePlatform = {
    now, newId: () => crypto.randomUUID(),
    isOnline: () => online,
    subscribeOnline: l => { listeners.add(l); return () => listeners.delete(l); },
    signIn: async () => { const o = await new Promise<Operator | null>(r => ask(r)); if (o) { current = o; expired = false; } return o; },
    signOut: () => {},
    storage: {
      load: async () => memory ? JSON.parse(memory) as Saved : null,
      save: async saved => { if (scenario === "storage-error") throw new Error("full"); memory = JSON.stringify(saved); if (persist) sessionStorage.setItem("base-preview", memory); },
    },
    call: phone => toast(`${phone} へ発信（プレビューでは発信しません）`),
    takePhoto: async angle => { await wait(250); return photo(angle); },
    // 判定は本体と同じ SideShotTracker。センサーだけ代用
    useSideShot: (active, side, frontTaken) => {
      const tracker = useRef(new SideShotTracker()), target = useRef({ side, frontTaken }), [message, setMessage] = useState<string | null>(null), [stuck, setStuck] = useState(false), [allowed, setAllowed] = useState(false);
      target.current = { side, frontTaken };
      useEffect(() => { if (!active) return; tracker.current.reset(); return playMotion(() => target.current.side ?? "front", ({ gravity, rate, at }) => { tracker.current.push({ gravity: gravity as never, rate: rate.map(v => v * Math.PI / 180) as never, at }); const t = target.current; setMessage(t.side && sideCheckMessage(tracker.current.check(t.side, t.frontTaken), t.side)); }); }, [active]);
      const blocked = !!side && !!message && !allowed;
      useEffect(() => { setAllowed(false); }, [side]);
      useEffect(() => { setStuck(false); if (!blocked) return; const t = setTimeout(() => setStuck(true), 8000); return () => clearTimeout(t); }, [blocked, side]);
      return { message: blocked ? message : null, allow: blocked && stuck ? () => setAllowed(true) : undefined, markFront: () => tracker.current.markFront() };
    },
    Viewfinder: ({ angle }) => <img src={photos[angle]} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />,
    QrScanner: ({ paused, onRead }) => <PreviewQr>{!paused && <>
      {data.vehicles.slice(0, 3).map(v => <PreviewButton key={v.id} label={`${v.plate.number_prefix} ${v.plate.number_hiragana} ${v.plate.number_numeric}`} onClick={() => onRead(v.id)} />)}
      <PreviewButton label="ほかの会社の車両" onClick={() => onRead("unknown")} />
      <PreviewButton label="貼り替え前のQR" onClick={() => onRead("revoked")} />
    </>}</PreviewQr>,
    api: {
      load: async () => {
        await wait(350);
        if (scenario === "loading") await new Promise(() => {});
        check();
        if (scenario === "forbidden") throw new BaseError("forbidden");
        if (failPending) { failPending = false; throw new BaseError("failed"); }
        return { ...data, handoffs: data.handoffs.map(h => ({ ...h, photos: h.photos.map(p => ({ ...p, uri: null })) })) };
      },
      records: async (vehicleId, before) => {
        await wait(400);
        check();
        if (failRecords) { failRecords = false; throw new BaseError("failed"); }
        const rows = data.handoffs.filter(h => h.vehicleId === vehicleId).reverse(), from = before ? rows.findIndex(h => h.id === before) + 1 : 0, page = rows.slice(from, from + 3);
        const holder = vehicleState(data, find(vehicleId)).holder, phone = holder.kind === "person" ? data.people.findIndex(p => p.id === holder.personId) : -1;
        return { contact: holder.kind === "person" && phone >= 0 ? { personId: holder.personId, phone: `090-0000-000${phone + 1}` } : null, handoffs: page, next: rows.length > from + 3 ? page[2].id : null, damages: before ? [] : damages.filter(d => d.vehicleId === vehicleId) };
      },
      uploadPhoto: async uri => { await wait(120); check(); const path = `saved/${uploaded.size}-${crypto.randomUUID()}`; uploaded.set(path, uri); return path; },
      resolveQr: async qr => { await wait(300); check(); return qr === "unknown" || qr === "revoked" ? { error: qr } : { vehicleId: qr }; },
      addKey: async (vehicleId, label) => {
        await wait(300); check();
        const v = find(vehicleId);
        if (v.keys.some(k => k.label === label)) throw new BaseError("duplicate");
        data.vehicles = data.vehicles.map(x => x === v ? { ...v, keys: [...v.keys, { id: `k${++sequence}`, label }] } : x);
      },
      retireKey: async (vehicleId, keyId) => { await wait(300); check(); data.vehicles = data.vehicles.map(v => v.id === vehicleId ? { ...v, keys: v.keys.filter(k => k.id !== keyId) } : v); },
      closeDamage: async (_, id) => { await wait(300); check(); damages = damages.filter(d => d.id !== id); },
      record: async input => {
        const operatorName = current.name;
        await wait(600);
        check();
        if (input.photos.some(p => !p.path)) throw new BaseError("invalid");
        if (photosGone) { photosGone = false; throw new BaseError("photos"); }
        if (seen.has(input.requestId)) return;
        if (conflictPending) {
          conflictPending = false;
          const { requestId: _, expectedLatestId: __, ...rest } = input;
          append({ ...rest, to: input.to ? "p7" : null, keyIds: [], photos: [], note: "", acknowledged: true, correctsId: null, cancelled: false, vehicleMoved: true, handedAt: new Date(now() - 1000).toISOString() }, "藤井 健");
        }
        if (latestHandoffId(data, input.vehicleId) !== input.expectedLatestId) throw new BaseError("conflict");
        seen.add(input.requestId);
        const { requestId: _, expectedLatestId: __, ...rest } = input;
        append(rest, operatorName);
      },
    },
  };

  const setOnline = (value: boolean) => { online = value; listeners.forEach(l => l()); };
  addEventListener("message", e => {
    if (e.origin !== location.origin) return;
    if (e.data?.online !== undefined) setOnline(e.data.online);
    if (e.data?.advance) skew += e.data.advance;
    if (e.data?.expire) expired = true;
    if (e.data?.aim) setAim(e.data.aim);
  });

  /** 端末側の画面の代用。アプリの画面ではない。 */
  function Overlay() {
    const [resolver, setResolver] = useState<((o: Operator | null) => void) | null>(null);
    const [text, setText] = useState("");
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    useEffect(() => {
      ask = r => setResolver(() => r);
      toast = t => { setText(t); clearTimeout(timer.current); timer.current = setTimeout(() => setText(""), 3000); };
    }, []);
    const answer = (o: Operator | null) => { resolver?.(o); setResolver(null); };
    return <>
      {resolver && <div role="dialog" aria-label="パスキー確認の代用" style={{ position: "fixed", inset: 0, zIndex: 50, background: "#0006", display: "grid", placeItems: "center", padding: 20 }}><div style={{ background: "#fff", borderRadius: 16, padding: 20, width: 300 }}>
        <PreviewPanel title="端末のパスキー画面の代わり">{operators.map(o => <PreviewButton key={o.id} label={o.name} onClick={() => answer(o)} />)}<PreviewButton label="やめる" onClick={() => answer(null)} /></PreviewPanel></div></div>}
      {text && <div role="status" style={{ position: "fixed", left: 20, right: 20, bottom: 90, zIndex: 60, background: "#15181c", color: "#fff", borderRadius: 12, padding: 14, textAlign: "center", fontSize: 14 }}>{text}</div>}
    </>;
  }
  return { platform, Overlay };
}

const PreviewPanel = ({ title, children }: { title: string; children: React.ReactNode }) => <div style={{ display: "grid", gap: 8, border: "1px dashed #7c848f", borderRadius: 12, padding: 14 }}><span style={{ fontSize: 13, color: "#5b636e" }}>{title}</span>{children}</div>;
const PreviewButton = ({ label, onClick }: { label: string; onClick: () => void }) => <button type="button" onClick={onClick} style={{ minHeight: 44, padding: "0 12px", borderRadius: 10, background: "#e9ebed", color: "#252a30", fontWeight: 700, fontSize: 14 }}>{label}</button>;
