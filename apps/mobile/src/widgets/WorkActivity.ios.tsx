import { HStack, Image, Link, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import { activityBackgroundTint, background, cornerRadius, font, foregroundStyle, frame, lineLimit, monospacedDigit, multilineTextAlignment, padding } from "@expo/ui/swift-ui/modifiers";
import { createLiveActivity } from "expo-widgets";
import { orNull } from "./shiftDays";
import type { WorkActivity, WorkActivityProps } from "./WorkActivity";

// 経過時間はOSが進めるので、アプリからの更新はいらない。売上・氏名・場所は出さない。
const factory = orNull(() => createLiveActivity<WorkActivityProps>("WorkSession", (props: WorkActivityProps) => {
  "widget";
  const amber = "#fbbf24", ink = "#15181c", muted = "#cfd3d8", started = new Date(props.startedAt);
  const timer = (size: number, align: "leading" | "trailing") => <Text date={started} dateStyle="timer" modifiers={[font({ size, weight: "bold" }), monospacedDigit(), foregroundStyle("#ffffff"), lineLimit(1), multilineTextAlignment(align)]} />;
  const finish = <Link destination={props.finishUrl}><HStack modifiers={[frame({ maxWidth: Infinity, minHeight: 44 }), background(amber), cornerRadius(12)]}><Text modifiers={[font({ size: 16, weight: "bold" }), foregroundStyle(ink)]}>駐車を記録して業務終了</Text></HStack></Link>;
  const state = <Text modifiers={[font({ size: 13, weight: "semibold" }), foregroundStyle(amber)]}>業務中</Text>;
  const from = <Text modifiers={[font({ size: 13 }), foregroundStyle(muted)]}>{`${props.startLabel} 開始`}</Text>;
  return {
    banner: <VStack spacing={10} modifiers={[padding({ all: 16 }), activityBackgroundTint(ink)]}>
      <HStack><VStack alignment="leading" spacing={2}>{state}{from}</VStack><Spacer />{timer(34, "trailing")}</HStack>
      {finish}
    </VStack>,
    bannerSmall: <VStack alignment="leading" spacing={2} modifiers={[padding({ all: 10 }), activityBackgroundTint(ink)]}>{state}{timer(22, "leading")}</VStack>,
    compactLeading: <Image systemName="box.truck.fill" color={amber} size={14} />,
    compactTrailing: <HStack modifiers={[frame({ width: 58, alignment: "trailing" })]}>{timer(13, "trailing")}</HStack>,
    minimal: <Image systemName="box.truck.fill" color={amber} size={13} />,
    expandedLeading: <VStack alignment="leading" spacing={2} modifiers={[padding({ leading: 6 })]}>{state}{from}</VStack>,
    expandedTrailing: timer(26, "trailing"),
    expandedBottom: finish,
  };
}));

export const workActivity: WorkActivity | null = factory && {
  list: () => factory.getInstances().map(activity => ({ end: () => activity.end("immediate") })),
  start: props => { factory.start(props, "hakotora://home"); },
};
