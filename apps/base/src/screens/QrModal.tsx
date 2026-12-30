import { useEffect, useRef, useState } from "react";
import { Modal, Pressable, Text, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { qrMotionTarget, type QrMotionTarget, type QrPoint } from "../capture/qr-geometry";
import { AppIcon } from "../components/AppIcon";
import { QrScanFrame } from "../components/QrScanFrame";
import { VehiclePlate } from "../components/VehiclePlate";
import { Button } from "../components/ui";
import { BaseError, type Snapshot, type Vehicle } from "../model/types";
import { useBase } from "../store";

const qrProblems = { unknown: "この会社の車両ではありません", revoked: "貼り替え前の古いQRです", pending: "まだ使い始めていないQRです" };

/** 車両のQRを読み、どの車か見せてから車両の画面へ進む。 */
export function QrModal({ onVehicle, onClose }: { onVehicle: (id: string) => void; onClose: () => void }) {
  const { platform, data, reload } = useBase();
  const { QrScanner } = platform;
  const { width, height } = useWindowDimensions();
  const beside = width > height && height < 600; // 横に持ったスマホは結果を右に置く
  const [found, setFound] = useState<Vehicle | null>(null);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState("");
  const [tooSmall, setTooSmall] = useState(false);
  const [target, setTarget] = useState<QrMotionTarget | null>(null);
  const size = useRef({ width: 0, height: 0 });
  const done = useRef(onVehicle); done.current = onVehicle;
  const handled = useRef(false), open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  const read = async (qr: string, corners: QrPoint[] = []) => {
    if (handled.current) return;
    const position = qrMotionTarget(corners, size.current.width, size.current.height);
    if (corners.length >= 4 && !position) { setTooSmall(true); return; }
    handled.current = true;
    setTooSmall(false); setTarget(position); setChecking(true);
    try {
      const result = await platform.api.resolveQr(qr);
      const find = (from: Snapshot | null) => "vehicleId" in result ? from?.vehicles.find(v => v.id === result.vehicleId) : undefined;
      // 一覧を読んだあとに増えた車かもしれない
      const vehicle = find(data) ?? ("vehicleId" in result ? find(await reload()) : undefined);
      if (!open.current) return;
      if (vehicle) setFound(vehicle); else setProblem("error" in result ? qrProblems[result.error] : qrProblems.unknown);
    } catch (e) {
      if (open.current) setProblem(e instanceof BaseError && e.kind === "offline" ? "電波がありません" : "確認できませんでした");
    }
    if (open.current) setChecking(false);
  };
  useEffect(() => {
    if (!found) return;
    const timer = setTimeout(() => done.current(found.id), 1400);
    return () => clearTimeout(timer);
  }, [found]);
  return <Modal visible animationType="slide" onRequestClose={onClose} accessibilityLabel="車両のQR">
    <SafeAreaView className="flex-1" style={{ backgroundColor: "#0b0d10" }}>
      <View className="h-14 flex-row items-center px-1.5">
        <Pressable accessibilityRole="button" accessibilityLabel="やめる" onPress={onClose} className="h-11 w-11 items-center justify-center"><AppIcon name="xmark" size={20} color="#ffffff" /></Pressable>
        <Text accessibilityRole="header" className="flex-1 text-center text-[18px] font-bold text-white">車両のQR</Text><View className="w-11" />
      </View>
      <View className={`flex-1 ${beside ? "flex-row" : ""}`}>
      <View className="flex-1 items-center justify-center overflow-hidden" style={{ position: "relative" }} onLayout={e => { size.current = e.nativeEvent.layout; }}>
        <View style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}><QrScanner paused={!!found || checking || !!problem} onRead={(qr, corners) => void read(qr, corners)} /></View>
        <QrScanFrame state={found ? "verified" : problem ? "rejected" : checking ? "verifying" : "searching"} target={target} />
        {tooSmall && <Text className="px-3 py-2 text-[14px] text-white" style={{ position: "absolute", bottom: 20, backgroundColor: "#000c" }}>QRに近づける</Text>}
      </View>
      <View className="items-center justify-center gap-3 px-5" style={beside ? { width: 260 } : { height: 148 }}>
        {found ? <><VehiclePlate vehicle={found.plate} width={168} /><Text accessibilityLiveRegion="polite" className="text-[14px] text-white">{found.model}</Text></>
          : problem ? <View className="w-full gap-3" style={{ maxWidth: 480 }}><Text accessibilityRole="alert" className="text-center text-[15px] font-bold text-red-300">{problem}</Text><Button kind="primary" icon="qrcode" label="もう一度読む" onPress={() => { handled.current = false; setProblem(""); setTarget(null); }} /></View> : checking ? <Text accessibilityLiveRegion="polite" className="text-[14px] text-white">確認中</Text> : null}
      </View>
      </View>
    </SafeAreaView>
  </Modal>;
}
