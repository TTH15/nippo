import { beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ os: "ios", state: "active", store: new Map<string, string>(), running: [] as { end(): Promise<void> }[], start: vi.fn(), post: vi.fn(async () => ""), dismiss: vi.fn(async () => {}), url: null as null | ((e: { url: string }) => void), initial: null as string | null }));
vi.mock("react-native", () => ({ Platform: { get OS() { return mock.os; } }, AppState: { get currentState() { return mock.state; } }, Linking: { addEventListener: (_: string, f: (e: { url: string }) => void) => { mock.url = f; }, getInitialURL: async () => mock.initial } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async (k: string) => mock.store.get(k) ?? null, setItem: async (k: string, v: string) => { mock.store.set(k, v); }, removeItem: async (k: string) => { mock.store.delete(k); } } }));
vi.mock("expo-notifications", () => ({ AndroidImportance: { LOW: 2 }, setNotificationChannelAsync: async () => {}, scheduleNotificationAsync: mock.post, dismissNotificationAsync: mock.dismiss }));
vi.mock("../src/widgets/WorkActivity", () => ({ workActivity: { list: () => [...mock.running], start: (props: unknown) => { mock.start(props); const a = { end: async () => { mock.running = mock.running.filter(x => x !== a); } }; mock.running.push(a); } } }));
import { finishLink, onAppLink, parseAppLink, watchAppLinks } from "../src/appLinks";
import { clearWorkDisplay, syncWorkDisplay } from "../src/workDisplay";
const session = { id: "s", purpose: "work", started_at: "2026-12-30T22:42:00Z" }, now = Date.parse("2026-12-31T00:00:00Z"), hour = 3_600_000;
beforeEach(() => { Object.assign(mock, { os: "ios", state: "active", running: [] }); mock.store.clear(); mock.start.mockClear(); mock.post.mockClear(); mock.dismiss.mockClear(); });

it("業務中は1つだけ出し、同じ業務で出し直さない", async () => {
  await syncWorkDisplay(session, now); await syncWorkDisplay(session, now + 1000);
  expect(mock.start).toHaveBeenCalledOnce(); expect(mock.start).toHaveBeenCalledWith({ startedAt: Date.parse(session.started_at), startLabel: "7:42", finishUrl: "hakotora://finish/s" });
});
it("1時間より古い表示は、アプリを開いたときに出し直す", async () => {
  await syncWorkDisplay(session, now); mock.state = "background"; await syncWorkDisplay(session, now + 2 * hour); expect(mock.start).toHaveBeenCalledTimes(1); expect(mock.running).toHaveLength(1);
  mock.state = "active"; await syncWorkDisplay(session, now + 2 * hour); expect(mock.start).toHaveBeenCalledTimes(2); expect(mock.running).toHaveLength(1);
});
it("別の業務に替わったら、前の表示を消して出す", async () => {
  await syncWorkDisplay(session, now); await syncWorkDisplay({ ...session, id: "t" }, now + 1000);
  expect(mock.start).toHaveBeenLastCalledWith(expect.objectContaining({ finishUrl: "hakotora://finish/t" })); expect(mock.running).toHaveLength(1);
});
it("業務が終わったとき、車両移動のときは残さない", async () => {
  await syncWorkDisplay(session, now); await syncWorkDisplay(null); expect(mock.running).toHaveLength(0);
  await syncWorkDisplay({ ...session, purpose: "move" }, now); expect(mock.running).toHaveLength(0);
  await syncWorkDisplay(session, now); mock.state = "background"; await clearWorkDisplay(); expect(mock.running).toHaveLength(0);
});
it("出せなかったあとも、次の操作は動く", async () => {
  mock.start.mockImplementationOnce(() => { throw new Error("disabled"); });
  await expect(syncWorkDisplay(session, now)).rejects.toThrow("disabled"); await syncWorkDisplay(session, now); expect(mock.running).toHaveLength(1);
});
it("Androidは消えない通知で出し、終わったら消す", async () => {
  mock.os = "android"; await syncWorkDisplay(session, now);
  expect(mock.post).toHaveBeenCalledWith(expect.objectContaining({ content: expect.objectContaining({ title: "業務中（7:42 開始）", sticky: true, autoDismiss: false, data: { kind: "parking", sessionId: "s" } }) }));
  await syncWorkDisplay(null); expect(mock.dismiss).toHaveBeenCalledWith("hakotora-working"); expect(mock.start).not.toHaveBeenCalled();
});
it("決めた行き先のほかは開かない", () => {
  expect(parseAppLink(finishLink("a-1"))).toEqual({ to: "finish", sessionId: "a-1" }); expect(parseAppLink("hakotora://shifts")).toEqual({ to: "shifts" });
  for (const url of [null, "hakotora://finish", "hakotora://finish/a/b", "hakotora://shifts/x", "hakotora://finish/a?b=1", "https://hakotora.jp/finish/a", "exp+hakotora://expo-development-client"]) expect(parseAppLink(url)).toBeNull();
});
it("画面ができる前に押されても、一度だけ届ける", async () => {
  mock.initial = "hakotora://shifts"; watchAppLinks(); await new Promise(r => setTimeout(r));
  const got: unknown[] = [], off = onAppLink(l => got.push(l)); expect(got).toEqual([{ to: "shifts" }]);
  off(); mock.url!({ url: "hakotora://finish/s" }); onAppLink(l => got.push(l)); onAppLink(l => got.push(l)); expect(got).toEqual([{ to: "shifts" }, { to: "finish", sessionId: "s" }]);
});
