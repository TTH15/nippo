import { describe, expect, it } from "vitest";
import { addDays, dayOf, formatDay, formatStamp } from "../src/model/date";
import { availableActions, createCorrection, createDraft, draftSteps, keyOptions, latestHandoffId, rebaseDraft, stepReady, toCancellation, toInput, todayLists, vehicleState } from "../src/model/handoff";
import type { Handoff, Snapshot, Vehicle } from "../src/model/types";

const today = "2026-12-26";
const car = (id: string, extra: Partial<Vehicle> = {}): Vehicle => ({ id, plate: { id }, model: "", condition: "ok", borrowed: null, monthly: false, workingPersonId: null, parked: null, keys: [{ id: `${id}-main`, label: "本鍵" }, { id: `${id}-spare`, label: "スペア" }], ...extra });
const row = (id: string, vehicleId: string, from: string | null, to: string | null, handedAt: string, extra: Partial<Handoff> = {}): Handoff => ({
  id, vehicleId, from, to, handedAt, receivedAt: handedAt, operatorName: "", vehicleMoved: true, keyIds: [`${vehicleId}-main`], placeId: to ? null : "g", slotId: null, dueBackOn: null,
  acknowledged: true, note: "", photos: [], correctsId: null, correctionReason: "", cancelled: false, ...extra,
});
const data = (vehicles: Vehicle[], handoffs: Handoff[] = [], extra: Partial<Snapshot> = {}): Snapshot => ({
  vehicles, handoffs, places: [], assignments: [], people: [{ id: "a", name: "A", phone: null, photoRequired: true }, { id: "b", name: "B", phone: null, photoRequired: false }], ...extra,
});

describe("日付", () => {
  it("日本時間で日をまたぐ", () => { expect(dayOf("2026-12-25T15:00:00Z")).toBe(today); expect(addDays("2026-12-31", 1)).toBe("2027-01-01"); });
  it("画面の日付にハイフンを使わない", () => { expect(formatDay(today)).toBe("12月26日（土）"); expect(formatStamp("2026-12-25T00:05:00Z", today)).toBe("12月25日（金） 9:05"); });
});

describe("現在の持ち主", () => {
  it("記録がない車は会社と見なさない", () => expect(vehicleState(data([car("v")]), car("v")).holder.kind).toBe("unknown"));
  it("車だけ戻り、スペアが残った状態を表す", () => {
    const v = car("v"), d = data([v], [row("1", "v", null, "a", "2026-12-24T00:00Z", { keyIds: ["v-main", "v-spare"] }), row("2", "v", "a", null, "2026-12-25T00:00Z")]);
    const s = vehicleState(d, v);
    expect(s.holder.kind).toBe("company");
    expect(s.keys.map(k => k.holder.kind)).toEqual(["company", "person"]);
    expect(todayLists(d, today).missingKeys).toHaveLength(1);
  });
  it("端末の時計がずれていても、記録した順で決まる", () => {
    const v = car("v"), d = data([v], [row("1", "v", null, "a", "2026-12-25T09:00Z"), row("2", "v", "a", null, "2026-12-25T08:00Z")]);
    expect(vehicleState(d, v).holder.kind).toBe("company");
  });
  it("訂正で置き換え、取り消しでひとつ前へ戻る", () => {
    const v = car("v"), first = row("1", "v", null, "a", "2026-12-24T00:00Z");
    const fixed = data([v], [first, row("2", "v", null, "b", first.handedAt, { correctsId: "1" })]);
    expect(vehicleState(fixed, v).holder).toEqual({ kind: "person", personId: "b" });
    const cancel = toCancellation(fixed, fixed.handoffs[1], "車両違い", "r");
    const { requestId: _, expectedLatestId, ...rest } = cancel;
    expect(expectedLatestId).toBe("2");
    const undone = data([v], [...fixed.handoffs, { ...rest, id: "3", receivedAt: "", operatorName: "" }]);
    expect(vehicleState(undone, v).holder.kind).toBe("unknown");
    expect(latestHandoffId(undone, "v")).toBe("3");
  });
});

describe("今日の一覧", () => {
  const assignments = [{ vehicleId: "v", personId: "a", startsAt: "08:00", untilOn: today }];
  it("配車どおり渡した車は「渡す」から消える", () => {
    expect(todayLists(data([car("v")], [], { assignments }), today).toGive).toHaveLength(1);
    expect(todayLists(data([car("v")], [row("1", "v", null, "a", "2026-12-25T00:00Z")], { assignments }), today).toGive).toHaveLength(0);
  });
  it("返却予定のない車は期限超過に数えない", () => {
    expect(todayLists(data([car("v")], [row("1", "v", null, "a", "2026-11-01T00:00Z")]), today).overdue).toHaveLength(0);
    expect(todayLists(data([car("v")], [row("1", "v", null, "a", "2026-12-20T00:00Z", { dueBackOn: "2026-12-25" })]), today).overdue).toHaveLength(1);
  });
});

describe("操作と入力", () => {
  it("故障中は受け取れるが渡せない", () => {
    const v = car("v", { condition: "broken" });
    expect(availableActions(v, vehicleState(data([v], [row("1", "v", null, "a", "2026-12-25T00:00Z")]), v))).toMatchObject({ main: "receive", rare: [] });
    expect(availableActions(v, vehicleState(data([v], [row("1", "v", "a", null, "2026-12-25T00:00Z")]), v)).main).toBeNull();
  });
  it("引き継ぎは主な操作に出さない", () => {
    const d = data([car("v")], [row("1", "v", null, "a", "2026-12-25T00:00Z")]);
    expect(availableActions(car("v"), vehicleState(d, car("v")))).toEqual({ main: "receive", others: [], rare: ["transfer"] });
  });
  it("駐車場所がないと返却できない。ドライバーの登録は渡したあとの分だけ使う", () => {
    const rows = [row("1", "v", null, "a", "2026-12-25T00:00Z")];
    const draft = (at: string) => { const v = car("v", { parked: { placeId: "g", slotId: "A1", at } }); return createDraft(data([v], rows), v, "receive", today, "r"); };
    expect(draft("2026-12-25T10:00Z")).toMatchObject({ placeId: "g", slotId: "A1" });
    expect(draft("2026-12-24T10:00Z").placeId).toBeNull();
    expect(stepReady(data([car("v")], rows), draft("2026-12-24T10:00Z"), "place")).toBe(false);
  });
  it("配車が1人なら選択済み、複数なら未選択", () => {
    const one = { vehicleId: "v", personId: "a", startsAt: "08:00", untilOn: "2026-12-28" };
    expect(createDraft(data([car("v")], [], { assignments: [one] }), car("v"), "give", today, "r")).toMatchObject({ to: "a", dueBackOn: "2026-12-28" });
    expect(createDraft(data([car("v")], [], { assignments: [one, { ...one, personId: "b" }] }), car("v"), "give", today, "r").to).toBeNull();
  });
  it("借用車の返却予定は借りている期間を超えない", () => {
    const v = car("v", { borrowed: { company: "", until: "2026-12-27" } });
    expect(createDraft(data([v], [], { assignments: [{ vehicleId: "v", personId: "a", startsAt: "", untilOn: "2026-12-30" }] }), v, "give", today, "r").dueBackOn).toBe("2026-12-27");
  });
  it("車体写真は人ごとに必須・任意が変わる", () => {
    const d = data([car("v")]), draft = createDraft(d, car("v"), "give", today, "r");
    expect(stepReady(d, { ...draft, to: "a" }, "photos")).toBe(false);
    expect(stepReady(d, { ...draft, to: "b" }, "photos")).toBe(true);
    expect(stepReady(d, { ...draft, mode: "transfer", from: "a", to: "b" }, "photos")).toBe(false);
  });
  it("鍵だけなら写真と置き場所を求めない", () => {
    const d = data([car("v")], [row("1", "v", null, "a", "2026-12-25T00:00Z")]);
    expect(draftSteps(createDraft(d, car("v"), "keyReceive", today, "r"))).toEqual(["keys", "confirm"]);
    expect(draftSteps(createDraft(d, car("v"), "receive", today, "r"))).toEqual(["keys", "photos", "place", "confirm"]);
  });
  it("記録がない車を受け取るときは相手を選ぶ。選んだあとも手順は変わらない", () => {
    const draft = createDraft(data([car("v")]), car("v"), "receive", today, "r");
    expect(draftSteps(draft)[0]).toBe("person");
    expect(draftSteps({ ...draft, from: "a" })[0]).toBe("person");
  });
  it("別の人が持っている鍵は渡せない", () => {
    const d = data([car("v")], [row("1", "v", null, "a", "2026-12-24T00:00Z", { keyIds: ["v-main", "v-spare"] }), row("2", "v", "a", null, "2026-12-25T00:00Z")]);
    expect(keyOptions(d, car("v"), createDraft(d, car("v"), "give", today, "r")).map(k => k.selectable)).toEqual([true, false]);
  });
  it("訂正は元の日時を保ち、理由を必須にする", () => {
    const d = data([car("v")], [row("1", "v", null, "a", "2026-12-24T00:00Z", { keyIds: ["v-main"] })]);
    const draft = createCorrection(d, d.handoffs[0], "r");
    expect(keyOptions(d, car("v"), draft).every(k => k.selectable)).toBe(true);
    expect(stepReady(d, draft, "confirm")).toBe(false);
    expect(toInput({ ...draft, reason: "相手違い" }, true, "2026-12-26T00:00Z")).toMatchObject({ handedAt: "2026-12-24T00:00Z", correctsId: "1", expectedLatestId: "1" });
  });
  it("競合後の入力し直しは、写真を残して最新の記録を基準にする", () => {
    const v = car("v"), old = toInput({ ...createDraft(data([v]), v, "give", today, "r"), to: "a", photos: [{ angle: "front", uri: "x" }] }, true, "2026-12-26T00:00Z");
    const next = rebaseDraft(data([v], [row("9", "v", null, "b", "2026-12-26T00:00Z")]), v, old, today, "r2")!;
    expect(next).toMatchObject({ mode: "receive", from: "b", expectedLatestId: "9", requestId: "r2" });
    expect(next.photos).toHaveLength(1);
  });
});
