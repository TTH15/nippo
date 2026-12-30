import type { ReactNode } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { formatDay } from "../model/date";
import { angleLabels, type Holder } from "../model/handoff";
import type { Photo, Vehicle } from "../model/types";
import { useLoaded } from "../store";
import { AppIcon } from "./AppIcon";
import { Badge, PersonChip } from "./ui";
import { VehiclePlate } from "./VehiclePlate";

export const plateLabel = (v: Vehicle) => [v.plate.number_prefix, v.plate.number_class, v.plate.number_hiragana, v.plate.number_numeric].filter(Boolean).join(" ");

export function HolderLabel({ holder }: { holder: Holder }) {
  const { person, data } = useLoaded();
  if (holder.kind === "unknown") return <Text className="text-[13px] font-bold text-brand-500">未確認</Text>;
  if (holder.kind === "person") return <PersonChip name={person(holder.personId)?.name ?? "名簿にない人"} />;
  const place = data.places.find(p => p.id === holder.placeId);
  const slot = place?.slots.find(s => s.id === holder.slotId);
  return <View className="shrink flex-row items-center gap-1.5">
    <AppIcon name="square-parking" size={14} color="#5b636e" />
    <Text numberOfLines={1} className="shrink text-[13px] font-bold text-brand-700">{place ? [place.name, slot?.label].filter(Boolean).join(" ") : "会社"}</Text>
  </View>;
}

export function ConditionBadges({ vehicle }: { vehicle: Vehicle }) {
  return <>
    {vehicle.condition === "broken" && <Badge tone="red" label="故障中" />}
    {vehicle.condition === "maintenance" && <Badge tone="amber" label="整備中" />}
    {vehicle.borrowed && <Badge label={`借用 ${formatDay(vehicle.borrowed.until)}まで`} />}
    {vehicle.monthly && <Badge label="月額" />}
  </>;
}

export function VehicleRow({ vehicle, selected, onPress, children }: { vehicle: Vehicle; selected: boolean; onPress: () => void; children: ReactNode }) {
  const { drafts, outbox } = useLoaded();
  const unsent = outbox.some(i => i.input.vehicleId === vehicle.id);
  return <Pressable testID={`row-${vehicle.id}`} accessibilityRole="button" accessibilityLabel={plateLabel(vehicle)} accessibilityState={{ selected }} onPress={onPress}
    className={`min-h-[68px] flex-row items-center gap-3 rounded-2xl border px-3 py-2.5 active:opacity-70 ${selected ? "border-brand-800 bg-accent-50" : "border-brand-100 bg-white"}`}>
    <VehiclePlate vehicle={vehicle.plate} width={84} />
    <View className="flex-1 items-start gap-1.5">
      {children}
      {(unsent || drafts[vehicle.id] || vehicle.condition !== "ok") && <View className="flex-row flex-wrap gap-1.5">
        {unsent && <Badge tone="dark" label="未送信" />}
        {drafts[vehicle.id] && <Badge tone="amber" label="入力中" />}
        {vehicle.condition !== "ok" && <ConditionBadges vehicle={{ ...vehicle, borrowed: null, monthly: false }} />}
      </View>}
    </View>
    <AppIcon name="chevron-right" size={13} color="#a9b0b8" />
  </Pressable>;
}

/** 閲覧URLをまだ受け取っていない写真は、同じ大きさの枠だけを出す。 */
export function PhotoImage({ uri, label, style }: { uri: string | null; label: string; style: { width: number | `${number}%`; height: number | `${number}%`; borderRadius?: number } }) {
  const box = { ...style, backgroundColor: "#252a30" };
  return uri ? <Image source={{ uri }} accessible accessibilityLabel={label} resizeMode="cover" style={box} /> : <View accessibilityLabel={label} className="items-center justify-center" style={box}><AppIcon name="image" size={16} color="#7c848f" /></View>;
}

export function PhotoStrip({ photos }: { photos: Photo[] }) {
  return <View className="flex-row flex-wrap gap-2">{photos.map((p, i) => <View key={i} className="gap-1" style={{ width: 79 }}>
    <PhotoImage uri={p.uri} label={p.angle === "extra" ? "追加の写真" : `車体の${angleLabels[p.angle]}`} style={{ width: 79, height: 54, borderRadius: 8 }} />
    <Text className="text-center text-[12px] text-brand-600">{p.angle === "extra" ? "追加" : angleLabels[p.angle]}</Text>
  </View>)}</View>;
}
