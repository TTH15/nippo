import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { AppIcon } from "../components/AppIcon";
import { Badge, Button, Notice, PersonChip, Section, Sheet } from "../components/ui";
import { PhotoImage } from "../components/vehicle";
import { formatStamp } from "../model/date";
import { angleLabels, damagePeriod } from "../model/handoff";
import type { Damage } from "../model/types";
import { useLoaded } from "../store";
import { MarkedPhoto } from "./CompareModal";

export const DamageBadge = ({ isNew }: { isNew: boolean }) => <Badge tone={isNew ? "red" : "neutral"} label={isNew ? "新しい傷" : "前からある傷"} />;

/** 直していない傷の一覧。 */
export function DamageSection({ vehicleId, damages }: { vehicleId: string; damages: Damage[] }) {
  const { today } = useLoaded();
  const [openId, setOpenId] = useState<string | null>(null);
  const open = damages.find(d => d.id === openId);
  if (!damages.length) return null;
  return <Section title="傷" count={damages.length}>
    <View className="overflow-hidden rounded-2xl border border-brand-100 bg-white">{damages.map((d, i) => <Pressable key={d.id} testID={`damage-${d.id}`} accessibilityRole="button" accessibilityLabel={`${angleLabels[d.angle]}の傷`} onPress={() => setOpenId(d.id)} className={`min-h-[68px] flex-row items-center gap-3 px-3 py-2 active:opacity-60 ${i ? "border-t border-brand-100" : ""}`}>
      <PhotoImage uri={d.uri} label={`${angleLabels[d.angle]}の傷`} style={{ width: 68, height: 52, borderRadius: 8 }} />
      <View className="flex-1 items-start gap-1"><View className="flex-row flex-wrap items-center gap-2"><Text className="text-[14px] font-bold text-brand-900">{angleLabels[d.angle]}</Text><DamageBadge isNew={d.isNew} /></View>{d.note ? <Text numberOfLines={1} className="text-[13px] text-brand-700">{d.note}</Text> : <Text className="text-[12px] text-brand-600">{formatStamp(d.foundAt, today)}</Text>}</View>
      <AppIcon name="chevron-right" size={12} color="#a9b0b8" />
    </Pressable>)}</View>
    {open && <DamageSheet key={open.id} damage={open} vehicleId={vehicleId} onClose={() => setOpenId(null)} />}
  </Section>;
}

function DamageSheet({ damage: d, vehicleId, onClose }: { damage: Damage; vehicleId: string; onClose: () => void }) {
  const { today, change, platform } = useLoaded();
  const [closing, setClosing] = useState<"repaired" | "mistake" | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const period = damagePeriod(d);
  const fact = (label: string, value: string) => <View className="gap-1"><Text className="text-[12px] text-brand-600">{label}</Text><Text className="text-[14px] font-bold text-brand-900">{value}</Text></View>;
  const close = async () => {
    setBusy(true); setFailed(false);
    try { await change(vehicleId, () => platform.api.closeDamage(vehicleId, d.id, closing!)); onClose(); }
    catch { setFailed(true); setBusy(false); }
  };
  return <Sheet visible onClose={onClose} title={closing === "repaired" ? "直した傷にしますか" : closing === "mistake" ? "この傷の登録を取り消しますか" : `${angleLabels[d.angle]}の傷`}>
    <PhotoImage uri={d.uri} label="傷の接写" style={{ width: "100%", height: 200, borderRadius: 12 }} />
    {closing ? <>
      {failed && <Notice tone="red" text="保存できませんでした" />}
      <View className="flex-row gap-3"><Button grow label="戻る" disabled={busy} onPress={() => setClosing(null)} /><Button grow kind={closing === "repaired" ? "primary" : "danger"} busy={busy} label={closing === "repaired" ? "直した" : "取り消す"} onPress={() => void close()} /></View>
    </> : <>
      <View className="flex-row"><DamageBadge isNew={d.isNew} /></View>
      {!!d.note && <Text className="text-[14px] text-brand-800">{d.note}</Text>}
      {period.kind === "between" ? <>
        {fact("この間に発生", `${formatStamp(period.since, today)} 〜 ${formatStamp(d.foundAt, today)}`)}
        <View className="gap-1.5"><Text className="text-[12px] text-brand-600">その間の持ち主</Text><View className="flex-row flex-wrap items-center gap-2">{period.holders.map((h, i) => h ? <PersonChip key={h.id} name={h.name} /> : <Text key={i} className="text-[13px] font-bold text-brand-700">会社</Text>)}</View></View>
      </> : <View className="flex-row flex-wrap gap-x-8 gap-y-4">{fact("見つけた日時", formatStamp(d.foundAt, today))}{period.kind === "unknown" && fact("発生した時期", "不明（前回の写真なし）")}</View>}
      {fact("記録した人", d.operatorName)}
      {d.viewUri && <View className="overflow-hidden rounded-xl bg-brand-900" style={{ height: 180 }}><MarkedPhoto uri={d.viewUri} label={`車体の${angleLabels[d.angle]}の写真`} dots={[{ x: d.x, y: d.y, tone: d.isNew ? "red" : "amber" }]} /></View>}
      <View className="flex-row gap-3"><Button label="登録を取り消す" onPress={() => setClosing("mistake")} /><Button grow kind="dark" icon="wrench" label="直した" onPress={() => setClosing("repaired")} /></View>
    </>}
  </Sheet>;
}
