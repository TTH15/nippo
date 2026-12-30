import { useEffect, useRef, useState } from "react";
import { Linking, Text, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Button } from "../components/ui";
import type { BasePlatform } from "../platform";
import { keepPhoto } from "./storage";

/** 送る写真の長い辺。傷を見比べられる細かさを残しつつ、現場の電波で送れる大きさにする。 */
const LONG_SIDE = 2000;
let current: { view: CameraView; ready: boolean } | null = null;

function Permission({ children }: { children: React.ReactNode }) {
  const [permission, request] = useCameraPermissions();
  const asked = useRef(false);
  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain && !asked.current) { asked.current = true; void request(); }
  }, [permission, request]);
  if (permission?.granted) return <>{children}</>;
  return <View className="flex-1 items-center justify-center gap-4 p-6">{permission && !permission.canAskAgain && <>
    <Text accessibilityRole="alert" className="text-center text-[15px] text-white">カメラの使用が許可されていません</Text>
    <Button label="設定を開く" onPress={() => void Linking.openSettings()} />
  </>}{permission?.canAskAgain && asked.current && <Button label="カメラを許可" onPress={() => void request()} />}</View>;
}
const Failed = () => <View className="items-center justify-center" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}><Text accessibilityRole="alert" className="text-[15px] text-white">カメラを開けませんでした</Text></View>;

export const Viewfinder: BasePlatform["Viewfinder"] = () => {
  const ref = useRef<CameraView>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => { current = null; }, []);
  return <Permission>
    <CameraView ref={ref} style={{ flex: 1 }} facing="back" flash="auto" responsiveOrientationWhenOrientationLocked
      onCameraReady={() => { if (ref.current) current = { view: ref.current, ready: true }; }} onMountError={() => { current = null; setFailed(true); }} />
    {failed && <Failed />}
  </Permission>;
};

export const takePhoto: BasePlatform["takePhoto"] = async () => {
  if (!current?.ready) throw new Error("camera not ready");
  const shot = await current.view.takePictureAsync({ quality: 0.9, exif: false });
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  const context = ImageManipulator.manipulate(shot.uri);
  if (Math.max(shot.width, shot.height) > LONG_SIDE) context.resize(shot.width >= shot.height ? { width: LONG_SIDE } : { height: LONG_SIDE });
  const saved = await (await context.renderAsync()).saveAsync({ compress: 0.75, format: SaveFormat.JPEG });
  return keepPhoto(saved.uri);
};

export const QrScanner: BasePlatform["QrScanner"] = ({ paused, onRead }) => {
  const [failed, setFailed] = useState(false);
  return <Permission>
    <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onMountError={() => setFailed(true)}
      onBarcodeScanned={paused ? undefined : ({ data, cornerPoints }) => onRead(data, cornerPoints)} />
    {failed && <Failed />}
  </Permission>;
};
