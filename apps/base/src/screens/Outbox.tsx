import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { AppIcon } from "../components/AppIcon";
import { Badge, Button, Card, Confirm, Empty, Notice, PersonChip, type Tone } from "../components/ui";
import { HolderLabel } from "../components/vehicle";
import { VehiclePlate } from "../components/VehiclePlate";
import { formatStamp } from "../model/date";
import { rebaseDraft, vehicleState } from "../model/handoff";
import type { HandoffInput, Vehicle } from "../model/types";
import { STALE_DAYS, useLoaded, waiting, type OutboxItem } from "../store";
import { Party } from "./VehicleDetail";

const reasons: Record<OutboxItem["status"], [string, Tone]> = {
  sending: ["送信中", "neutral"], offline: ["圏外", "neutral"], failed: ["送信できません", "red"],
  conflict: ["ほかの端末で先に記録されています", "red"], forbidden: ["記録する権限がありません", "red"], stopped: ["故障・整備中のため渡せません", "red"],
  photos: ["車体の写真が足りません", "red"], missing: ["相手・鍵・駐車場所のどれかが使えなくなりました", "red"], invalid: ["いまの状態では記録できません", "red"],
  ended: ["送信できません", "red"], different: ["送信できません", "red"], duplicate: ["いまの状態では記録できません", "red"],
};
/** 送り直しても通らないもの。 */
const stuck = (status: OutboxItem["status"]) => status !== "sending" && status !== "forbidden" && !waiting(status);

/** 送り直しても通らない記録。いまの記録を見せて、入力し直すか破棄するかを選んでもらう。 */
function StuckActions({ input, status, vehicle, onRestart, onDropped }: { input: HandoffInput; status: OutboxItem["status"]; vehicle: Vehicle; onRestart: () => void; onDropped?: () => void }) {
  const { data, today, platform, dropOutbox, putDraft } = useLoaded();
  const [dropping, setDropping] = useState(false);
  const state = vehicleState(data, vehicle);
  const rebased = input.correctsId || !input.vehicleMoved ? null : rebaseDraft(data, vehicle, status === "photos" ? { ...input, photos: [] } : input, today, platform.newId());
  return <>
    <View className="flex-row flex-wrap items-center gap-2"><Text className="text-[13px] text-brand-600">いまの記録</Text><HolderLabel holder={state.holder} />{state.latest && <Text className="text-[13px] text-brand-600">{formatStamp(state.latest.handedAt, today)} {state.latest.operatorName}</Text>}</View>
    <View className="w-full flex-row flex-wrap gap-3"><Button label="破棄" onPress={() => setDropping(true)} />{rebased && <Button grow kind="primary" label="入力し直す" onPress={() => { dropOutbox(input.requestId); putDraft(rebased); onRestart(); }} />}</View>
    <Confirm visible={dropping} title="未送信の記録を破棄しますか" detail="この記録と写真は送信されません。" action="破棄する" onClose={() => setDropping(false)} onConfirm={() => { setDropping(false); dropOutbox(input.requestId); onDropped?.(); }} />
  </>;
}

export function SendResult({ input, vehicle, onClose, onRestart }: { input: HandoffInput; vehicle: Vehicle; onClose: () => void; onRestart: () => void }) {
  const { outbox, unsaved } = useLoaded();
  const item = outbox.find(i => i.input.requestId === input.requestId);
  const status = item?.status ?? "sent";
  const [icon, color, title] = status === "sent" ? ["circle-check", "#15803d", input.cancelled ? "取り消しました" : "記録しました"] as const
    : status === "sending" ? ["cloud-arrow-up", "#7c848f", "送信中"] as const
    : !waiting(status) ? ["triangle-exclamation", "#b91c1c", reasons[status][0]] as const
    : ["cloud-arrow-up", "#b45309", "未送信"] as const;
  return <View testID="result" className="flex-1 items-center justify-center p-6"><View accessibilityLiveRegion="polite" className="w-full items-center gap-5" style={{ maxWidth: 420 }}>
    <AppIcon name={icon} size={44} color={color} />
    <Text className="text-center text-[20px] font-bold text-brand-900">{title}</Text>
    <VehiclePlate vehicle={vehicle.plate} width={120} />
    <View className="flex-row flex-wrap items-center justify-center gap-2"><Party id={input.from} /><AppIcon name="arrow-right" size={13} color="#7c848f" /><Party id={input.to} /></View>
    {status !== "sent" && status !== "sending" && waiting(status) && (unsaved ? <Notice tone="red" text="端末に保存できません。送信が終わるまでアプリを閉じないでください" /> : <Text className="text-[14px] text-brand-600">端末に保存しました。つながると送信します</Text>)}
    {status !== "sent" && stuck(status) ? <StuckActions input={input} status={status} vehicle={vehicle} onRestart={onRestart} onDropped={onClose} />
      : status !== "sending" && <View className="w-full"><Button kind={status === "sent" ? "primary" : "dark"} label="閉じる" onPress={onClose} /></View>}
  </View></View>;
}

export function OutboxScreen({ onRestart }: { onRestart: (vehicleId: string) => void }) {
  const { outbox, data, today, operator, send, platform, unsaved } = useLoaded();
  if (!outbox.length) return <Empty icon="circle-check" title="未送信はありません" />;
  return <ScrollView testID="outbox" style={{ flex: 1 }} contentContainerStyle={{ padding: 20, gap: 14 }}>{unsaved && <Notice tone="red" text="端末に保存できません。送信が終わるまでアプリを閉じないでください" />}{outbox.map(item => {
    const vehicle = data.vehicles.find(v => v.id === item.input.vehicleId);
    const mine = item.operator.id === operator?.id;
    const [label, tone] = reasons[item.status];
    return <Card key={item.input.requestId}>
      <View className="flex-row items-center gap-3">{vehicle ? <VehiclePlate vehicle={vehicle.plate} width={84} /> : <Badge label="一覧にない車両" />}<View className="flex-1 items-start gap-1.5"><Badge tone={tone} label={label} /><Text className="text-[12px] text-brand-600">{formatStamp(item.input.handedAt, today)}</Text></View></View>
      <View className="flex-row flex-wrap items-center gap-2"><Party id={item.input.from} /><AppIcon name="arrow-right" size={12} color="#7c848f" /><Party id={item.input.to} />{item.input.cancelled ? <Badge label="取り消し" /> : item.input.correctsId ? <Badge label="訂正" /> : null}</View>
      {platform.now() - item.savedAt > STALE_DAYS * 86_400_000 && <Notice tone="red" text={`${STALE_DAYS}日以上送信できていません`} />}
      {!mine ? <View className="flex-row flex-wrap items-center gap-2"><PersonChip name={item.operator.name} /><Text className="text-[13px] text-brand-700">さんのログインで送信</Text></View>
        : vehicle && stuck(item.status) ? <StuckActions input={item.input} status={item.status} vehicle={vehicle} onRestart={() => onRestart(vehicle.id)} />
        : <Button icon="rotate-right" label="再送" busy={item.status === "sending"} onPress={() => void send(item.input.requestId)} />}
    </Card>;
  })}</ScrollView>;
}
