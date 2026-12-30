import type { Angle, Assignment, Damage, Handoff, HandoffInput, Person, Photo, Snapshot, Vehicle, VehicleKey } from "./types";

export type Holder = { kind: "unknown" } | { kind: "company"; placeId: string | null; slotId: string | null } | { kind: "person"; personId: string };
export type VehicleState = {
  holder: Holder;
  since: string | null;
  dueBackOn: string | null;
  keys: { key: VehicleKey; holder: Holder }[];
  latest: Handoff | null;
};

/** 訂正・取り消しで無効になった行を除く。行そのものは履歴に残る。 */
export function effectiveHandoffs(handoffs: Handoff[]) {
  const replaced = new Set(handoffs.map(h => h.correctsId).filter(Boolean));
  return handoffs.filter(h => !replaced.has(h.id) && !h.cancelled);
}

const holderOf = (h: Handoff): Holder => h.to ? { kind: "person", personId: h.to } : { kind: "company", placeId: h.placeId, slotId: h.slotId };
const latestOf = (rows: Handoff[]) => rows.at(-1) ?? null;

/** 車両と鍵の持ち主は別々に求める（車だけ戻り、鍵が戻っていない状態を表す）。 */
export function vehicleState(data: Snapshot, vehicle: Vehicle, excludeId?: string | null): VehicleState {
  const rows = effectiveHandoffs(data.handoffs).filter(h => h.vehicleId === vehicle.id && h.id !== excludeId);
  const moved = latestOf(rows.filter(h => h.vehicleMoved));
  return {
    holder: moved ? holderOf(moved) : { kind: "unknown" },
    since: moved?.handedAt ?? null,
    dueBackOn: moved?.to ? moved.dueBackOn : null,
    keys: vehicle.keys.map(key => {
      const row = latestOf(rows.filter(h => h.keyIds.includes(key.id)));
      return { key, holder: row ? holderOf(row) : { kind: "unknown" } };
    }),
    latest: latestOf(rows),
  };
}

export const latestHandoffId = (data: Snapshot, vehicleId: string) =>
  data.handoffs.filter(h => h.vehicleId === vehicleId).at(-1)?.id ?? null;

export type TodayRow = { vehicle: Vehicle; state: VehicleState; assignments: Assignment[] };
export type TodayLists = { overdue: TodayRow[]; toGive: TodayRow[]; dueToday: TodayRow[]; missingKeys: TodayRow[]; mismatch: TodayRow[] };

export function todayLists(data: Snapshot, today: string): TodayLists {
  const rows = data.vehicles.map(vehicle => ({
    vehicle, state: vehicleState(data, vehicle),
    assignments: data.assignments.filter(a => a.vehicleId === vehicle.id).sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
  }));
  const person = (r: TodayRow) => r.state.holder.kind === "person" ? r.state.holder.personId : null;
  return {
    overdue: rows.filter(r => person(r) && r.state.dueBackOn && r.state.dueBackOn < today)
      .sort((a, b) => a.state.dueBackOn!.localeCompare(b.state.dueBackOn!)),
    toGive: rows.filter(r => r.assignments.length > 0 && !r.assignments.some(a => a.personId === person(r)))
      .sort((a, b) => a.assignments[0].startsAt.localeCompare(b.assignments[0].startsAt)),
    dueToday: rows.filter(r => person(r) && r.state.dueBackOn === today),
    missingKeys: rows.filter(r => r.state.holder.kind === "company" && r.state.keys.some(k => k.holder.kind === "person")),
    mismatch: rows.filter(r => r.vehicle.workingPersonId && r.vehicle.workingPersonId !== person(r)),
  };
}

// ---- 入力中の受渡し ----

export type Mode = "give" | "receive" | "transfer" | "keyGive" | "keyReceive";
export type Step = "person" | "keys" | "photos" | "place" | "confirm";
export type Draft = {
  requestId: string;
  vehicleId: string;
  mode: Mode;
  from: string | null;
  to: string | null;
  keyIds: string[];
  photos: Photo[];
  note: string;
  placeId: string | null;
  slotId: string | null;
  dueBackOn: string | null;
  /** 記録がない車を受け取るとき。誰から受け取ったかを選ぶ。 */
  askFrom: boolean;
  step: number;
  expectedLatestId: string | null;
  corrects: Handoff | null;
  reason: string;
};

export const angles: Angle[] = ["front", "right", "rear", "left"];
export const angleLabels: Record<Angle, string> = { front: "前", right: "右", rear: "後ろ", left: "左" };
export const modeLabels: Record<Mode, string> = { give: "渡す", receive: "受け取る", transfer: "引き継ぐ", keyGive: "鍵だけ渡す", keyReceive: "鍵だけ受け取る" };
export const movesVehicle = (mode: Mode) => mode === "give" || mode === "receive" || mode === "transfer";
export const isReturn = (mode: Mode) => mode === "receive" || mode === "keyReceive";

const min = (a: string, b: string) => a < b ? a : b;

/** 返却予定日の初期値。その人の配車が続く最後の日。借用車は借りている期間を超えない。 */
export function defaultDueBack(data: Snapshot, vehicle: Vehicle, personId: string | null, today: string): string | null {
  if (vehicle.monthly) return null;
  const last = data.assignments.find(a => a.vehicleId === vehicle.id && a.personId === personId)?.untilOn ?? today;
  return vehicle.borrowed ? min(last, vehicle.borrowed.until) : last;
}

export function createDraft(data: Snapshot, vehicle: Vehicle, mode: Mode, today: string, requestId: string): Draft {
  const state = vehicleState(data, vehicle);
  const holder = state.holder.kind === "person" ? state.holder.personId : null;
  const assigned = data.assignments.filter(a => a.vehicleId === vehicle.id && a.personId !== holder);
  const keyHolder = state.keys.map(k => k.holder).find(h => h.kind === "person");
  const to = isReturn(mode) ? null : mode === "keyGive" ? holder : assigned.length === 1 ? assigned[0].personId : null;
  const from = mode === "receive" || mode === "transfer" ? holder : mode === "keyReceive" && keyHolder?.kind === "person" ? keyHolder.personId : null;
  // 渡したあとにドライバーが登録した駐車場所だけを引き継ぐ。前回の場所は使わない
  const parked = mode === "receive" && vehicle.parked && (!state.since || vehicle.parked.at >= state.since) ? vehicle.parked : null;
  return {
    requestId, vehicleId: vehicle.id, mode, to, from, askFrom: isReturn(mode) && !from,
    keyIds: [], photos: [], note: "", placeId: parked?.placeId ?? null, slotId: parked?.slotId ?? null,
    dueBackOn: mode === "give" || mode === "transfer" ? defaultDueBack(data, vehicle, to, today) : null,
    step: 0, expectedLatestId: latestHandoffId(data, vehicle.id), corrects: null, reason: "",
  };
}

export function modeOf(h: Handoff): Mode {
  if (!h.vehicleMoved) return h.to ? "keyGive" : "keyReceive";
  return !h.to ? "receive" : h.from ? "transfer" : "give";
}

export function createCorrection(data: Snapshot, h: Handoff, requestId: string): Draft {
  return {
    requestId, vehicleId: h.vehicleId, mode: modeOf(h), from: h.from, to: h.to, keyIds: h.keyIds, photos: h.photos, note: h.note,
    placeId: h.placeId, slotId: h.slotId, dueBackOn: h.dueBackOn, askFrom: isReturn(modeOf(h)), step: 0,
    expectedLatestId: latestHandoffId(data, h.vehicleId), corrects: h, reason: "",
  };
}

/** 競合のあと、撮った写真とメモを残して最新の状態から入力し直す。受渡しの向きが変わるので鍵と相手は選び直す。 */
export function rebaseDraft(data: Snapshot, vehicle: Vehicle, old: HandoffInput, today: string, requestId: string): Draft | null {
  const actions = availableActions(vehicle, vehicleState(data, vehicle));
  if (!actions.main) return null;
  return { ...createDraft(data, vehicle, actions.main, today, requestId), photos: old.photos, note: old.note };
}

export const MAX_PHOTOS = 10;
/** 見比べる相手。同じ向きの写真が残っている、いちばん新しい受渡し。rows は新しい順。 */
export function previousPhoto(rows: Handoff[], angle: Angle, exceptId?: string | null) {
  for (const handoff of effectiveHandoffs(rows)) {
    const photo = handoff.vehicleMoved && handoff.id !== exceptId ? handoff.photos.find(p => p.angle === angle) : undefined;
    if (photo) return { handoff, photo };
  }
  return null;
}
export type PeriodInfo = { kind: "before" } | { kind: "unknown" } | { kind: "between"; since: string; holders: Damage["holders"] };
/** 傷がいつ付いたと言えるか。付けた人は決めない。 */
export const damagePeriod = (d: Damage): PeriodInfo => !d.isNew ? { kind: "before" } : d.since ? { kind: "between", since: d.since, holders: d.holders } : { kind: "unknown" };

export function draftSteps(draft: Draft): Step[] {
  return [
    ...(!isReturn(draft.mode) || draft.askFrom ? ["person" as const] : []),
    "keys",
    ...(movesVehicle(draft.mode) ? ["photos" as const] : []),
    ...(draft.mode === "receive" ? ["place" as const] : []),
    "confirm",
  ];
}

export type KeyOption = { key: VehicleKey; holder: Holder; selectable: boolean };
/** 渡す側が持っている鍵だけ選べる。記録のない鍵は、現物があるなら選べる。 */
export function keyOptions(data: Snapshot, vehicle: Vehicle, draft: Draft): KeyOption[] {
  return vehicleState(data, vehicle, draft.corrects?.id).keys.map(({ key, holder }) => ({
    key, holder,
    selectable: holder.kind === "unknown" || (draft.from ? holder.kind === "person" && holder.personId === draft.from : holder.kind === "company"),
  }));
}

/** 相手が複数いる引き継ぎでは、どちらか一方でも必須なら必須。 */
export const photosRequired = (people: Person[], draft: Draft) =>
  people.some(p => (p.id === draft.from || p.id === draft.to) && p.photoRequired);
export const missingAngles = (draft: Draft) => angles.filter(a => !draft.photos.some(p => p.angle === a));

export function stepReady(data: Snapshot, draft: Draft, step: Step): boolean {
  if (step === "person") return isReturn(draft.mode) ? !!draft.from : !!draft.to && draft.to !== draft.from;
  if (step === "keys") return movesVehicle(draft.mode) || draft.keyIds.length > 0;
  if (step === "photos") return !photosRequired(data.people, draft) || missingAngles(draft).length === 0;
  if (step === "place") return !!draft.placeId;
  return !draft.corrects || draft.reason.trim().length > 0;
}

export function toInput(draft: Draft, acknowledged: boolean, now: string): HandoffInput {
  return {
    requestId: draft.requestId, vehicleId: draft.vehicleId, from: draft.from, to: draft.to,
    vehicleMoved: movesVehicle(draft.mode), keyIds: draft.keyIds, handedAt: draft.corrects?.handedAt ?? now,
    placeId: draft.placeId, slotId: draft.slotId, dueBackOn: draft.to ? draft.dueBackOn : null,
    acknowledged, note: draft.note.trim(), photos: draft.photos, expectedLatestId: draft.expectedLatestId,
    correctsId: draft.corrects?.id ?? null, correctionReason: draft.reason.trim(), cancelled: false,
  };
}

export function toCancellation(data: Snapshot, h: Handoff, reason: string, requestId: string): HandoffInput {
  return {
    requestId, vehicleId: h.vehicleId, from: h.from, to: h.to, vehicleMoved: false, keyIds: [], handedAt: h.handedAt,
    placeId: null, slotId: null, dueBackOn: null, acknowledged: false, note: "", photos: [],
    expectedLatestId: latestHandoffId(data, h.vehicleId), correctsId: h.id, correctionReason: reason.trim(), cancelled: true,
  };
}

/**
 * 状態から決まる操作。主操作は1つだけ。故障・整備中の車は受け取れるが渡せない。
 * 基本は「受け取る（駐車場所を登録）→ 渡す」。会社を通さない引き継ぎは rare に置く。
 */
export function availableActions(vehicle: Vehicle, state: VehicleState): { main: Mode | null; others: Mode[]; rare: Mode[] } {
  const usable = vehicle.condition === "ok";
  const keyGive: Mode[] = state.keys.some(k => k.holder.kind === "company") ? ["keyGive"] : [];
  if (state.holder.kind === "person") return { main: "receive", others: [], rare: [...(usable ? ["transfer" as const] : []), ...keyGive] };
  if (state.holder.kind === "unknown") return usable ? { main: "give", others: ["receive"], rare: [] } : { main: "receive", others: [], rare: [] };
  return { main: usable ? "give" : null, others: [], rare: keyGive };
}
