import { useState } from "react";
import { Image, Modal, Pressable, StatusBar, Text, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppIcon } from "../components/AppIcon";
import { CaptureStrip } from "../components/CaptureStrip";
import { Button, WIDE } from "../components/ui";
import { VanGuideOutline } from "../components/VanGuideOutline";
import { angleLabels, angles } from "../model/handoff";
import type { Angle, Photo } from "../model/types";
import { useBase } from "../store";

/**
 * 車体の写真を撮る。1枚ごとに受渡しの入力へ渡すので、途中でやめても撮った分は残る。
 * continuous は残りの向きを続けて撮る。横長の側面は、縦に持ったスマホだけ横向きを促す。
 */
export function CaptureModal({ start, continuous, photos, name, onPhoto, onClose }: { name?: string; start: Photo["angle"]; continuous: boolean; photos: Photo[]; onPhoto: (photo: Photo) => void; onClose: () => void }) {
  const { platform, touch } = useBase();
  const { width, height } = useWindowDimensions();
  const [angle, setAngle] = useState(start);
  const [shot, setShot] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [upright, setUpright] = useState(false);
  const landscape = width > height, side = angle === "left" || angle === "right";
  const turn = side && !landscape && width < WIDE && !upright && !shot;
  const title = name ? name : angle === "extra" ? "追加の写真" : `車体の${angleLabels[angle]}`;
  const { Viewfinder } = platform;
  // 1枚だけの撮り直しでは「前」の基準が無いので、傾きだけ見る
  const sideShot = platform.useSideShot(angle !== "extra", side && !shot && !turn ? angle as "left" | "right" : null, !continuous || photos.some(p => p.angle === "front"));
  const shoot = async () => {
    if (sideShot.message) return;
    if (angle === "front") sideShot.markFront();
    setBusy(true); setFailed(false); touch();
    try { setShot(await platform.takePhoto(angle)); } catch { setFailed(true); }
    setBusy(false);
  };
  const use = () => {
    onPhoto({ angle, uri: shot! });
    const next = continuous && angles.find(a => a !== angle && !photos.some(p => p.angle === a));
    if (!next) return onClose();
    setShot(null); setAngle(next);
  };
  const strip = (compact: boolean) => angle !== "extra" && continuous && <CaptureStrip compact={compact} current={angle} items={angles.map(a => ({ key: a, label: angleLabels[a], uri: photos.find(p => p.angle === a)?.uri ?? undefined, guide: <VanGuideOutline angle={a} /> }))}
    onSelect={shot || busy ? undefined : key => { setFailed(false); setAngle(key as Angle); }} />;
  const close = <Pressable accessibilityRole="button" accessibilityLabel="やめる" onPress={onClose} className="h-11 w-11 items-center justify-center"><AppIcon name="xmark" size={20} color="#ffffff" /></Pressable>;
  const heading = <Text accessibilityRole="header" className="text-[18px] font-bold text-white">{title}</Text>;
  const shutter = <Pressable testID="shutter" accessibilityRole="button" accessibilityLabel="撮影" disabled={busy || !!sideShot.message} onPress={() => void shoot()} style={{ width: 76, height: 76, borderRadius: 38, borderWidth: 3, borderColor: "#ffffff", padding: 4, opacity: busy || sideShot.message ? 0.4 : 1 }}><View style={{ flex: 1, borderRadius: 34, backgroundColor: "#ffffff" }} /></Pressable>;
  const review = <View className="w-full flex-row gap-3" style={{ maxWidth: 480 }}><Button grow label="撮り直す" onPress={() => setShot(null)} /><Button grow kind="primary" label="この写真を使う" onPress={use} /></View>;
  const error = failed && <Text accessibilityRole="alert" className="text-center text-[14px] text-red-300">撮影できませんでした</Text>;
  const picture = <View className="flex-1 overflow-hidden" style={{ position: "relative" }}>
    {shot ? <Image source={{ uri: shot }} accessibilityLabel={title} resizeMode="contain" style={{ width: "100%", height: "100%" }} /> : <>
      <Viewfinder angle={angle} />
      {angle !== "extra" && <View pointerEvents="none" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, padding: 16 }}><VanGuideOutline angle={angle} /></View>}
      {!!sideShot.message && <View className="items-center gap-2" style={{ position: "absolute", left: 0, right: 0, bottom: 12 }}>
        {sideShot.allow && <Pressable accessibilityRole="button" onPress={sideShot.allow} className="min-h-11 justify-center rounded-xl px-4" style={{ backgroundColor: "#0b0d10d9" }}><Text className="text-[14px] text-white underline">このまま撮る</Text></Pressable>}
        <Text testID="side-blocked" accessibilityRole="alert" className="overflow-hidden rounded-xl px-4 py-2 text-[16px] font-bold" style={{ backgroundColor: "#ffd45c", color: "#192333" }}>{sideShot.message}</Text>
      </View>}
    </>}
  </View>;
  return <Modal visible animationType="slide" onRequestClose={onClose} accessibilityLabel={title}>
    <StatusBar barStyle="light-content" />
    <SafeAreaView className="flex-1" style={{ backgroundColor: "#0b0d10" }}>
      {turn ? <>
        <View className="h-14 flex-row items-center px-1.5">{close}<View className="flex-1 items-center">{heading}</View><View className="w-11" /></View>
        <View className="flex-1 items-center justify-center gap-7">
          <View style={{ transform: [{ rotate: "90deg" }] }}><AppIcon name="mobile-screen-button" size={92} color="#ffd45c" /></View>
          <Text accessibilityRole="alert" className="text-[22px] font-bold text-white">スマホを横向きに</Text>
          <View style={{ width: 220, height: 110 }}><VanGuideOutline angle={angle as Angle} /></View>
        </View>
        <View className="gap-3 px-4 pb-4">{strip(false)}<Pressable accessibilityRole="button" onPress={() => setUpright(true)} className="min-h-12 items-center justify-center"><Text className="text-[15px] text-white">縦のまま撮る</Text></Pressable></View>
      </> : landscape ? <View className="flex-1 flex-row">
        <View className="flex-1"><View className="h-14 flex-row items-center gap-2 px-1.5">{close}{heading}<View className="flex-1" />{strip(true)}</View>{picture}{shot && <View className="items-center px-5 py-3">{review}</View>}</View>
        <View className="items-center justify-center gap-3" style={{ width: 116 }}>{!shot && shutter}{error}</View>
      </View> : <>
        <View className="h-14 flex-row items-center px-1.5">{close}<View className="flex-1 items-center">{heading}</View><View className="w-11" /></View>
        {picture}
        <View className="items-center gap-3 px-4 pb-4 pt-3">{error}<View className="w-full" style={{ maxWidth: 480 }}>{strip(false)}</View><View className="w-full items-center justify-center" style={{ height: 80 }}>{shot ? review : shutter}</View></View>
      </>}
    </SafeAreaView>
  </Modal>;
}
