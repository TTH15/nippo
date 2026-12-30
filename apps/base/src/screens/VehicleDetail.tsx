import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { AppIcon } from "../components/AppIcon";
import { Badge, Button, Card, Confirm, Notice, PersonChip, Section, Sheet } from "../components/ui";
import { ConditionBadges, HolderLabel, PhotoStrip } from "../components/vehicle";
import { VehiclePlate } from "../components/VehiclePlate";
import { daysBetween, formatClock, formatDay, formatStamp } from "../model/date";
import { availableActions, createCorrection, createDraft, effectiveHandoffs, latestHandoffId, modeLabels, modeOf, toCancellation, vehicleState, type Mode } from "../model/handoff";
import type { Handoff, Vehicle } from "../model/types";
import { useLoaded, useRecords } from "../store";
import { DamageSection } from "./Damages";
import { KeySheet } from "./KeySheet";

export function Party({ id }: { id: string | null }) {
  const { person } = useLoaded();
  return id ? <PersonChip name={person(id)?.name ?? "名簿にない人"} /> : <Text className="text-[13px] font-bold text-brand-700">会社</Text>;
}

export function VehicleDetail({ vehicle, onFlow, onOutbox }: { vehicle: Vehicle; onFlow: () => void; onOutbox: () => void }) {
  const { data, today, drafts, outbox, person, platform, openDraft, putDraft, dropDraft, loadRecords } = useLoaded();
  const records = useRecords(vehicle.id);
  const [editingKeys, setEditingKeys] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [more, setMore] = useState(false);
  const [recordId, setRecordId] = useState<string | null>(null);
  const state = vehicleState(data, vehicle);
  const holder = state.holder.kind === "person" ? person(state.holder.personId) : null;
  const phone = holder && records?.contact?.personId === holder.id ? records.contact.phone : null;
  const overdue = state.dueBackOn && state.dueBackOn < today ? daysBetween(state.dueBackOn, today) : 0;
  const draft = drafts[vehicle.id];
  const unsent = outbox.some(i => i.input.vehicleId === vehicle.id);
  const actions = availableActions(vehicle, state);
  const place = data.places.find(p => p.id === vehicle.parked?.placeId);
  const parked = vehicle.parked && place && state.since && vehicle.parked.at >= state.since ? [place.name, place.slots.find(s => s.id === vehicle.parked?.slotId)?.label].filter(Boolean).join(" ") : null;
  const assignments = data.assignments.filter(a => a.vehicleId === vehicle.id).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  // 写真を見られる内容が届くまでと、一覧のほうが新しい間は、一覧の履歴を出す
  const recent = data.handoffs.filter(h => h.vehicleId === vehicle.id).reverse();
  const history = records?.handoffs.length && records.handoffs[0].id === recent[0]?.id ? records.handoffs : recent;
  const photographed = effectiveHandoffs(history).find(h => h.photos.length);
  const start = (mode: Mode) => { openDraft(vehicle, mode); onFlow(); };
  const receiveKey = (keyId: string, from: string) => { putDraft({ ...createDraft(data, vehicle, "keyReceive", today, platform.newId()), from, askFrom: false, keyIds: [keyId] }); onFlow(); };
  const record = history.find(h => h.id === recordId);

  return <View className="flex-1">
    <ScrollView testID="detail" style={{ flex: 1 }} contentContainerStyle={{ padding: 20, gap: 24 }}>
      <View className="flex-row flex-wrap items-center gap-4">
        <VehiclePlate vehicle={vehicle.plate} width={150} />
        <View className="items-start gap-2"><Text className="text-[17px] font-bold text-brand-900">{vehicle.model}</Text><View className="flex-row flex-wrap gap-1.5"><ConditionBadges vehicle={vehicle} /></View></View>
      </View>

      <Card>
        <View className="min-h-11 flex-row items-center gap-3">
          <View className="flex-1 items-start gap-1.5"><Text className="text-[12px] text-brand-600">{state.holder.kind === "company" ? "駐車場所" : "持ち主"}</Text><HolderLabel holder={state.holder} /></View>
          {phone && <Button icon="phone" label="電話" onPress={() => platform.call(phone)} />}
        </View>
        {state.since && <View className="flex-row flex-wrap gap-x-8 gap-y-3 border-t border-brand-100 pt-3">
          <Fact label={holder ? "渡した日時" : "受け取った日時"} value={formatStamp(state.since, today)} />
          {holder && <View className="gap-1"><Text className="text-[12px] text-brand-600">返却予定</Text><View className="flex-row items-center gap-2"><Text className="text-[14px] font-bold text-brand-900">{state.dueBackOn ? formatDay(state.dueBackOn) : "なし"}</Text>{overdue > 0 && <Badge tone="red" label={`${overdue}日超過`} />}</View></View>}
        </View>}
        {assignments.length > 0 && <View className="items-start gap-1.5 border-t border-brand-100 pt-3"><Text className="text-[12px] text-brand-600">今日の配車</Text>{assignments.map(a => <View key={a.personId} className="max-w-full flex-row flex-wrap items-center gap-2"><Text className="text-[14px] font-bold text-brand-900">{formatClock(a.startsAt)}</Text><Party id={a.personId} /></View>)}</View>}
        {holder && parked && <View className="border-t border-brand-100 pt-3"><Fact label="ドライバーが登録した駐車場所" value={`${parked}　${formatStamp(vehicle.parked!.at, today)}`} /></View>}
        {vehicle.workingPersonId && <View className="flex-row items-center gap-2 border-t border-brand-100 pt-3"><Badge tone="amber" label="稼働中" /><Party id={vehicle.workingPersonId} /></View>}
      </Card>

      <Section title="鍵" right={<Pressable accessibilityRole="button" accessibilityLabel="鍵の登録を変える" onPress={() => setEditingKeys(true)} className="-my-2.5 min-h-11 min-w-11 items-end justify-center active:opacity-60"><Text className="text-[13px] font-bold text-brand-700">編集</Text></Pressable>}><View className="overflow-hidden rounded-2xl border border-brand-100 bg-white">{state.keys.map(({ key, holder: h }, i) => <View key={key.id} className={`min-h-[60px] flex-row items-center gap-3 px-4 py-2 ${i ? "border-t border-brand-100" : ""}`}>
        <AppIcon name="key" size={14} color="#7c848f" /><Text className="text-[14px] font-bold text-brand-800" style={{ width: 62 }}>{key.label}</Text>
        <View className="flex-1 items-start">{h.kind === "company" ? <Text className="text-[13px] font-bold text-brand-700">会社</Text> : <HolderLabel holder={h} />}</View>
        {h.kind === "person" && state.holder.kind === "company" && !draft && !unsent && <Button label="受け取る" onPress={() => receiveKey(key.id, h.personId)} />}
      </View>)}</View></Section>

      {photographed && <Section title="車体" right={<Text className="text-[12px] text-brand-600">{formatStamp(photographed.handedAt, today)}</Text>}><PhotoStrip photos={photographed.photos} />{!!photographed.note && <Text className="text-[14px] text-brand-800">{photographed.note}</Text>}</Section>}

      <DamageSection vehicleId={vehicle.id} damages={records?.damages ?? []} />

      <Section title="履歴">
        {history.length ? <View className="overflow-hidden rounded-2xl border border-brand-100 bg-white">{history.map((h, i) => {
          const corrected = history.some(x => x.correctsId === h.id);
          return <Pressable key={h.id} testID={`history-${h.id}`} accessibilityRole="button" accessibilityLabel={`${formatStamp(h.handedAt, today)}の記録`} onPress={() => setRecordId(h.id)}
            className={`min-h-[60px] flex-row items-center gap-3 px-4 py-2.5 active:opacity-60 ${i ? "border-t border-brand-100" : ""}`} style={{ opacity: corrected || h.cancelled ? 0.6 : 1 }}>
            <View className="flex-1 items-start gap-1.5">
              <Text className="text-[12px] text-brand-600">{formatStamp(h.handedAt, today)}</Text>
              <View className="max-w-full flex-row flex-wrap items-center gap-1.5"><Party id={h.from} /><AppIcon name="arrow-right" size={11} color="#7c848f" /><Party id={h.to} />{!h.vehicleMoved && !h.cancelled && <Badge label="鍵だけ" />}{h.cancelled ? <Badge label="取り消し" /> : corrected ? <Badge label="訂正前" /> : h.correctsId ? <Badge label="訂正" /> : null}</View>
            </View>
            <AppIcon name="chevron-right" size={12} color="#a9b0b8" />
          </Pressable>;
        })}</View> : <Text className="text-[14px] text-brand-600">記録なし</Text>}
        {records?.status === "error" ? <><Notice tone="red" text="写真・傷・古い履歴を読み込めませんでした" /><Button icon="rotate-right" label="再読み込み" onPress={() => void loadRecords(vehicle.id)} /></>
          : records?.next && history === records.handoffs && <Button label="前の履歴" busy={records.status === "loading"} onPress={() => void loadRecords(vehicle.id, records.next!)} />}
      </Section>
    </ScrollView>

    <View className="gap-2.5 border-t border-brand-100 bg-white px-5 py-3">
      {unsent ? <Button kind="dark" icon="cloud-arrow-up" label="未送信の記録を開く" onPress={onOutbox} />
        : draft ? <View className="flex-row gap-3"><Button label="破棄" onPress={() => setDropping(true)} /><Button grow kind="primary" label="入力を続ける" onPress={onFlow} /></View>
        : <>
          {!actions.main && <Notice tone="red" text={`${vehicle.conditionReason ?? (vehicle.condition === "broken" ? "故障中" : "整備中")}のため渡せません`} />}
          <View className="flex-row flex-wrap gap-3">
            {actions.rare.length > 0 && <Button label="その他" onPress={() => setMore(true)} />}
            {actions.others.map(m => <Button key={m} label={modeLabels[m]} onPress={() => start(m)} />)}
            {actions.main && <Button grow kind="primary" label={modeLabels[actions.main]} onPress={() => start(actions.main!)} />}
          </View>
        </>}
    </View>

    <Sheet visible={more} onClose={() => setMore(false)} title="その他">{actions.rare.map(m => <Button key={m} label={modeLabels[m]} onPress={() => { setMore(false); start(m); }} />)}</Sheet>
    <Confirm visible={dropping} title="入力を破棄しますか" detail={draft?.photos.length ? "撮った写真も消えます。" : undefined} action="破棄する" onClose={() => setDropping(false)} onConfirm={() => { setDropping(false); dropDraft(vehicle.id); }} />
    {editingKeys && <KeySheet vehicle={vehicle} keys={state.keys} onClose={() => setEditingKeys(false)} />}
    {record && <RecordSheet record={record} vehicle={vehicle} editable={!draft && !unsent && !record.cancelled && record.id === latestHandoffId(data, vehicle.id)} onClose={() => setRecordId(null)} onCorrect={() => { putDraft(createCorrection(data, record, platform.newId())); setRecordId(null); onFlow(); }} />}
  </View>;
}

const Fact = ({ label, value }: { label: string; value: string }) => <View className="gap-1"><Text className="text-[12px] text-brand-600">{label}</Text><Text className="text-[14px] font-bold text-brand-900">{value}</Text></View>;

function RecordSheet({ record: h, vehicle, editable, onClose, onCorrect }: { record: Handoff; vehicle: Vehicle; editable: boolean; onClose: () => void; onCorrect: () => void }) {
  const { data, today, submit, platform } = useLoaded();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const place = data.places.find(p => p.id === h.placeId);
  const known = vehicle.keys.filter(k => h.keyIds.includes(k.id)).map(k => k.label);
  const keys = known.length < h.keyIds.length ? [...known, "登録を外した鍵"] : known;
  const placeName = h.placeName ?? (place && [place.name, place.slots.find(s => s.id === h.slotId)?.label].filter(Boolean).join(" "));
  return <Sheet visible onClose={onClose} title={cancelling ? "記録を取り消しますか" : h.cancelled ? "取り消し" : modeLabels[modeOf(h)]}>
    <View className="flex-row flex-wrap items-center gap-2"><Party id={h.from} /><AppIcon name="arrow-right" size={12} color="#7c848f" /><Party id={h.to} /></View>
    {cancelling ? <>
      <ReasonField value={reason} onChange={setReason} />
      <View className="flex-row gap-3"><Button grow label="戻る" onPress={() => setCancelling(false)} /><Button grow kind="danger" label="取り消す" disabled={!reason.trim()} onPress={() => { onClose(); void submit(toCancellation(data, h, reason, platform.newId())); }} /></View>
    </> : <>
      <View className="flex-row flex-wrap gap-x-8 gap-y-4">
        <Fact label="日時" value={formatStamp(h.handedAt, today)} />
        <Fact label="記録した人" value={h.operatorName} />
        {!h.cancelled && <>
          <Fact label="鍵" value={keys.join("・") || "なし"} />
          {h.vehicleMoved && h.to && <Fact label="返却予定" value={h.dueBackOn ? formatDay(h.dueBackOn) : "なし"} />}
          {!!placeName && <Fact label="駐車場所" value={placeName} />}
          {h.to && <Fact label="本人の確認" value={h.acknowledged ? "あり" : "なし"} />}
        </>}
        {!!h.correctionReason && <Fact label="理由" value={h.correctionReason} />}
      </View>
      {h.photos.length > 0 && <PhotoStrip photos={h.photos} />}
      {!!h.note && <Text className="text-[14px] text-brand-800">{h.note}</Text>}
      {editable && <View className="flex-row gap-3"><Button grow kind="danger" label="記録を取り消す" onPress={() => setCancelling(true)} /><Button grow label="内容を直す" onPress={onCorrect} /></View>}
    </>}
  </Sheet>;
}

export function ReasonField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <View className="gap-1.5"><Text className="text-[13px] font-bold text-brand-700">理由（必須）</Text><TextInput accessibilityLabel="理由" value={value} onChangeText={onChange} maxLength={100} className="h-12 rounded-xl border border-brand-300 bg-white px-3.5 text-[16px] text-brand-900" /></View>;
}
