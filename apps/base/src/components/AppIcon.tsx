import { FontAwesome6 } from "@expo/vector-icons";
import type { ComponentProps } from "react";

export type IconName = ComponentProps<typeof FontAwesome6>["name"];
export function AppIcon({ name, size = 18, color = "#252a30" }: { name: IconName; size?: number; color?: string }) {
  return <FontAwesome6 name={name} size={size} color={color} solid />;
}
