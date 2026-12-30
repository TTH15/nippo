import { Pressable, Text, View } from "react-native";
import type { ParkingCandidate } from "../parkingCandidate";
import { formatTime } from "../format";
import { AppIcon } from "./AppIcon";

export type ParkingSpotValue = "stop" | "here" | `place:${string}`;
export type ParkingSpotPlace = { id: string; name: string };
/** 記録する位置。業務中に登録車庫で止まった位置と、いまいる場所から選ぶ。現在地を取れないときだけ登録車庫も並べる。 */
export function ParkingSpot({ candidate, places, value, onChange }: { candidate: ParkingCandidate | null; places: ParkingSpotPlace[]; value: ParkingSpotValue | null; onChange: (value: ParkingSpotValue) => void }) {
  const items: { id: ParkingSpotValue; label: string; detail: string | null; icon: "square-parking" | "location-dot" }[] = [
    ...(candidate ? [{ id: "stop" as const, label: candidate.placeName, detail: `${formatTime(candidate.arrivedAt)}に到着`, icon: "square-parking" as const }] : []),
    { id: "here", label: "いまいる場所", detail: null, icon: "location-dot" },
    ...places.filter(place => place.id !== candidate?.placeId).map(place => ({ id: `place:${place.id}` as const, label: place.name, detail: null, icon: "square-parking" as const })),
  ];
  return <View className="gap-2">
    <Text className="text-[13px] font-medium text-brand-700">車を停めた場所</Text>
    <View accessibilityRole="radiogroup" className="gap-2">{items.map(item => {
      const selected = value === item.id;
      return <Pressable key={item.id} accessibilityRole="radio" accessibilityState={{ checked: selected }} accessibilityLabel={[item.label, item.detail].filter(Boolean).join(" ")} onPress={() => onChange(item.id)}
        className={`min-h-14 flex-row items-center gap-3 rounded-xl border px-4 py-2 ${selected ? "border-brand-900 bg-brand-900" : "border-brand-200 bg-white"}`}>
        <AppIcon name={item.icon} size={16} color={selected ? "#ffffff" : "#454c56"} iconStyle="solid" />
        <Text className={`flex-1 text-[15px] font-semibold ${selected ? "text-white" : "text-brand-900"}`}>{item.label}</Text>
        {item.detail && <Text className={`text-[13px] ${selected ? "text-white" : "text-brand-600"}`}>{item.detail}</Text>}
      </Pressable>;
    })}</View>
  </View>;
}
