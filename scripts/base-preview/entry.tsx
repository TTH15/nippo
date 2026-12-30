import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { BaseApp } from "../../apps/base/src/BaseApp";
import { createPreview } from "./platform";

const scenarios = [["normal", "通常"], ["empty", "空"], ["loading", "読込中"], ["error", "通信失敗"], ["forbidden", "権限なし"], ["conflict", "競合"], ["offline", "圏外で開始"], ["records-error", "写真の読込失敗"], ["photos-gone", "送信済み写真の期限切れ"], ["storage-error", "端末に保存できない"]] as const;
const devices = [["ipad-l", "iPad 横", 1180, 820], ["ipad-p", "iPad 縦", 820, 1180], ["split", "iPad 分割", 590, 820], ["390", "iPhone 390", 390, 844], ["320", "iPhone 320", 320, 568]] as const;
const query = new URLSearchParams(location.search);

/** 端末の幅は iframe で再現する。アプリは本番と同じく、自分の画面幅だけを見て1面・2面を切り替える。 */
function Shell() {
  const [scenario, setScenario] = useState(query.get("scenario") ?? "normal");
  const [device, setDevice] = useState<string>(query.get("device") ?? (innerWidth < 700 ? "390" : "ipad-l"));
  const [round, setRound] = useState(0);
  const [offline, setOffline] = useState(scenario === "offline");
  const frame = useRef<HTMLIFrameElement>(null);
  const [, , width, height] = devices.find(d => d[0] === device) ?? devices[0];
  const scale = Math.min(1, (innerWidth - 32) / width);
  const post = (message: object) => frame.current?.contentWindow?.postMessage(message, location.origin);
  const restart = (next: string) => { setScenario(next); setOffline(next === "offline"); setRound(r => r + 1); };
  return <main className="shell">
    <header>
      <strong>ハコ虎 Base プレビュー</strong>
      <label>状態 <select aria-label="状態" value={scenario} onChange={e => restart(e.target.value)}>{scenarios.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <label>端末 <select aria-label="端末" value={device} onChange={e => setDevice(e.target.value)}>{devices.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <label><input type="checkbox" checked={offline} onChange={e => { setOffline(e.target.checked); post({ online: !e.target.checked }); }} /> 圏外</label>
      <label>側面を撮る向き <select aria-label="側面を撮る向き" defaultValue="ok" onChange={e => post({ aim: e.target.value })}><option value="ok">真横</option><option value="yaw">斜め</option><option value="tilt">下向き</option><option value="level">傾き</option></select></label>
      <button type="button" onClick={() => post({ advance: 5 * 60_000 })}>5分放置</button>
      <button type="button" onClick={() => post({ expire: true })}>ログイン切れ</button>
      <button type="button" onClick={() => restart(scenario)}>最初から</button>
    </header>
    <div style={{ width: width * scale, height: height * scale, margin: "0 auto" }}><iframe ref={frame} key={`${scenario}-${round}`} title="ハコ虎 Base" src={`/preview/admin/base/app?scenario=${scenario}`} style={{ width, height, transform: `scale(${scale})`, transformOrigin: "0 0" }} /></div>
  </main>;
}

const root = createRoot(document.getElementById("root")!);
if (location.pathname.endsWith("/app")) {
  const { platform, Overlay } = await createPreview(query.get("scenario") ?? "normal");
  root.render(<div className="app"><BaseApp platform={platform} /><Overlay /></div>);
} else root.render(<Shell />);
