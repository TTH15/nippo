import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { AppIcon } from "../components/AppIcon";
import { Badge, Button, Card, Choice, IconButton, Notice, PersonChip, Section } from "../components/ui";
import { HolderLabel, PhotoImage } from "../components/vehicle";
import { VanGuideOutline } from "../components/VanGuideOutline";
import { VehiclePlate } from "../components/VehiclePlate";
import { addDays, formatClock, formatDay } from "../model/date";
import { angleLabels, angles, defaultDueBack, draftSteps, isReturn, keyOptions, MAX_PHOTOS, missingAngles, modeLabels, movesVehicle, photosRequired, stepReady, toInput, vehicleState, type Draft, type Step } from "../model/handoff";
import type { Angle, HandoffInput, Photo, Vehicle } from "../model/types";
import { useLoaded } from "../store";
import { CaptureModal } from "./CaptureModal";
import { CompareModal } from "./CompareModal";
import { DamageBadge } from "./Damages";
import { SendResult } from "./Outbox";
import { Party, ReasonField } from "./VehicleDetail";

/** 送信結果は呼び出し側が持つ。送信中に画面が隠れても、再開したときに結果を出せるようにする。 */
export function HandoffFlow({ vehicle, sent, onSent, onClose, onRestart }: { vehicle: Vehicle; sent?: HandoffInput; onSent: (input: HandoffInput) => void; onClose: () => void; onRestart: () => void }) {
  const { drafts } = useLoaded();
  const draft = drafts[vehicle.id];
  if (sent) return <SendResult input={sent} vehicle={vehicle} onClose={onClose} onRestart={onRestart} />;
  if (!draft) return null;
  return <Steps key={draft.requestId} draft={draft} vehicle={vehicle} onClose={onClose} onSent={onSent} />;
}

const stepLabel = (step: Step, draft: Draft) => step === "person" ? (isReturn(draft.mode) ? "誰から" : "相手") : step === "keys" ? "鍵" : step === "photos" ? "車体" : step === "place" ? "駐車場所" : "確認";

function Steps({ draft, vehicle, onClose, onSent }: { draft: Draft; vehicle: Vehicle; onClose: () => void; onSent: (input: HandoffInput) => void }) {
  const { data, platform, putDraft, submit } = useLoaded();
  const steps = draftSteps(draft), step = steps[draft.step];
  const update = (change: Partial<Draft>) => putDraft({ ...draft, ...change });
  const ready = stepReady(data, draft, step);
  const finish = (acknowledged: boolean) => {
    const input = toInput(draft, acknowledged, new Date(platform.now()).toISOString());
    onSent(input);
    void submit(input);
  };
  return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
    <View className="gap-2 border-b border-brand-100 bg-white px-4 pb-3 pt-2">
      <View className="flex-row items-center gap-3">
        <Text accessibilityRole="header" className="text-[18px] font-bold text-brand-900">{draft.corrects ? "訂正" : modeLabels[draft.mode]}</Text>
        <VehiclePlate vehicle={vehicle.plate} width={76} />
        <View className="flex-1" />
        <IconButton icon="xmark" label="受渡しを閉じる" onPress={onClose} />
      </View>
      <View accessibilityLabel={`${steps.length}段階中${draft.step + 1}`} className="flex-row gap-1.5">{steps.map((s, i) => <View key={s} className="flex-1 gap-1">
        <View className={`h-1 rounded-full ${i <= draft.step ? "bg-brand-800" : "bg-brand-200"}`} />
        <Text className={`text-center text-[12px] ${i === draft.step ? "font-bold text-brand-900" : "text-brand-500"}`}>{stepLabel(s, draft)}</Text>
      </View>)}</View>
    </View>
    <ScrollView key={step} testID="flow" style={{ flex: 1 }} contentContainerStyle={{ padding: 20, gap: 22 }} keyboardShouldPersistTaps="handled">
      {step === "person" && <PersonStep draft={draft} vehicle={vehicle} update={update} />}
      {step === "keys" && <KeyStep draft={draft} vehicle={vehicle} update={update} />}
      {step === "photos" && <PhotoStep draft={draft} update={update} />}
      {step === "place" && <PlaceStep draft={draft} vehicle={vehicle} update={update} />}
      {step === "confirm" && <ConfirmStep draft={draft} vehicle={vehicle} update={update} />}
    </ScrollView>
    <View className="gap-2.5 border-t border-brand-100 bg-white px-5 py-3">
      {step === "confirm" && !isReturn(draft.mode) && !draft.corrects && <Pressable accessibilityRole="button" accessibilityLabel="本人の確認なしで記録" onPress={() => finish(false)} className="min-h-11 items-center justify-center active:opacity-60"><Text className="text-[13px] font-bold text-brand-600 underline">本人の確認なしで記録</Text></Pressable>}
      <View className="flex-row gap-3">
        {draft.step > 0 && <Button label="戻る" onPress={() => update({ step: draft.step - 1 })} />}
        {step !== "confirm" ? <Button grow kind="primary" label={step === "photos" && !draft.photos.length && ready ? "写真なしで次へ" : "次へ"} disabled={!ready} onPress={() => update({ step: draft.step + 1 })} />
          : <Button grow kind="primary" icon="check" disabled={!ready} label={draft.corrects ? "訂正を記録" : isReturn(draft.mode) ? "返却を記録" : "受け取りました"} onPress={() => finish(!isReturn(draft.mode))} />}
      </View>
    </View>
  </KeyboardAvoidingView>;
}

type StepProps = { draft: Draft; vehicle: Vehicle; update: (change: Partial<Draft>) => void };

function PersonStep({ draft, vehicle, update }: StepProps) {
  const { data, today, person } = useLoaded();
  const [query, setQuery] = useState("");
  const returning = isReturn(draft.mode);
  const selected = returning ? draft.from : draft.to;
  const assigned = returning ? [] : data.assignments.filter(a => a.vehicleId === vehicle.id && a.personId !== draft.from);
  const others = data.people.filter(p => returning || (p.id !== draft.from && p.active !== false)).filter(p => !assigned.some(a => a.personId === p.id)).filter(p => p.name.replace(/\s/g, "").includes(query.replace(/\s/g, "")));
  const select = (id: string) => update(returning ? { from: id, keyIds: [] } : { to: id, dueBackOn: movesVehicle(draft.mode) ? defaultDueBack(data, vehicle, id, today) : null });
  const row = (id: string, note?: string) => <Choice key={id} label={person(id)?.name ?? ""} selected={selected === id} onPress={() => select(id)} right={note ? <Text className="text-[14px] font-bold text-brand-700">{note}</Text> : undefined}><PersonChip name={person(id)?.name ?? "名簿にない人"} /></Choice>;
  return <>
    {draft.mode === "transfer" && draft.from && <View className="flex-row items-center gap-2"><Text className="text-[13px] text-brand-600">いまの持ち主</Text><Party id={draft.from} /></View>}
    {assigned.length > 0 && <Section title="今日の配車">{assigned.map(a => row(a.personId, formatClock(a.startsAt)))}</Section>}
    <Section title={assigned.length ? "ほかの人" : "ドライバー"}>
      <View className="h-12 flex-row items-center gap-2.5 rounded-xl border border-brand-200 bg-white px-3.5"><AppIcon name="magnifying-glass" size={15} color="#7c848f" /><TextInput accessibilityLabel="名前で検索" placeholder="名前" placeholderTextColor="#7c848f" value={query} onChangeText={setQuery} className="h-11 flex-1 text-[16px] text-brand-900" /></View>
      {others.map(p => row(p.id))}
      {!others.length && <Text className="py-3 text-center text-[14px] text-brand-600">見つかりません</Text>}
    </Section>
  </>;
}

function KeyStep({ draft, vehicle, update }: StepProps) {
  const { data, today } = useLoaded();
  const toggle = (id: string) => update({ keyIds: draft.keyIds.includes(id) ? draft.keyIds.filter(k => k !== id) : [...draft.keyIds, id] });
  const due = draft.dueBackOn;
  const dated = movesVehicle(draft.mode) && !isReturn(draft.mode);
  const limit = vehicle.borrowed?.until ?? null;
  const allowed = (day: string) => day >= today && (!limit || day <= limit);
  const last = defaultDueBack(data, vehicle, draft.to, today);
  const quick = [...new Map([[today, "今日"], [addDays(today, 1), "明日"], ...(last ? [[last, last === limit ? "借用の最終日" : "配車の最終日"] as [string, string]] : [])] as [string, string][])].filter(([day]) => allowed(day));
  return <>
    <Section title={isReturn(draft.mode) ? "戻った鍵" : "渡す鍵"}>{keyOptions(data, vehicle, draft).map(({ key, holder, selectable }) => <Choice key={key.id} multiple label={key.label} disabled={!selectable} selected={draft.keyIds.includes(key.id)} onPress={() => toggle(key.id)}
      right={selectable ? undefined : holder.kind === "company" ? <Text className="text-[13px] text-brand-600">会社</Text> : <HolderLabel holder={holder} />}><Text className="text-[15px] font-bold text-brand-900">{key.label}</Text></Choice>)}</Section>
    {dated && (vehicle.monthly ? <Section title="返却予定"><Text className="text-[14px] text-brand-700">なし（月額）</Text></Section> : due && <Section title="返却予定">
      <View className="flex-row items-center justify-between rounded-xl border border-brand-200 bg-white p-1">
        <Stepper icon="minus" label="1日前" disabled={!allowed(addDays(due, -1))} onPress={() => update({ dueBackOn: addDays(due, -1) })} />
        <Text accessibilityLiveRegion="polite" className="text-[17px] font-bold text-brand-900">{formatDay(due)}</Text>
        <Stepper icon="plus" label="1日後" disabled={!allowed(addDays(due, 1))} onPress={() => update({ dueBackOn: addDays(due, 1) })} />
      </View>
      <View className="flex-row flex-wrap gap-2">{quick.map(([day, label]) => <Pressable key={day} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: day === due }} onPress={() => update({ dueBackOn: day })} className={`min-h-11 justify-center rounded-lg px-4 ${day === due ? "bg-brand-800" : "bg-brand-100"}`}><Text className={`text-[13px] font-bold ${day === due ? "text-white" : "text-brand-700"}`}>{label}</Text></Pressable>)}</View>
    </Section>)}
  </>;
}
const Stepper = ({ icon, label, disabled, onPress }: { icon: "plus" | "minus"; label: string; disabled: boolean; onPress: () => void }) => <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} className="h-12 w-14 items-center justify-center rounded-lg bg-brand-50" style={{ opacity: disabled ? 0.35 : 1 }}><AppIcon name={icon} size={16} /></Pressable>;

function PhotoStep({ draft, update }: Omit<StepProps, "vehicle">) {
  const { data } = useLoaded();
  const [capture, setCapture] = useState<{ start: Photo["angle"]; continuous: boolean } | null>(null);
  const [compare, setCompare] = useState<Angle | null>(null);
  const missing = missingAngles(draft), extras = draft.photos.filter(p => p.angle === "extra" && !p.mark), marked = draft.photos.filter(p => p.mark);
  const remove = (photo: Photo) => update({ photos: draft.photos.filter(x => x !== photo) });
  const full = draft.photos.length >= MAX_PHOTOS;
  const tile = "items-center justify-center overflow-hidden rounded-xl bg-brand-800";
  // 同じ向きは撮り直しで置き換え、追加の写真は並べる
  const add = (photo: Photo) => update({ photos: [...draft.photos.filter(p => photo.angle === "extra" || p.angle !== photo.angle), photo] });
  return <>
    <Section title="車体の写真" right={<Badge tone={photosRequired(data.people, draft) ? "amber" : "neutral"} label={photosRequired(data.people, draft) ? "必須" : "任意"} />}>
      <View className="flex-row flex-wrap justify-between gap-y-3">{angles.map(angle => {
        const photo = draft.photos.find(p => p.angle === angle);
        return <Pressable key={angle} testID={`angle-${angle}`} accessibilityRole="button" accessibilityLabel={`車体の${angleLabels[angle]}を${photo ? "見比べる" : "撮る"}`} onPress={() => photo ? setCompare(angle) : setCapture({ start: angle, continuous: false })} className="gap-1.5 active:opacity-70" style={{ width: "48.5%" }}>
          <View className={tile} style={{ aspectRatio: 1.6 }}>{photo ? <PhotoImage uri={photo.uri} label={`車体の${angleLabels[angle]}`} style={{ width: "100%", height: "100%" }} /> : <View style={{ width: "100%", height: "100%", opacity: 0.45 }}><VanGuideOutline angle={angle} /></View>}</View>
          <View className="flex-row items-center justify-center gap-1.5">{photo && <AppIcon name="circle-check" size={13} color="#15803d" />}<Text className="text-[13px] font-bold text-brand-800">{angleLabels[angle]}</Text></View>
        </Pressable>;
      })}</View>
      {missing.length > 0 && <Button kind="dark" icon="camera" label={missing.length === 4 ? "4方向を撮る" : `残り${missing.length}枚を撮る`} onPress={() => setCapture({ start: missing[0], continuous: true })} />}
      {missing.length < 4 && <Button kind={missing.length ? "secondary" : "dark"} icon="images" label="前回と見比べる" onPress={() => setCompare(angles.find(a => !missing.includes(a))!)} />}
    </Section>
    <Section title="傷・不具合">
      {marked.length > 0 && <View className="overflow-hidden rounded-xl border border-brand-200 bg-white">{marked.map((p, i) => <View key={p.uri} className={`min-h-[64px] flex-row items-center gap-3 pl-3 ${i ? "border-t border-brand-100" : ""}`}>
        <PhotoImage uri={p.uri} label={`${angleLabels[p.mark!.angle]}の傷`} style={{ width: 62, height: 48, borderRadius: 8 }} />
        <View className="flex-1 items-start gap-1 py-2"><View className="flex-row flex-wrap items-center gap-2"><Text className="text-[14px] font-bold text-brand-900">{angleLabels[p.mark!.angle]}</Text><DamageBadge isNew={p.mark!.isNew} /></View>{!!p.mark!.note && <Text className="text-[13px] text-brand-700">{p.mark!.note}</Text>}</View>
        <IconButton icon="xmark" label={`${angleLabels[p.mark!.angle]}の傷を消す`} onPress={() => remove(p)} />
      </View>)}</View>}
      <TextInput accessibilityLabel="傷・不具合のメモ" value={draft.note} onChangeText={note => update({ note })} multiline maxLength={200} textAlignVertical="top" className="rounded-xl border border-brand-300 bg-white p-3.5 text-[16px] text-brand-900" style={{ minHeight: 88 }} />
      <View className="flex-row flex-wrap items-center gap-2">
        {extras.map((p, i) => <View key={i} style={{ position: "relative" }}><PhotoImage uri={p.uri} label={`追加の写真${i + 1}`} style={{ width: 88, height: 66, borderRadius: 10 }} /><Pressable accessibilityRole="button" accessibilityLabel={`追加の写真${i + 1}を消す`} onPress={() => remove(p)} className="items-center justify-center" style={{ position: "absolute", right: 0, top: 0, width: 44, height: 44 }}><View className="h-6 w-6 items-center justify-center rounded-full bg-black/60"><AppIcon name="xmark" size={12} color="#ffffff" /></View></Pressable></View>)}
        <Button icon="camera" label="写真を追加" disabled={full} onPress={() => setCapture({ start: "extra", continuous: false })} />
      </View>
    </Section>
    {capture && <CaptureModal {...capture} photos={draft.photos} onPhoto={add} onClose={() => setCapture(null)} />}
    {compare && <CompareModal start={compare} draft={draft} onPhoto={add} onClose={() => setCompare(null)} />}
  </>;
}

function PlaceStep({ draft, vehicle, update }: StepProps) {
  const { data } = useLoaded();
  const parked = data.vehicles.filter(v => v.id !== vehicle.id).map(v => vehicleState(data, v).holder);
  return <Section title="駐車場所">{data.places.map(place => {
    const selected = draft.placeId === place.id;
    return <View key={place.id} className="gap-2">
      <Choice label={place.name} selected={selected} onPress={() => update({ placeId: place.id, slotId: null })}><Text className="text-[15px] font-bold text-brand-900">{place.name}</Text></Choice>
      {selected && place.slots.length > 0 && <View className="flex-row flex-wrap gap-2 pb-2">{place.slots.map(slot => {
        const used = parked.some(h => h.kind === "company" && h.placeId === place.id && h.slotId === slot.id), on = draft.slotId === slot.id;
        return <Pressable key={slot.id} accessibilityRole="radio" accessibilityLabel={`区画 ${slot.label}${used ? " 使用中" : ""}`} accessibilityState={{ checked: on }} onPress={() => update({ slotId: on ? null : slot.id })} className={`h-14 items-center justify-center rounded-lg border ${on ? "border-brand-800 bg-brand-800" : "border-brand-200 bg-white"}`} style={{ width: 66 }}>
          <Text className={`text-[14px] font-bold ${on ? "text-white" : "text-brand-800"}`}>{slot.label}</Text>{used && <Text className={`text-[12px] ${on ? "text-white" : "text-brand-600"}`}>使用中</Text>}
        </Pressable>;
      })}</View>}
    </View>;
  })}</Section>;
}

function ConfirmStep({ draft, vehicle, update }: StepProps) {
  const { data, person } = useLoaded();
  const returning = isReturn(draft.mode), moves = movesVehicle(draft.mode);
  const keys = vehicle.keys.filter(k => draft.keyIds.includes(k.id)).map(k => k.label);
  const remaining = moves ? keyOptions(data, vehicle, draft).filter(o => !draft.keyIds.includes(o.key.id) && o.holder.kind === "person" && o.holder.personId === draft.from) : [];
  const assigned = data.assignments.filter(a => a.vehicleId === vehicle.id);
  const place = data.places.find(p => p.id === draft.placeId);
  const marks = draft.photos.filter(p => p.mark);
  const names = assigned.map(a => person(a.personId)?.name).join("・");
  return <>
    <Card>
      <View className="flex-row flex-wrap items-center gap-2"><Party id={draft.from} /><AppIcon name="arrow-right" size={13} color="#7c848f" /><Party id={draft.to} /></View>
      <View className="gap-2.5 border-t border-brand-100 pt-3">
        <Row label="鍵" value={keys.join("・") || "なし"} />
        {moves && !returning && <Row label="返却予定" value={draft.dueBackOn ? formatDay(draft.dueBackOn) : "なし"} />}
        {place && <Row label="駐車場所" value={[place.name, place.slots.find(s => s.id === draft.slotId)?.label].filter(Boolean).join(" ")} />}
        {moves && <Row label="車体の写真" value={draft.photos.length ? `${draft.photos.length}枚` : "なし"} />}
        {marks.length > 0 && <Row label="傷" value={[[true, "新しい傷"], [false, "前からある傷"]].flatMap(([isNew, label]) => { const n = marks.filter(p => p.mark!.isNew === isNew).length; return n ? [`${label} ${n}か所`] : []; }).join("・")} />}
        {!!draft.note.trim() && <Row label="メモ" value={draft.note.trim()} />}
      </View>
    </Card>
    {!returning && moves && assigned.length > 0 && !assigned.some(a => a.personId === draft.to) && <Notice tone="amber" text={`今日の配車は${names}さんです`} />}
    {!returning && moves && !keys.length && <Notice tone="amber" text="鍵を渡していません" />}
    {remaining.length > 0 && <Notice tone="amber" icon="key" text={`${remaining.map(r => r.key.label).join("・")}はまだ返っていません`} />}
    {returning && vehicle.workingPersonId && <Notice tone="amber" text="稼働中のままです。終了は本人がハコ虎で行います" />}
    {draft.corrects && <ReasonField value={draft.reason} onChange={reason => update({ reason })} />}
  </>;
}
const Row = ({ label, value }: { label: string; value: string }) => <View className="flex-row gap-3"><Text className="text-[13px] text-brand-600" style={{ width: 84 }}>{label}</Text><Text className="flex-1 text-[14px] font-bold text-brand-900">{value}</Text></View>;
