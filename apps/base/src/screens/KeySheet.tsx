import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { AppIcon } from "../components/AppIcon";
import { Button, Notice, Sheet } from "../components/ui";
import { HolderLabel } from "../components/vehicle";
import type { VehicleState } from "../model/handoff";
import { BaseError, type Vehicle, type VehicleKey } from "../model/types";
import { useLoaded } from "../store";

/** 鍵の追加と、なくした鍵・使わない鍵の登録を外す操作。 */
export function KeySheet({ vehicle, keys, onClose }: { vehicle: Vehicle; keys: VehicleState["keys"]; onClose: () => void }) {
  const { change, platform } = useLoaded();
  const [label, setLabel] = useState("");
  const [removing, setRemoving] = useState<VehicleKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (action: () => Promise<void>, done: () => void) => {
    setBusy(true); setError("");
    try { await change(vehicle.id, action); done(); }
    catch (e) { const kind = e instanceof BaseError ? e.kind : "failed"; setError(kind === "duplicate" ? "同じ名前の鍵があります" : kind === "offline" ? "電波がありません" : "保存できませんでした"); }
    setBusy(false);
  };
  return <Sheet visible onClose={onClose} title={removing ? `${removing.label}を外しますか` : "鍵の登録"}>
    {!!error && <Notice tone="red" text={error} />}
    {removing ? <>
      <Text className="text-[14px] text-brand-600">これまでの受渡しの記録には残ります。</Text>
      <View className="flex-row gap-3"><Button grow label="戻る" disabled={busy} onPress={() => { setRemoving(null); setError(""); }} /><Button grow kind="danger" label="外す" busy={busy} onPress={() => void run(() => platform.api.retireKey(vehicle.id, removing.id), () => setRemoving(null))} /></View>
    </> : <>
      <View className="overflow-hidden rounded-2xl border border-brand-100">{keys.map(({ key, holder }, i) => <View key={key.id} className={`min-h-[60px] flex-row items-center gap-3 px-4 py-2 ${i ? "border-t border-brand-100" : ""}`}>
        <AppIcon name="key" size={14} color="#7c848f" /><View className="flex-1 items-start gap-1"><Text className="text-[14px] font-bold text-brand-800">{key.label}</Text>{holder.kind === "person" && <HolderLabel holder={holder} />}</View><Button label="外す" onPress={() => { setRemoving(key); setError(""); }} />
      </View>)}{!keys.length && <Text className="p-4 text-[14px] text-brand-600">登録なし</Text>}</View>
      {keys.length < 10 && <View className="flex-row gap-3"><TextInput accessibilityLabel="鍵の名前" placeholder="鍵の名前" placeholderTextColor="#7c848f" value={label} onChangeText={setLabel} maxLength={20} className="h-12 flex-1 rounded-xl border border-brand-300 bg-white px-3.5 text-[16px] text-brand-900" /><Button kind="dark" icon="plus" label="追加" busy={busy} disabled={!label.trim()} onPress={() => void run(() => platform.api.addKey(vehicle.id, label.trim()), () => setLabel(""))} /></View>}
    </>}
  </Sheet>;
}
