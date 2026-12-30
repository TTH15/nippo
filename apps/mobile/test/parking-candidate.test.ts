import { beforeEach, describe, expect, it, vi } from "vitest";
import { advanceParking, newWatch, usableCandidate, type NoticeChange, type ParkingPlace, type TrackFix } from "../src/parkingCandidate";
import { distanceM, placeRadiusM } from "../../web/src/lib/map/dropSnap";
import { distanceM as mobileDistance } from "../src/parkingCandidate";

const store = vi.hoisted(() => new Map<string, string>());
const os = vi.hoisted(() => ({ schedule: vi.fn(), cancel: vi.fn(), dismiss: vi.fn() }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async (k: string) => store.get(k) ?? null, setItem: async (k: string, v: string) => { store.set(k, v); }, removeItem: async (k: string) => { store.delete(k); } } }));
vi.mock("expo-notifications", () => ({ setNotificationHandler: vi.fn(), scheduleNotificationAsync: os.schedule, cancelScheduledNotificationAsync: os.cancel, dismissNotificationAsync: os.dismiss, SchedulableTriggerInputTypes: { TIME_INTERVAL: "timeInterval", DATE: "date" } }));

const garage: ParkingPlace = { id: "g", name: "伏見車庫", lat: 35, lng: 135 };
const T0 = Date.parse("2026-12-28T09:00:00Z");
/** 車庫から北へ north メートル、開始から min 分後の測位。 */
const fix = (min: number, north: number, accuracyM = 20): TrackFix => ({ lat: 35 + north / 111_320, lng: 135, accuracyM, at: new Date(T0 + min * 60_000).toISOString() });
const run = (fixes: TrackFix[], places = [garage]) => {
  let watch = newWatch("s", places); const notices: NoticeChange[] = [];
  for (const f of fixes) { const r = advanceParking(watch, f, Date.parse(f.at)); watch = r.watch; if (r.notice) notices.push(r.notice); }
  return { watch, notices, kinds: notices.map(n => n!.kind) };
};
const at = (min: number) => T0 + min * 60_000;

describe("駐車の候補", () => {
  it("出庫前は車庫にいても知らせない", () => expect(run([fix(0, 0), fix(20, 10)]).kinds).toEqual([]));
  it("戻って車庫に入ったら、5分後の通知を1回だけ予約する", () => {
    const { notices, watch } = run([fix(0, 0), fix(10, 3000), fix(300, 50), fix(301, 60), fix(303, 40)]);
    expect(notices).toEqual([{ kind: "schedule", delayMs: 300_000, placeName: "伏見車庫" }]);
    expect(usableCandidate(watch, "s", at(304))).toBeNull();
    expect(usableCandidate(watch, "s", at(306))?.placeName).toBe("伏見車庫");
    expect(usableCandidate(watch, "other", at(306))).toBeNull();
  });
  it("車庫の前を通り過ぎただけなら取り消す", () => {
    const { kinds, watch } = run([fix(0, 3000), fix(10, 50), fix(11, 3000)]);
    expect(kinds).toEqual(["schedule", "cancel"]); expect(watch.candidate).toBeNull();
  });
  it("登録していない場所で何度止まっても知らせない", () => expect(run([fix(0, 3000), fix(20, 5000), fix(40, 9000)]).kinds).toEqual([]));
  it("敷地の中で止まり直したら、そこから数え直す", () => {
    const big = { ...garage, shape: "circle" as const, radius_m: 400 };
    expect(run([fix(0, 3000), fix(10, 300), fix(12, -100)], [big]).kinds).toEqual(["schedule", "schedule"]);
  });
  it("止まったあと歩いて離れても、車の位置を候補に残す", () => {
    const { watch, kinds } = run([fix(0, 3000), fix(10, 20), fix(20, 100), fix(30, 5000), fix(60, 9000)]);
    expect(kinds).toEqual(["schedule", "cancel"]);
    expect(usableCandidate(watch, "s", at(60))).toMatchObject({ fix: fix(10, 20), leftAt: fix(30, 0).at });
  });
  it("いったん戻って出直した日は、最後に止まった車庫を候補にする", () => {
    const { watch, kinds } = run([fix(0, 3000), fix(10, 20), fix(30, 5000), fix(90, 30)]);
    expect(kinds).toEqual(["schedule", "cancel", "schedule"]);
    expect(watch.candidate).toMatchObject({ arrivedAt: fix(90, 0).at, leftAt: null });
  });
  it("粗い測位では出入りを決めず、遅れて届いた測位は残り時間で予約する", () => {
    expect(run([fix(0, 3000), fix(10, 0, 180)]).kinds).toEqual([]);
    const away = run([fix(0, 3000)]).watch;
    expect(advanceParking(away, fix(10, 0), at(12)).notice).toMatchObject({ delayMs: 180_000 });
    expect(advanceParking(away, fix(10, 0), at(60)).notice).toMatchObject({ delayMs: 1_000 });
  });
  it("車庫の範囲はサーバーの判定と同じ", () => {
    expect(placeRadiusM(garage)).toBe(120);
    expect(mobileDistance(fix(0, 500), garage)).toBeCloseTo(distanceM(fix(0, 500).lat, 135, 35, 135), 6);
    expect(run([fix(0, 3000), fix(1, 119)]).kinds).toEqual(["schedule"]); expect(run([fix(0, 3000), fix(1, 121)]).kinds).toEqual([]);
  });
});

describe("会社の設定", () => {
  const withNotice = (noticeMs: number | null, fixes: TrackFix[]) => {
    let watch = { ...newWatch("s", [garage]), noticeMs }; const kinds: unknown[] = [];
    for (const f of fixes) { const r = advanceParking(watch, f, Date.parse(f.at)); watch = r.watch as typeof watch; if (r.notice) kinds.push(r.notice.kind === "schedule" ? r.notice.delayMs / 60_000 : "cancel"); }
    return { watch, kinds };
  };
  it("知らせるまでの時間が変わり、短くしても同じ駐車で二度知らせない", () => {
    expect(withNotice(15 * 60_000, [fix(0, 3000), fix(10, 20)]).kinds).toEqual([15]);
    expect(withNotice(3 * 60_000, [fix(0, 3000), fix(10, 0), fix(14, 110, 5)]).kinds).toEqual([3]);
  });
  it("オフでも、停まった車庫は記録の候補に残る", () => {
    const { watch, kinds } = withNotice(null, [fix(0, 3000), fix(10, 20)]);
    expect(kinds).toEqual([]); expect(usableCandidate(watch, "s", at(16))?.placeName).toBe("伏見車庫");
  });
});

describe("駐車の通知", () => {
  beforeEach(() => { store.clear(); vi.clearAllMocks(); vi.useFakeTimers({ now: at(10) }); });
  it("予約の内容は車庫名と稼働だけで、別の稼働の測位は無視する", async () => {
    const { watchParking, trackParking, clearParking, parkingCandidate } = await import("../src/parkingNotice");
    await watchParking("s", [garage]);
    await trackParking("other", [fix(0, 3000), fix(10, 0)]); expect(os.schedule).not.toHaveBeenCalled();
    await trackParking("s", [fix(0, 3000), fix(10, 0)]);
    expect(os.schedule).toHaveBeenCalledTimes(1);
    expect(os.schedule.mock.calls[0][0]).toMatchObject({ content: { title: "駐車を記録しますか？", body: "伏見車庫", data: { kind: "parking", sessionId: "s" } }, trigger: { seconds: 300 } });
    vi.setSystemTime(at(20)); expect((await parkingCandidate("s"))?.placeId).toBe("g");
    await watchParking("s", null); expect((await parkingCandidate("s"))?.placeId).toBe("g");
    await clearParking(); expect(os.cancel).toHaveBeenCalled(); expect(os.dismiss).toHaveBeenCalled(); expect(await parkingCandidate("s")).toBeNull();
  });
  it("記録忘れの通知は、これからの分だけ予約し、業務が終わると全部消す", async () => {
    const { planParkingNotice, clearParking } = await import("../src/parkingNotice");
    await planParkingNotice("s", { arrivalMinutes: 5, remindAt: [new Date(at(5)).toISOString(), new Date(at(40)).toISOString()] });
    expect(os.schedule.mock.calls.map(([n]) => [n.identifier, n.trigger.date, n.content.data.sessionId])).toEqual([["hakotora-parking-remind-1", at(40), "s"]]);
    os.cancel.mockClear(); await clearParking();
    for (const i of [0, 1, 2, 3]) expect(os.cancel).toHaveBeenCalledWith(`hakotora-parking-remind-${i}`);
  });
  it("予約と車庫の読み込みの順番が前後しても、予約は残る", async () => {
    const { planParkingNotice, watchParking } = await import("../src/parkingNotice");
    await watchParking("old", [garage]);
    await planParkingNotice("s", { arrivalMinutes: 5, remindAt: [new Date(at(40)).toISOString()] });
    os.cancel.mockClear(); await watchParking("s", [garage]);
    expect(os.cancel).not.toHaveBeenCalled();
  });
  it("次の稼働では候補を引き継がず、車庫だけ使い回す", async () => {
    const { watchParking, trackParking, parkingCandidate } = await import("../src/parkingNotice");
    await watchParking("s", [garage]); await trackParking("s", [fix(0, 3000), fix(10, 0)]);
    vi.setSystemTime(at(30)); await watchParking("s2", null);
    expect(await parkingCandidate("s2")).toBeNull(); os.schedule.mockClear();
    await trackParking("s2", [fix(31, 3000), fix(32, 0)]); expect(os.schedule).toHaveBeenCalledTimes(1);
  });
});
