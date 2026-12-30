import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { AppIcon } from "../components/AppIcon";
import { Badge, Button, Empty, PersonChip, Section, type Tone } from "../components/ui";
import { HolderLabel, plateLabel, VehicleRow } from "../components/vehicle";
import { daysBetween, formatClock } from "../model/date";
import { todayLists, vehicleState, type Holder, type TodayRow } from "../model/handoff";
import type { Vehicle } from "../model/types";
import { useLoaded } from "../store";

type Props = { selectedId: string | null; onSelect: (id: string) => void };

function Rows({ title, rows, render, selectedId, onSelect }: Props & { title: string; rows: TodayRow[]; render: (row: TodayRow) => ReactNode }) {
  if (!rows.length) return null;
  return <Section title={title} count={rows.length}>{rows.map(r => <VehicleRow key={r.vehicle.id} vehicle={r.vehicle} selected={selectedId === r.vehicle.id} onPress={() => onSelect(r.vehicle.id)}>{render(r)}</VehicleRow>)}</Section>;
}
const Line = ({ children }: { children: ReactNode }) => <View className="max-w-full flex-row flex-wrap items-center gap-1.5">{children}</View>;
const Small = ({ children }: { children: ReactNode }) => <Text className="text-[12px] text-brand-600">{children}</Text>;

export function TodayList(props: Props) {
  const { data, today, person } = useLoaded();
  const lists = todayLists(data, today);
  const chip = (id: string) => <PersonChip key={id} name={person(id)?.name ?? "名簿にない人"} />;
  if (!Object.values(lists).some(l => l.length)) return <Empty icon="circle-check" title="今日の受渡しはありません" />;
  return <ScrollView testID="list" style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 22 }}>
    <Rows {...props} title="期限超過" rows={lists.overdue} render={r => <Line><HolderLabel holder={r.state.holder} /><Badge tone="red" label={`${daysBetween(r.state.dueBackOn!, today)}日超過`} /></Line>} />
    <Rows {...props} title="渡す" rows={lists.toGive} render={r => <>
      {r.assignments.map(a => <Line key={a.personId}><Text className="text-[13px] font-bold text-brand-800">{formatClock(a.startsAt)}</Text>{chip(a.personId)}</Line>)}
      {r.state.holder.kind === "person" && <Line><Small>いまは</Small><HolderLabel holder={r.state.holder} /></Line>}
    </>} />
    <Rows {...props} title="今日返却" rows={lists.dueToday} render={r => <HolderLabel holder={r.state.holder} />} />
    <Rows {...props} title="鍵がまだ返っていない" rows={lists.missingKeys} render={r => r.state.keys.filter(k => k.holder.kind === "person").map(k => <Line key={k.key.id}><Small>{k.key.label}</Small><HolderLabel holder={k.holder} /></Line>)} />
    <Rows {...props} title="記録と違う人が稼働中" rows={lists.mismatch} render={r => <><Line><Small>稼働中</Small>{chip(r.vehicle.workingPersonId!)}</Line><Line><Small>記録</Small><HolderLabel holder={r.state.holder} /></Line></>} />
  </ScrollView>;
}

const filters: { id: "all" | Holder["kind"]; label: string }[] = [{ id: "all", label: "すべて" }, { id: "company", label: "会社" }, { id: "person", label: "貸出中" }, { id: "unknown", label: "未確認" }];

export function VehicleList(props: Props) {
  const { data } = useLoaded();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<(typeof filters)[number]["id"]>("all");
  const match = (v: Vehicle) => plateLabel(v).replace(/ /g, "").includes(query.trim().replace(/[\s-]/g, ""));
  const all = data.vehicles.filter(match).map(vehicle => ({ vehicle, state: vehicleState(data, vehicle) }));
  const rows = all.filter(r => filter === "all" || r.state.holder.kind === filter);
  return <View className="flex-1">
    <View className="gap-3 px-4 pt-4">
      <View className="h-12 flex-row items-center gap-2.5 rounded-xl border border-brand-200 bg-white px-3.5">
        <AppIcon name="magnifying-glass" size={15} color="#7c848f" />
        <TextInput accessibilityLabel="ナンバーで検索" placeholder="ナンバー" placeholderTextColor="#7c848f" value={query} onChangeText={setQuery} className="h-11 flex-1 text-[16px] text-brand-900" />
        {!!query && <Pressable accessibilityRole="button" accessibilityLabel="検索を消す" onPress={() => setQuery("")} className="h-11 w-9 items-center justify-center"><AppIcon name="xmark" size={14} color="#7c848f" /></Pressable>}
      </View>
      <View className="flex-row gap-1.5">{filters.map(f => <Pressable key={f.id} accessibilityRole="radio" accessibilityLabel={f.label} accessibilityState={{ checked: filter === f.id }} onPress={() => setFilter(f.id)}
        className={`min-h-11 flex-1 items-center justify-center rounded-lg ${filter === f.id ? "bg-brand-800" : "bg-brand-100"}`}><Text className={`text-[13px] font-bold ${filter === f.id ? "text-white" : "text-brand-700"}`}>{f.label} {all.filter(r => f.id === "all" || r.state.holder.kind === f.id).length}</Text></Pressable>)}</View>
    </View>
    {rows.length ? <ScrollView testID="list" style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingTop: 12, gap: 8 }}>
      {rows.map(r => <VehicleRow key={r.vehicle.id} vehicle={r.vehicle} selected={props.selectedId === r.vehicle.id} onPress={() => props.onSelect(r.vehicle.id)}><HolderLabel holder={r.state.holder} /></VehicleRow>)}
    </ScrollView> : <Empty icon="car-side" title={query ? "見つかりません" : "車両がありません"} action={query ? <Button label="検索を消す" onPress={() => setQuery("")} /> : undefined} />}
  </View>;
}
