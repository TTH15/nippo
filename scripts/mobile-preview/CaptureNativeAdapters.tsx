import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import { PreviewQr } from "../preview-qr";
import { View } from "./native";
import { playMotion } from "../preview-motion";
import front from "../preview-photos/front.jpg";
import right from "../preview-photos/right.jpg";
import rear from "../preview-photos/rear.jpg";
import left from "../preview-photos/left.jpg";
// 本番CaptureFlow / RewardsScreenをDOMで動かすための架空の端末機能。実カメラ・センサーは使わない。
const photos: Record<string, string> = { "車両の前": front, "車両の右": right, "車両の後ろ": rear, "車両の左": left };
const titleNow = () => document.querySelector('[data-testid="capture-title"]')?.textContent ?? "";
/** 架空のメーター。燃料計と走行距離だけを描く。 */
let meterImage = "";
const meter = () => {
  if (meterImage) return meterImage;
  const c = document.createElement("canvas"); c.width = 900; c.height = 1500; const x = c.getContext("2d")!;
  x.fillStyle = "#1b1e22"; x.fillRect(0, 0, 900, 1500); x.fillStyle = "#0a0b0d"; x.beginPath(); x.roundRect(60, 500, 780, 440, 150); x.fill(); x.strokeStyle = "#3b4149"; x.lineWidth = 8; x.stroke();
  const dial = (cx: number, r: number, max: number, step: number, at: number) => {
    x.strokeStyle = "#e9edf1"; x.fillStyle = "#e9edf1"; x.font = `${r / 6}px sans-serif`; x.textAlign = "center"; x.textBaseline = "middle"; x.lineWidth = 4;
    for (let v = 0; v <= max; v += step) { const a = Math.PI * (.75 + 1.5 * v / max); x.beginPath(); x.moveTo(cx + Math.cos(a) * r, 700 + Math.sin(a) * r); x.lineTo(cx + Math.cos(a) * r * .9, 700 + Math.sin(a) * r * .9); x.stroke(); x.fillText(String(v), cx + Math.cos(a) * r * .74, 700 + Math.sin(a) * r * .74); }
    const a = Math.PI * (.75 + 1.5 * at / max); x.strokeStyle = "#ff5a3c"; x.lineWidth = 9; x.beginPath(); x.moveTo(cx, 700); x.lineTo(cx + Math.cos(a) * r * .66, 700 + Math.sin(a) * r * .66); x.stroke();
  };
  dial(340, 170, 140, 20, 0);
  x.fillStyle = "#c9e6d2"; x.fillRect(570, 610, 210, 170); x.fillStyle = "#14201a"; x.font = "bold 44px monospace"; x.textAlign = "right"; x.fillText("48210", 745, 740); x.font = "20px sans-serif"; x.fillText("ODO km", 745, 700);
  x.textAlign = "left"; x.font = "24px sans-serif"; x.fillText("F", 590, 645); for (let i = 0; i < 6; i++) x.fillRect(620 + i * 22, 632, 16, i < 4 ? 26 : 4);
  return meterImage = c.toDataURL("image/jpeg", .85);
};
export type LensInfo = { deviceType: string };
export const useSafeAreaInsets = () => ({ top: 12, right: 0, bottom: 16, left: 0 });
export const useCameraPermissions = () => [{ granted: true, canAskAgain: true }, async () => ({ granted: true })] as const;
export const CameraView = forwardRef<unknown, any>(function CameraView({ onCameraReady, onBarcodeScanned, onAvailableLensesChanged, onLayout, barcodeScannerSettings, style }, ref) {
  const [title, setTitle] = useState(titleNow());
  useImperativeHandle(ref, () => ({
    takePictureAsync: async () => { const name = titleNow(), uri = photos[name] ?? meter(), landscape = /[左右]$/.test(name); return { uri, base64: uri.split(",")[1], width: landscape ? 1600 : 900, height: landscape ? 900 : 1400 }; },
    pausePreview: async () => {}, resumePreview: async () => {},
  }));
  useEffect(() => {
    const id = setTimeout(() => { onCameraReady?.(); onAvailableLensesChanged?.({ lenses: ["AVCaptureDeviceTypeBuiltInUltraWideCamera", "AVCaptureDeviceTypeBuiltInWideAngleCamera"].map(deviceType => ({ deviceType })) }); }, 50);
    const watch = setInterval(() => setTitle(titleNow()), 80);
    return () => { clearTimeout(id); clearInterval(watch); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const side = /[左右]$/.test(title);
  return <View onLayout={onLayout} style={{ ...style, position: "relative", overflow: "hidden", background: "#30383F" }}>
    {barcodeScannerSettings ? <PreviewQr bottom={120}>{onBarcodeScanned && <button data-testid="preview-scan" style={{ minHeight: 44, borderRadius: 10, background: "#e9ebed", color: "#252a30", fontWeight: 700, fontSize: 14 }} onClick={() => onBarcodeScanned({ data: "preview", cornerPoints: [] })}>確認用：QRを読み取る</button>}</PreviewQr>
      : side ? <div style={{ position: "absolute", inset: 0, containerType: "size" }}><img src={photos[title]} alt="" style={{ position: "absolute", left: "50%", top: "50%", width: "100cqh", height: "100cqw", maxWidth: "none", objectFit: "cover", transform: "translate(-50%,-50%) rotate(-90deg)" }} /></div>
      : <img src={photos[title] ?? meter()} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />}
  </View>;
});
export const Accelerometer = { isAvailableAsync: async () => true, setUpdateInterval() {}, addListener(listener: (v: { x: number; y: number; z: number }) => void) { const began = Date.now(), id = setInterval(() => listener(Date.now() - began > 1600 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 }), 100); return { remove: () => clearInterval(id) }; } };
const angleOf: Record<string, string> = { "車両の前": "front", "車両の右": "right", "車両の後ろ": "rear", "車両の左": "left" };
export const DeviceMotion = { isAvailableAsync: async () => true, setUpdateInterval() {}, addListener(listener: (v: object) => void) {
  const zero = { x: 0, y: 0, z: 0 };
  // iPhone と同じ軸の名前で渡す
  return { remove: playMotion(() => angleOf[titleNow()] ?? "", ({ gravity: [x, y, z], rate, at }) => listener({ acceleration: zero, accelerationIncludingGravity: { x, y, z }, rotationRate: { gamma: rate[0], beta: rate[1], alpha: rate[2], timestamp: at } })) };
} };
export const ImpactFeedbackStyle = { Light: "light", Medium: "medium" };
export const NotificationFeedbackType = { Success: "success" };
export const impactAsync = async () => {};
export const notificationAsync = async () => {};
export function Skeleton({ className = "" }: { className?: string }) { return <div className={`bg-brand-100 rounded ${className}`} />; }
export function LicenseGuideOutline() { return null; }
