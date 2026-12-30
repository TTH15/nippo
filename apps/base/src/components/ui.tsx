import type { ReactNode } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppIcon, type IconName } from "./AppIcon";

export const WIDE = 768;
export const useWide = () => useWindowDimensions().width >= WIDE;

const buttonStyles = {
  primary: ["bg-accent-400", "text-brand-900", "#15181c"],
  secondary: ["bg-white border border-brand-200", "text-brand-800", "#252a30"],
  dark: ["bg-brand-800", "text-white", "#ffffff"],
  danger: ["bg-white border border-red-300", "text-red-700", "#b91c1c"],
} as const;

export function Button({ label, onPress, icon, kind = "secondary", disabled = false, busy = false, grow = false }: {
  label: string; onPress: () => void; icon?: IconName; kind?: keyof typeof buttonStyles; disabled?: boolean; busy?: boolean; grow?: boolean;
}) {
  const [box, text, color] = buttonStyles[kind];
  const off = disabled || busy;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: off, busy }} disabled={off} onPress={onPress}
    className={`min-h-12 flex-row items-center justify-center gap-2 rounded-xl px-4 active:opacity-70 ${box} ${grow ? "flex-1" : ""}`} style={{ opacity: off ? 0.4 : 1 }}>
    {busy ? <ActivityIndicator color={color} /> : icon && <AppIcon name={icon} size={16} color={color} />}
    <Text className={`text-[15px] font-bold ${text}`}>{label}</Text>
  </Pressable>;
}

export function IconButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} className="h-11 w-11 items-center justify-center rounded-full active:opacity-60">
    <AppIcon name={icon} size={18} />
  </Pressable>;
}

const tones = {
  neutral: ["bg-brand-100", "text-brand-700"], amber: ["bg-accent-100", "text-accent-700"],
  red: ["bg-red-100", "text-red-700"], dark: ["bg-brand-700", "text-white"],
} as const;
export type Tone = keyof typeof tones;
export function Badge({ label, tone = "neutral" }: { label: string; tone?: Tone }) {
  return <View className={`rounded-md px-2 py-0.5 ${tones[tone][0]}`}><Text className={`text-[12px] font-bold ${tones[tone][1]}`}>{label}</Text></View>;
}

export function PersonChip({ name }: { name: string }) {
  return <View className="max-w-full shrink flex-row items-center gap-1.5 rounded-full border border-brand-200 bg-white py-0.5 pl-0.5 pr-2.5">
    <View className="h-6 w-6 items-center justify-center rounded-full bg-brand-100"><AppIcon name="user" size={11} color="#7c848f" /></View>
    <Text numberOfLines={1} className="shrink text-[13px] font-bold text-brand-800">{name}</Text>
  </View>;
}

export function Section({ title, count, right, children }: { title: string; count?: number; right?: ReactNode; children: ReactNode }) {
  return <View className="gap-2">
    <View className="min-h-6 flex-row items-center gap-2">
      <Text accessibilityRole="header" className="text-[14px] font-bold text-brand-700">{title}</Text>
      {count !== undefined && <Text className="text-[13px] text-brand-500">{count}</Text>}
      <View className="flex-1" />{right}
    </View>
    {children}
  </View>;
}

export const Card = ({ children }: { children: ReactNode }) => <View className="gap-3 rounded-2xl border border-brand-100 bg-white p-4">{children}</View>;

export function Notice({ text, tone = "neutral", icon = "triangle-exclamation" }: { text: string; tone?: "neutral" | "amber" | "red"; icon?: IconName }) {
  return <View accessibilityRole="alert" className={`flex-row items-center gap-2.5 rounded-xl px-3 py-2.5 ${tones[tone][0]}`}>
    <AppIcon name={icon} size={14} color={tone === "red" ? "#b91c1c" : tone === "amber" ? "#b45309" : "#363c44"} />
    <Text className={`flex-1 text-[13px] font-bold ${tones[tone][1]}`}>{text}</Text>
  </View>;
}

export function Empty({ icon, title, action }: { icon: IconName; title: string; action?: ReactNode }) {
  return <View className="flex-1 items-center justify-center gap-4 p-8">
    <AppIcon name={icon} size={28} color="#a9b0b8" />
    <Text className="text-center text-[15px] font-bold text-brand-600">{title}</Text>
    {action}
  </View>;
}

/** 選択肢1行。単一選択は丸、複数選択は四角で示す。 */
export function Choice({ selected, onPress, disabled = false, multiple = false, label, children, right }: {
  selected: boolean; onPress: () => void; disabled?: boolean; multiple?: boolean; label: string; children: ReactNode; right?: ReactNode;
}) {
  return <Pressable accessibilityRole={multiple ? "checkbox" : "radio"} accessibilityLabel={label} accessibilityState={{ checked: selected, disabled }} disabled={disabled} onPress={onPress}
    className={`min-h-14 flex-row items-center gap-3 rounded-xl border px-3.5 py-2.5 active:opacity-70 ${selected ? "border-brand-800 bg-accent-50" : "border-brand-200 bg-white"}`} style={{ opacity: disabled ? 0.5 : 1 }}>
    <View className={`h-6 w-6 items-center justify-center border-2 ${multiple ? "rounded-md" : "rounded-full"} ${selected ? "border-brand-800 bg-brand-800" : "border-brand-300 bg-white"}`}>
      {selected && <AppIcon name="check" size={12} color="#ffffff" />}
    </View>
    <View className="flex-1 items-start gap-0.5">{children}</View>
    {right}
  </Pressable>;
}

/** iPhone は下から、iPad は中央。 */
export function Sheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const { height } = useWindowDimensions();
  const wide = useWide();
  return <Modal visible={visible} transparent animationType={wide ? "fade" : "slide"} statusBarTranslucent onRequestClose={onClose} accessibilityLabel={title}>
    <View className={`flex-1 bg-black/40 ${wide ? "items-center justify-center" : "justify-end"}`}>
      <SafeAreaView edges={["bottom"]} className={`bg-white ${wide ? "rounded-2xl" : "rounded-t-3xl"}`} style={{ width: wide ? 460 : "100%" }}>
        <View className="flex-row items-center pl-5 pr-2 pt-3">
          <Text accessibilityRole="header" className="flex-1 text-[17px] font-bold text-brand-900">{title}</Text>
          <IconButton icon="xmark" label="閉じる" onPress={onClose} />
        </View>
        <ScrollView style={{ maxHeight: height * 0.75, flexGrow: 0 }} contentContainerStyle={{ padding: 20, paddingTop: 8, gap: 16 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
      </SafeAreaView>
    </View>
  </Modal>;
}

export function Confirm({ visible, title, detail, action, onConfirm, onClose }: { visible: boolean; title: string; detail?: string; action: string; onConfirm: () => void; onClose: () => void }) {
  return <Sheet visible={visible} onClose={onClose} title={title}>
    {!!detail && <Text className="text-[14px] text-brand-600">{detail}</Text>}
    <View className="flex-row gap-3"><Button grow label="やめる" onPress={onClose} /><Button grow kind="danger" label={action} onPress={onConfirm} /></View>
  </Sheet>;
}
