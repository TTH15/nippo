import { HStack, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import { background, containerBackground, cornerRadius, font, foregroundStyle, frame, lineLimit, minimumScaleFactor, padding, widgetURL } from "@expo/ui/swift-ui/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";
import { orNull, withoutNull, type ShiftWidgetProps, type WidgetPlate, type WidgetShift } from "./shiftDays";

// "widget" の関数は文字列にしてウィジェット側で動かす。外の変数・関数は使えないので、部品も中に書く。
const widget = orNull(() => createWidget<ShiftWidgetProps>("TodayShift", (props: ShiftWidgetProps, env: WidgetEnvironment) => {
  "widget";
  const day = props.day, small = env.widgetFamily === "systemSmall";
  const ink = "#15181c", sub = "#5b636e";
  const base = [containerBackground("#ffffff", "widget"), widgetURL("hakotora://shifts"), frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" })];
  if (!props.shown || !day) return <VStack modifiers={base}><Text modifiers={[font({ size: 14, weight: "semibold" }), foregroundStyle(sub)]}>アプリを開くと予定が出ます</Text></VStack>;
  const plate = (p: WidgetPlate) => <VStack spacing={0} modifiers={[padding({ horizontal: 6, vertical: 2 }), background(p.bg), cornerRadius(4)]}>
    <Text modifiers={[font({ size: 8, weight: "semibold" }), foregroundStyle(p.fg), lineLimit(1)]}>{p.top || " "}</Text>
    <HStack spacing={3}><Text modifiers={[font({ size: 8 }), foregroundStyle(p.fg)]}>{p.kana || " "}</Text><Text modifiers={[font({ size: 15, weight: "bold" }), foregroundStyle(p.fg), lineLimit(1)]}>{p.serial}</Text></HStack>
  </VStack>;
  const chip = (s: WidgetShift) => <Text modifiers={[font({ size: 13, weight: "semibold" }), foregroundStyle(s.courseFg), lineLimit(1), padding({ horizontal: 7, vertical: 3 }), background(s.courseBg), cornerRadius(6)]}>{s.course}</Text>;
  const time = (s: WidgetShift, size: number) => <HStack spacing={4} alignment="lastTextBaseline">
    <Text modifiers={[font({ size, weight: "bold" }), foregroundStyle(ink), lineLimit(1)]}>{s.time || "—"}</Text><Text modifiers={[font({ size: 11 }), foregroundStyle(sub)]}>集合</Text>
  </HStack>;
  const first = day.shifts[0], shown = small ? day.shifts.slice(0, 1) : day.shifts;
  const more = day.more + day.shifts.length - shown.length;
  return <VStack alignment="leading" spacing={small ? 5 : 8} modifiers={base}>
    <HStack><Text modifiers={[font({ size: 13, weight: "semibold" }), foregroundStyle(sub), lineLimit(1)]}>{day.label}</Text><Spacer />{more > 0 && !small ? <Text modifiers={[font({ size: 11 }), foregroundStyle(sub)]}>{`ほか${more}件`}</Text> : null}</HStack>
    {!first ? <Text modifiers={[font({ size: 15, weight: "semibold" }), foregroundStyle(ink)]}>シフトはありません</Text>
      : small ? <VStack alignment="leading" spacing={5}>{time(first, 26)}{chip(first)}{first.plate ? plate(first.plate) : null}</VStack>
      : shown.map((s, i) => <HStack key={String(i)} spacing={10}>
        {shown.length > 1 ? <HStack modifiers={[frame({ width: 80, alignment: "leading" })]}>{time(s, 20)}</HStack> : time(s, 30)}
        <VStack alignment="leading" spacing={3}>{chip(s)}{s.place ? <Text modifiers={[font({ size: 11 }), foregroundStyle(sub), lineLimit(1), minimumScaleFactor(0.8)]}>{s.place}</Text> : null}</VStack>
        <Spacer />{s.plate ? plate(s.plate) : null}
      </HStack>)}
    <Spacer />
    {small ? (more > 0 ? <Text modifiers={[font({ size: 11 }), foregroundStyle(sub)]}>{`ほか${more}件`}</Text> : null) : <Text modifiers={[font({ size: 10 }), foregroundStyle(sub)]}>{`${day.asOf} 時点`}</Text>}
  </VStack>;
}, { shown: false })); // null は渡せない（withoutNull）

export const setShiftWidget = (entries: { date: Date; props: ShiftWidgetProps }[]) => widget?.updateTimeline(entries.map(({ date, props }) => ({ date, props: withoutNull(props) })));
