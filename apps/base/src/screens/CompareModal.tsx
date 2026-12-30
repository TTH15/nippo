import { useState } from "react";
import { ActivityIndicator, Image, KeyboardAvoidingView, Modal, Platform, Pressable, Text, TextInput, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppIcon } from "../components/AppIcon";
import { CaptureStrip } from "../components/CaptureStrip";
import { Button } from "../components/ui";
import { VanGuideOutline } from "../components/VanGuideOutline";
import { PhotoImage } from "../components/vehicle";
import { formatStamp } from "../model/date";
import { angleLabels, angles, MAX_PHOTOS, previousPhoto, type Draft } from "../model/handoff";
import type { Angle, DamageMark, Photo } from "../model/types";
import { useLoaded, useRecords } from "../store";
import { CaptureModal } from "./CaptureModal";

type Point = { x: number; y: number };
type Dot = Point & { tone: "red" | "amber" | "white" };
const dotColors = { red: "#f87171", amber: "#ffd45c", white: "#ffffff" };
const DOT = 34;

/** 写真全体を枠に収め、写真の中の位置（0〜1）で印を置く。 */
export function MarkedPhoto({ uri, label, dots, onMark, onRatio }: { onRatio?: (ratio: number) => void; uri: string; label: string; dots: Dot[]; onMark?: (point: Point) => void }) {
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [ratio, setRatio] = useState(0);
  const width = ratio ? Math.min(box.width, box.height * ratio) : box.width, height = ratio ? width / ratio : box.height;
  const limit = (n: number) => Math.min(1, Math.max(0, n));
  return <View className="flex-1 items-center justify-center overflow-hidden" onLayout={e => { const { width: w, height: h } = e.nativeEvent.layout; setBox({ width: w, height: h }); }}>
    {box.width > 0 && <Pressable testID={onMark ? "mark-photo" : undefined} accessibilityRole={onMark ? "button" : "image"} accessibilityLabel={label} disabled={!onMark || !ratio}
      onPress={e => onMark?.({ x: limit(e.nativeEvent.locationX / width), y: limit(e.nativeEvent.locationY / height) })} style={{ width, height }}>
      <Image source={{ uri }} accessible={false} resizeMode="contain" onLoad={e => { const s = e.nativeEvent.source; if (s.width && s.height) { setRatio(s.width / s.height); onRatio?.(s.width / s.height); } }} style={{ width: "100%", height: "100%" }} />
      {!!ratio && dots.map((d, i) => <View key={i} pointerEvents="none" style={{ position: "absolute", left: d.x * width - DOT / 2, top: d.y * height - DOT / 2, width: DOT, height: DOT, borderRadius: DOT / 2, borderWidth: 2, borderColor: "#0b0d10" }}><View style={{ flex: 1, borderRadius: DOT / 2, borderWidth: 3, borderColor: dotColors[d.tone] }} /></View>)}
    </Pressable>}
  </View>;
}

/** 同じ向きの前回と今回を並べ、今回の写真の上で傷の位置を押して接写する。 */
export function CompareModal({ start, draft, onPhoto, onClose }: { start: Angle; draft: Draft; onPhoto: (photo: Photo) => void; onClose: () => void }) {
  const { today, loadRecords } = useLoaded();
  const records = useRecords(draft.vehicleId);
  const { width, height } = useWindowDimensions();
  const [angle, setAngle] = useState(start);
  const [point, setPoint] = useState<Point | null>(null);
  const [isNew, setNew] = useState<boolean | null>(null);
  const [note, setNote] = useState("");
  const [capture, setCapture] = useState<"angle" | "mark" | null>(null);
  // 縦の写真は左右、横の写真は上下など、写真が大きく見えるほうに並べる
  const [ratio, setRatio] = useState(0);
  const room = Math.max(160, height - 300), beside = ratio ? Math.min(width / 2, room * ratio) > Math.min(width, room / 2 * ratio) : width > height;
  const current = draft.photos.find(p => p.angle === angle)?.uri;
  const previous = records ? previousPhoto(records.handoffs, angle, draft.corrects?.id) : null;
  const known = (records?.damages ?? []).filter(d => d.angle === angle);
  const full = draft.photos.length >= MAX_PHOTOS;
  const marks = draft.photos.flatMap(p => p.mark?.angle === angle ? [p.mark] : []);
  const cancel = () => { setPoint(null); setNote(""); };
  // 前回の写真がなければ、いま付いた傷とは言えない
  const mark = (p: Point) => { if (!point) setNew(previous ? null : false); setPoint(p); };
  const dots: Dot[] = [...marks.map(m => ({ x: m.x, y: m.y, tone: m.isNew ? "red" as const : "amber" as const })), ...(point ? [{ ...point, tone: "white" as const }] : [])];
  const caption = (title: string, detail?: string) => <View className="min-h-7 flex-row items-center gap-2 px-3"><Text className="shrink-0 text-[13px] font-bold text-white">{title}</Text>{!!detail && <Text numberOfLines={1} className="min-w-0 flex-1 text-[12px] text-brand-300">{detail}</Text>}</View>;
  const empty = (text: string) => <View className="flex-1 items-center justify-center"><Text className="text-[14px] text-brand-300">{text}</Text></View>;

  return <Modal visible animationType="slide" onRequestClose={onClose} accessibilityLabel="前回と見比べる">
    <SafeAreaView className="flex-1" style={{ backgroundColor: "#0b0d10" }}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <View className="h-14 flex-row items-center px-1.5">
          <Pressable accessibilityRole="button" accessibilityLabel="閉じる" onPress={onClose} className="h-11 w-11 items-center justify-center"><AppIcon name="xmark" size={20} color="#ffffff" /></Pressable>
          <Text accessibilityRole="header" className="flex-1 text-center text-[18px] font-bold text-white">{`車体の${angleLabels[angle]}`}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={current ? "撮り直す" : "撮る"} onPress={() => { cancel(); setCapture("angle"); }} className="h-11 w-11 items-center justify-center"><AppIcon name="camera" size={18} color="#ffffff" /></Pressable>
        </View>
        <View className={`flex-1 gap-2 ${beside ? "flex-row" : ""}`}>
          <View className="flex-1">
            {caption("前回", previous ? formatStamp(previous.handoff.handedAt, today) : undefined)}
            {previous?.photo.uri ? <MarkedPhoto key={previous.photo.uri} uri={previous.photo.uri} label="前回の写真" dots={known.filter(d => d.viewPath === previous.photo.path).map(d => ({ x: d.x, y: d.y, tone: "white" }))} />
              : !records || (records.status === "loading" && !records.handoffs.length) ? <View className="flex-1 items-center justify-center"><ActivityIndicator color="#ffffff" /></View>
              : records.status === "error" ? <View className="flex-1 items-center justify-center gap-3"><Text accessibilityRole="alert" className="text-[14px] text-brand-300">前回の写真を読み込めません</Text><Button icon="rotate-right" label="再読み込み" onPress={() => void loadRecords(draft.vehicleId)} /></View>
              : empty("前回の写真なし")}
          </View>
          <View className="flex-1">
            {caption("今回", current && !draft.corrects && !full ? "傷の位置を押す" : undefined)}
            {current ? <MarkedPhoto key={current} uri={current} label="今回の写真" onRatio={setRatio} dots={dots} onMark={draft.corrects || full ? undefined : mark} /> : empty("未撮影")}
          </View>
        </View>
        {point ? <View testID="mark-panel" className="w-full gap-3 self-center px-4 pb-4 pt-3" style={{ maxWidth: 560 }}>
          <View accessibilityRole="radiogroup" className="flex-row gap-2">{([[true, "新しい傷"], [false, "前からある傷"]] as const).map(([value, label]) => <Pressable key={label} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: isNew === value }} onPress={() => setNew(value)} className={`min-h-12 flex-1 items-center justify-center rounded-xl border ${isNew === value ? "border-white bg-white" : "border-brand-500"}`}><Text className={`text-[15px] font-bold ${isNew === value ? "text-brand-900" : "text-white"}`}>{label}</Text></Pressable>)}</View>
          <TextInput accessibilityLabel="傷のメモ" placeholder="メモ・本人の説明" placeholderTextColor="#a9b0b8" value={note} onChangeText={setNote} maxLength={200} className="h-12 rounded-xl border border-brand-500 bg-brand-800 px-3.5 text-[16px] text-white" />
          <View className="flex-row gap-3"><Button label="やめる" onPress={cancel} /><Button grow kind="primary" icon="camera" label="傷を接写する" disabled={isNew === null} onPress={() => setCapture("mark")} /></View>
        </View> : <View className="gap-3 px-4 pb-4 pt-3">
          {known.length > 0 && <View className="flex-row items-center gap-2"><Text className="text-[13px] text-brand-300">登録済み</Text>{known.slice(0, 5).map(d => <PhotoImage key={d.id} uri={d.uri} label="登録済みの傷" style={{ width: 48, height: 40, borderRadius: 8 }} />)}{known.length > 5 && <Text className="text-[13px] text-brand-300">ほか{known.length - 5}</Text>}</View>}
          <View className="w-full self-center" style={{ maxWidth: 480 }}><CaptureStrip compact={height < 600} action="を見比べる" current={angle} items={angles.map(a => ({ key: a, label: angleLabels[a], uri: draft.photos.find(p => p.angle === a)?.uri ?? undefined, guide: <VanGuideOutline angle={a} /> }))} onSelect={key => setAngle(key as Angle)} /></View>
        </View>}
      </KeyboardAvoidingView>
      {capture && <CaptureModal start={capture === "mark" ? "extra" : angle} name={capture === "mark" ? "傷の接写" : undefined} continuous={false} photos={draft.photos} onClose={() => setCapture(null)}
        onPhoto={photo => {
          if (capture === "angle") return onPhoto(photo);
          const value: DamageMark = { angle, ...point!, isNew: isNew!, note: note.trim() };
          onPhoto({ ...photo, mark: value }); cancel();
        }} />}
    </SafeAreaView>
  </Modal>;
}
