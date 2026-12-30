import { Image, Pressable, Text, View } from "react-native";
import type { ReactNode } from "react";
import { AppIcon } from "./AppIcon";

export type CaptureStripItem = { key: string; label: string; uri?: string; guide: ReactNode };

// apps/mobile の CaptureStrip と同じ作り。
/** 撮る写真の並び。撮れた写真・いま撮る向き・残りを1か所で見せ、押した向きを撮る。 */
export function CaptureStrip({ items, current, onSelect, compact = false, action }: { items: CaptureStripItem[]; current?: string; onSelect?: (key: string) => void; compact?: boolean; /** 撮る以外に使うときの操作名。 */ action?: string }) {
  return <View style={{ flexDirection: "row", gap: compact ? 6 : 8, justifyContent: "center" }}>{items.map(item => {
    const active = item.key === current;
    return <Pressable key={item.key} testID={`strip-${item.key}`} accessibilityRole="button" accessibilityLabel={`${item.label}${action ?? (item.uri ? "を撮り直す" : "を撮る")}`} accessibilityState={{ selected: active, disabled: !onSelect }} disabled={!onSelect || active} onPress={() => onSelect?.(item.key)}
      style={{ ...(compact ? { width: 58 } : { flex: 1, maxWidth: 92 }), minHeight: 44, gap: 4, alignItems: "center" }}>
      <View style={{ width: "100%", height: compact ? 40 : 54, borderRadius: 10, overflow: "hidden", borderWidth: 2, borderColor: active ? "#FFFFFF" : "transparent", backgroundColor: "#2A3037" }}>
        {item.uri ? <Image source={{ uri: item.uri }} accessible={false} resizeMode="cover" style={{ width: "100%", height: "100%" }} /> : <View style={{ width: "100%", height: "100%", padding: 4, opacity: active ? 1 : .5 }}>{item.guide}</View>}
      </View>
      {!compact && <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>{!!item.uri && <AppIcon name="check" size={10} color="#51E8A7" />}<Text style={{ color: active ? "#FFFFFF" : "#B4BBC4", fontSize: 12, fontWeight: active ? "700" : "400" }}>{item.label}</Text></View>}
    </Pressable>;
  })}</View>;
}
