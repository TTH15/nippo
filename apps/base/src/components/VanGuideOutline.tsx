import { Image, View } from "react-native";
import type { Angle } from "../model/types";
import front from "../capture/assets/van-front.png";
import rear from "../capture/assets/van-rear.png";
import side from "../capture/assets/van-side.png";

// apps/mobile の撮影ガイドと同じ線画。右側面は左の鏡像。
export function VanGuideOutline({ angle }: { angle: Angle }) {
  return <View style={{ width: "100%", height: "100%", alignItems: "center", justifyContent: "center" }}>
    <Image source={angle === "front" ? front : angle === "rear" ? rear : side} resizeMode="contain" accessible={false} style={{ width: "90%", height: "88%", transform: [{ scaleX: angle === "right" ? -1 : 1 }] }} />
  </View>;
}
