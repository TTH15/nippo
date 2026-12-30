import { useState } from "react";
import { setAim, type Aim } from "../preview-motion";
import { CaptureFlow } from "../../apps/mobile/src/components/CaptureFlow";
import { RewardsScreen } from "../../apps/mobile/src/screens/RewardsScreen";
import { previewVehicle } from "../../apps/mobile/ui-preview/vehicle";
import type { CaptureStep } from "../../apps/mobile/src/capture/steps";

const steps: CaptureStep[] = ["qr", "safety", "inspection", "meter"];
// 現行アプリの本体を架空データで表示する。
export function CurrentAppReview({ screen }: { screen: "rewards" | "capture" }) {
  const [open, setOpen] = useState(screen === "capture");
  const [status, setStatus] = useState("");
  return <>{screen === "capture" && <label style={{ position: "relative", zIndex: 100, display: "block", padding: 8, fontSize: 13 }}>側面を撮る向き <select aria-label="側面を撮る向き" defaultValue="ok" onChange={e => setAim(e.target.value as Aim)}><option value="ok">真横</option><option value="yaw">斜め</option><option value="tilt">下向き</option><option value="level">傾き</option></select></label>}
  <div data-testid="session-phone" style={{ width: "100%", maxWidth: 390, height: 780, margin: "16px auto", position: "relative", overflow: "auto", border: "1px solid #CBD5E1", borderRadius: 28 }}>
    {/* RN の Modal は中身を画面いっぱいに広げる */}
    {screen === "capture" && <style>{`[data-testid="session-phone"] [role="dialog"]{align-items:stretch!important}[data-testid="session-phone"] button:disabled{opacity:1}`}</style>}
    {screen === "rewards" ? <RewardsScreen /> : <>
      <button style={{ minHeight: 48, padding: 16 }} onClick={() => { setStatus(""); setOpen(true); }}>撮影を開く</button><p role="status">{status}</p>
      <CaptureFlow visible={open} steps={steps} headline="稼働開始" onQrScanned={async () => ({ ok: true, vehicle: previewVehicle })}
        onComplete={() => { setOpen(false); setStatus("撮影完了（架空）"); }} onCancel={() => { setOpen(false); setStatus("撮影をやめました"); }} />
    </>}
  </div></>;
}
