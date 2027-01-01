import { Box, Column, Row, Spacer, Text } from "@expo/ui/jetpack-compose";
import { background, cornerRadius, fillMaxSize, fillMaxWidth, height, padding, paddingAll, width } from "@expo/ui/jetpack-compose/modifiers";
import { createWidget } from "expo-widgets";
import { orNull, type ShiftDay, type ShiftWidgetProps } from "./shiftDays";

// Androidは予約した切り替えがないので、全日分を渡し、描くときの日付で選ぶ（30分ごとの再描画は plugins/withShiftWidgetRefresh.js）。
type AndroidProps = { days: { from: number; day: ShiftDay | null }[] };
const widget = orNull(() => createWidget<AndroidProps>("TodayShift", (props: AndroidProps) => {
  "widget";
  const now = Date.now(), ink = "#15181c", sub = "#5b636e";
  const day = (props.days ?? []).filter(d => d.from <= now).slice(-1)[0]?.day;
  return <Column modifiers={[fillMaxSize(), background("#ffffff"), cornerRadius(20), paddingAll(14)]}>
    {!day ? <Text color={ink} style={{ fontSize: 14 }}>アプリを開くと予定が出ます</Text> : <>
      <Text color={sub} style={{ fontSize: 13, fontWeight: "600" }}>{day.more > 0 ? `${day.label}　ほか${day.more}件` : day.label}</Text>
      <Spacer modifiers={[height(6)]} />
      {day.shifts.length === 0 ? <Text color={ink} style={{ fontSize: 15, fontWeight: "600" }}>シフトはありません</Text> : day.shifts.map((s, i) => <Row key={String(i)} verticalAlignment="center" modifiers={[fillMaxWidth(), padding(0, 0, 0, 6)]}>
        <Text color={ink} style={{ fontSize: 22, fontWeight: "700" }}>{s.time || "—"}</Text>
        <Spacer modifiers={[width(8)]} />
        <Box modifiers={[background(s.courseBg), cornerRadius(6), padding(7, 3, 7, 3)]}><Text color={s.courseFg} maxLines={1} style={{ fontSize: 13, fontWeight: "600" }}>{s.course}</Text></Box>
        <Spacer modifiers={[width(8)]} />
        {s.plate ? <Column horizontalAlignment="center" modifiers={[background(s.plate.bg), cornerRadius(4), padding(6, 2, 6, 2)]}>
          <Text color={s.plate.fg} style={{ fontSize: 8 }}>{s.plate.top}</Text>
          <Text color={s.plate.fg} style={{ fontSize: 13, fontWeight: "700" }}>{`${s.plate.kana} ${s.plate.serial}`}</Text>
        </Column> : null}
      </Row>)}
      <Text color={sub} style={{ fontSize: 10 }}>{`${day.asOf} 時点`}</Text>
    </>}
  </Column>;
}, { days: [] }));

export const setShiftWidget = (entries: { date: Date; props: ShiftWidgetProps }[]) => widget?.updateSnapshot({ days: entries.map(e => ({ from: e.date.getTime(), day: e.props.day ?? null })) });
