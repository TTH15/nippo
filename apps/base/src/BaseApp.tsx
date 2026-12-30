import { useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppIcon, type IconName } from "./components/AppIcon";
import { Button, Confirm, Empty, IconButton, Notice, PersonChip, Sheet, useWide } from "./components/ui";
import { todayLists } from "./model/handoff";
import type { HandoffInput } from "./model/types";
import type { BasePlatform } from "./platform";
import { HandoffFlow } from "./screens/HandoffFlow";
import { TodayList, VehicleList } from "./screens/Lists";
import { QrModal } from "./screens/QrModal";
import { OutboxScreen } from "./screens/Outbox";
import { LockScreen, LoginScreen } from "./screens/SignIn";
import { VehicleDetail } from "./screens/VehicleDetail";
import { BaseProvider, useBase } from "./store";

export function BaseApp({ platform }: { platform: BasePlatform }) {
  return <BaseProvider platform={platform}><Gate /></BaseProvider>;
}

type Panel = { kind: "vehicle"; vehicleId: string } | { kind: "flow"; vehicleId: string; sent?: HandoffInput } | { kind: "outbox" } | null;

function Gate() {
  const { restored, operator, locked, touch } = useBase();
  // 操作なしで画面を隠しても、見ていた場所と入力は本人の再開まで残す
  const [tab, setTab] = useState<"today" | "vehicles">("today");
  const [panel, setPanel] = useState<Panel>(null);
  useEffect(() => { if (!operator) setPanel(null); }, [operator]);
  return <View className="flex-1 bg-brand-50" onStartShouldSetResponderCapture={() => { touch(); return false; }}>
    <SafeAreaView className="flex-1">
      {!restored ? <View className="flex-1 items-center justify-center bg-white"><ActivityIndicator size="large" color="#7c848f" /></View> : !operator ? <LoginScreen /> : locked ? <LockScreen /> : <Shell tab={tab} setTab={setTab} panel={panel} setPanel={setPanel} />}
    </SafeAreaView>
  </View>;
}

function Shell({ tab, setTab, panel, setPanel }: { tab: "today" | "vehicles"; setTab: (t: "today" | "vehicles") => void; panel: Panel; setPanel: (p: Panel) => void }) {
  const { data, drafts, load, online, outbox, reload, today } = useBase();
  const wide = useWide();
  const [account, setAccount] = useState(false);
  const [scanning, setScanning] = useState(false);

  if (load.status === "error" && load.kind === "forbidden") return <Forbidden />;
  if (!data) return <><Header onAccount={() => setAccount(true)} />{load.status === "error"
    ? <Empty icon={load.kind === "offline" ? "wifi" : "triangle-exclamation"} title={load.kind === "offline" ? "電波がありません" : "読み込めませんでした"} action={<Button icon="rotate-right" label="再読み込み" onPress={() => void reload()} />} />
    : <View className="flex-1 items-center justify-center"><ActivityIndicator size="large" color="#7c848f" /></View>}<AccountSheet visible={account} onClose={() => setAccount(false)} /></>;

  const vehicle = panel && "vehicleId" in panel ? data.vehicles.find(v => v.id === panel.vehicleId) : undefined;
  // 入力も送信結果もなければ、車両の詳細に戻す
  const flow = panel?.kind === "flow" && (panel.sent || drafts[panel.vehicleId]) ? panel : null;
  const lists = todayLists(data, today);
  const select = (vehicleId: string) => setPanel({ kind: "vehicle", vehicleId });

  const tabs = <View accessibilityRole="tablist" className={wide ? "mx-4 mt-3 flex-row gap-1 rounded-xl bg-brand-100 p-1" : "flex-row border-t border-brand-100 bg-white"}>
    {([["today", "今日", "clipboard-list", lists.overdue.length], ["vehicles", "車両", "car-side", 0]] as const).map(([id, label, icon, alert]) => <Tab key={id} wide={wide} selected={tab === id} label={label} icon={icon} alert={alert} onPress={() => setTab(id)} />)}
  </View>;
  const notices = <>
    {!online && <Strip><Notice icon="wifi" text="圏外" /></Strip>}
    {online && load.status === "error" && <Strip><View className="flex-row items-center gap-2"><View className="flex-1"><Notice tone="red" text="最新ではありません" /></View><Button label="更新" onPress={() => void reload()} /></View></Strip>}
    {outbox.length > 0 && <Strip><Pressable accessibilityRole="button" accessibilityLabel={`未送信 ${outbox.length}件`} onPress={() => setPanel({ kind: "outbox" })} className="min-h-11 flex-row items-center gap-2.5 rounded-xl bg-brand-700 px-3 active:opacity-70"><AppIcon name="cloud-arrow-up" size={14} color="#ffffff" /><Text className="flex-1 text-[13px] font-bold text-white">未送信 {outbox.length}件</Text><AppIcon name="chevron-right" size={12} color="#ffffff" /></Pressable></Strip>}
  </>;
  const selectedId = wide && vehicle ? vehicle.id : null;
  const list = <View className="flex-1">
    <Header onAccount={() => setAccount(true)} />
    {wide && tabs}{notices}
    <View className="flex-1">{tab === "today" ? <TodayList selectedId={selectedId} onSelect={select} /> : <VehicleList selectedId={selectedId} onSelect={select} />}</View>
    <View className="px-4 py-3"><Button kind={wide ? "dark" : "primary"} icon="qrcode" label="QRを読む" onPress={() => setScanning(true)} /></View>
    {!wide && tabs}
  </View>;

  const content = panel?.kind === "outbox" ? <OutboxScreen onRestart={vehicleId => setPanel({ kind: "flow", vehicleId })} />
    : vehicle && flow ? <HandoffFlow key={vehicle.id} vehicle={vehicle} sent={flow.sent} onSent={sent => setPanel({ ...flow, sent })} onClose={() => select(vehicle.id)} onRestart={() => setPanel({ kind: "flow", vehicleId: vehicle.id })} />
    : vehicle ? <VehicleDetail key={vehicle.id} vehicle={vehicle} onFlow={() => setPanel({ kind: "flow", vehicleId: vehicle.id })} onOutbox={() => setPanel({ kind: "outbox" })} /> : null;
  const heading = panel?.kind === "outbox" ? "未送信" : "";
  const detail = content && <View className="flex-1 bg-brand-50">
    {!flow && (!wide || heading) ? <View className="h-14 flex-row items-center px-2">
      {wide ? <View className="w-3" /> : <IconButton icon="chevron-left" label="一覧へ戻る" onPress={() => setPanel(null)} />}
      <Text accessibilityRole="header" className="flex-1 text-[17px] font-bold text-brand-900">{heading}</Text>{!wide && <OperatorButton onPress={() => setAccount(true)} />}
    </View> : null}
    <View className="flex-1">{content}</View>
  </View>;

  return <>
    {wide ? <View className="flex-1 flex-row"><View className="border-r border-brand-200" style={{ width: 340 }}>{list}</View><View className="flex-1">{detail ?? <Empty icon="car-side" title="車両を選択" />}</View></View> : detail ?? list}
    <AccountSheet visible={account} onClose={() => setAccount(false)} />
    {scanning && <QrModal onVehicle={id => { setScanning(false); select(id); }} onClose={() => setScanning(false)} />}
  </>;
}

const Strip = ({ children }: { children: ReactNode }) => <View className="px-4 pt-3">{children}</View>;

function Tab({ wide, selected, label, icon, alert, onPress }: { wide: boolean; selected: boolean; label: string; icon: IconName; alert: number; onPress: () => void }) {
  const badge = alert > 0 && <View accessibilityLabel={`期限超過 ${alert}件`} className="h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1"><Text className="text-[12px] font-bold text-white">{alert}</Text></View>;
  return <Pressable accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected }} onPress={onPress} className={wide ? `min-h-11 flex-1 flex-row items-center justify-center gap-2 rounded-lg ${selected ? "bg-white" : ""}` : "min-h-14 flex-1 flex-row items-center justify-center gap-2"}>
    <AppIcon name={icon} size={16} color={selected ? "#15181c" : "#7c848f"} /><Text className={`text-[14px] font-bold ${selected ? "text-brand-900" : "text-brand-500"}`}>{label}</Text>{badge}
  </Pressable>;
}

function OperatorButton({ onPress }: { onPress: () => void }) {
  const { operator } = useBase();
  return <Pressable accessibilityRole="button" accessibilityLabel={`担当者 ${operator?.name}`} onPress={onPress} className="min-h-11 shrink justify-center px-2 active:opacity-60"><PersonChip name={operator?.name ?? ""} /></Pressable>;
}
const Header = ({ onAccount }: { onAccount: () => void }) => <View className="h-14 flex-row items-center justify-between pl-4 pr-2"><Text className="text-[17px] font-bold text-brand-900">ハコ虎 Base</Text><OperatorButton onPress={onAccount} /></View>;

function Forbidden() {
  const { signOut } = useBase();
  return <Empty icon="lock" title="Base の利用が許可されていません" action={<Button label="交代する" onPress={signOut} />} />;
}

function AccountSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { operator, outbox, drafts, signOut } = useBase();
  const [confirming, setConfirming] = useState(false);
  const count = Object.keys(drafts).length;
  const leave = () => { setConfirming(false); onClose(); signOut(); };
  return <>
    <Sheet visible={visible && !confirming} onClose={onClose} title="担当者">
      <View className="flex-row"><PersonChip name={operator?.name ?? ""} /></View>
      {outbox.length > 0 && <Notice icon="cloud-arrow-up" text={`未送信 ${outbox.length}件。記録した本人のログインで送信します`} />}
      <Button kind="primary" label="交代する" onPress={() => count ? setConfirming(true) : leave()} />
    </Sheet>
    <Confirm visible={confirming} title="交代しますか" detail={`入力中の受渡し${count}件は消えます。`} action="交代する" onConfirm={leave} onClose={() => setConfirming(false)} />
  </>;
}
