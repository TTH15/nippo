// 日報提出フォーム（現役 v2）の探索的テスト。
//   特に「走行距離（オドメーター）が車両の登録値より小さい/同じ」という
//   あり得ない入力で送信がブロックされるかを検証する。
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SWRConfig } from "swr";

vi.mock("@/lib/api", () => ({ apiFetch: vi.fn() }));
vi.mock("@/lib/components/DatePicker", () => ({ DatePicker: ({ onChange }: { onChange: (date: Date) => void }) => <button type="button" onClick={() => onChange(new Date(2026, 10, 23, 12))}>前日を選ぶ</button> }));
vi.mock("@/lib/components/VehiclePlate", () => ({ VehiclePlate: ({ vehicle }: { vehicle: { id: string } }) => <div>plate-{vehicle.id}</div> }));
vi.mock("@/lib/components/Skeleton", () => ({ Skeleton: () => <div data-testid="skeleton" /> }));

const locationMock = vi.hoisted(() => ({ locate: vi.fn() }));
vi.mock("@/lib/map/reportParkingLocation", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/map/reportParkingLocation")>(), getParkingFix: locationMock.locate,
}));
vi.mock("@/lib/map/ReportParkingMap", () => ({
  default: ({ onPin }: { onPin: (point: { lat: number; lng: number }) => void }) => (
    <button type="button" onClick={() => onPin({ lat: 34.69, lng: 135.5 })}>地図にピンを置く</button>
  ),
}));
vi.mock("@/lib/date", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/date")>(),
  todayJST: () => "2026-11-24", reportDateDefaultJST: () => "2026-11-24",
}));

import SubmitPageClientV2 from "./SubmitPageClientV2";
import { apiFetch } from "@/lib/api";
const mockApiFetch = vi.mocked(apiFetch);

// 1台の紐付け車両 + 1シフトを返す標準モック。mileage/isEv を差し替え可能。
const course = { courseId: "c1", cycleNo: 1, cycleLabel: "C1", courseName: "コースA", color: null, carrierId: null, carrierName: "", units: [], existing: null };
function mockEndpoints({ mileage = 50000, isEv = false, candidates = [], parkingFails = false, postScreen, postReport }: {
  mileage?: number; isEv?: boolean; candidates?: typeof course[]; parkingFails?: boolean;
  postScreen?: () => Promise<unknown>; postReport?: () => Promise<unknown>;
} = {}) {
  let tries = 0;
  locationMock.locate.mockReset().mockResolvedValue(null);
  mockApiFetch.mockImplementation((url: string, opts?: { method?: string }) => {
    const u = String(url);
    if (opts?.method === "POST" && u.includes("/api/reports/v2")) {
      return postReport?.() ?? Promise.resolve(parkingFails && ++tries === 1
        ? { reportSaved: true, parkingSaved: false }
        : { parkingSaved: true });
    }
    if (u.includes("/api/me/login-setup")) return Promise.resolve({ phoneVerified: false, phoneMasked: "下4桁 0001", hasPasskey: false });
    if (u.includes("/api/reports/profile")) return Promise.resolve({ identities: [{ id: "id1", slot: 1, driverCode: "D1", officeCode: "O1" }] });
    if (u.includes("/api/reports/vehicles-unlinked")) return Promise.resolve({ vehicles: [] });
    if (u.includes("/api/reports/vehicles")) return Promise.resolve({ vehicles: [{ id: "v1", current_mileage: mileage, is_ev: isEv, number_numeric: "1234" }] });
    if (u.includes("/api/reports/parking-places")) {
      return Promise.resolve({ places: [
        { id: "p1", name: "豊中センター", lat: 34.78, lng: 135.47, icon: "warehouse", slots: [{ id: "s1", label: "A-1", vehicleId: "v1" }, { id: "s2", label: "A-2", vehicleId: null }] },
        { id: "p2", name: "京都車庫", lat: 35.01, lng: 135.76, icon: "warehouse", slots: [] },
      ] });
    }
    if (u.includes("/api/me/report-form")) {
      return Promise.resolve({
        shifts: [course],
        candidates,
        revision: "form-revision",
        shiftVehicleId: null,
      });
    }
    if (u.includes("/api/me/submit-screen")) return postScreen?.() ?? Promise.resolve({ blocks: [] });
    return Promise.resolve({});
  });
}

const wasPosted = () =>
  mockApiFetch.mock.calls.some(
    ([u, o]) => String(u).includes("/api/reports/v2") && (o as { method?: string } | undefined)?.method === "POST",
  );

const postedBody = () => {
  const call = mockApiFetch.mock.calls.find(
    ([u, o]) => String(u).includes("/api/reports/v2") && (o as RequestInit | undefined)?.method === "POST",
  );
  return call ? JSON.parse(String((call[1] as RequestInit).body)) : null;
};

async function selectVehicleAndType(meterValue: string) {
  await waitFor(() => expect(screen.getByText("plate-v1")).toBeInTheDocument());
  await userEvent.click(screen.getByText("plate-v1").closest("button")!);
  const meterInput = await screen.findByPlaceholderText(/現在:/);
  await userEvent.type(meterInput, meterValue);
}

describe("SubmitPageClientV2 — 走行距離の妥当性（探索的）", () => {
  beforeEach(() => vi.clearAllMocks());

  it("車両の登録値より小さい走行距離では送信がブロックされる", async () => {
    mockEndpoints({ mileage: 50000 });
    render(<SWRConfig value={{ provider: () => new Map() }}><SubmitPageClientV2 /></SWRConfig>);
    await selectVehicleAndType("49000"); // 登録値 50000 より小さい
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    expect(wasPosted()).toBe(false);
  });

  it("車両の登録値と同じ走行距離でも送信がブロックされる", async () => {
    mockEndpoints({ mileage: 50000 });
    render(<SWRConfig value={{ provider: () => new Map() }}><SubmitPageClientV2 /></SWRConfig>);
    await selectVehicleAndType("50000"); // 同値（登録値より大きくない）
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    expect(wasPosted()).toBe(false);
  });

  it("車両の登録値より大きい走行距離なら送信できる（置き場所は回答が必要）", async () => {
    mockEndpoints({ mileage: 50000 });
    render(<SWRConfig value={{ provider: () => new Map() }}><SubmitPageClientV2 /></SWRConfig>);
    await selectVehicleAndType("50001");
    expect(await screen.findByRole("button", { name: "設定する" })).toBeEnabled(); // 認証の移行が未完了でも日報は提出可
    await userEvent.click(screen.getByRole("button", { name: "地図で駐車場所を確認" }));
    await userEvent.click(screen.getByRole("button", { name: "地図にピンを置く" }));
    await userEvent.click(screen.getByRole("button", { name: "この場所で確定" }));
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    await waitFor(() => expect(wasPosted()).toBe(true));
    expect(postedBody().items[0]).toMatchObject({ courseId: "c1", cycleNo: 1 });
    expect(postedBody().parking).toMatchObject({ vehicleId: "v1", status: "parked", placeId: null, slotId: null });
  });
});

describe("SubmitPageClientV2 — 車の置き場所", () => {
  beforeEach(() => mockApiFetch.mockReset());

  it("車両ありの未回答は送信せず、旧スキップ選択肢を表示しない", async () => {
    mockEndpoints();
    render(<SWRConfig value={{ provider: () => new Map() }}><SubmitPageClientV2 /></SWRConfig>);
    await selectVehicleAndType("50001");
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    expect(await screen.findAllByText(/車を停めた場所を地図で確認してください/)).not.toHaveLength(0);
    expect(wasPosted()).toBe(false);
    expect(locationMock.locate).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "地図で駐車場所を確認" }));
    for (const name of ["まだ使用中", "次の人に渡した", "あとで記録", "現在地を使う"]) {
      expect(screen.queryByText(name)).not.toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "この場所で確定" })).toBeDisabled();
  });

  it("現在地から候補を出すが、自動送信せず車庫と区画を運転手が確定する", async () => {
    mockEndpoints();
    locationMock.locate.mockResolvedValue({ lat: 34.78, lng: 135.47, accuracyM: 8, timestamp: Date.now() });
    render(<SWRConfig value={{ provider: () => new Map() }}><SubmitPageClientV2 /></SWRConfig>);
    await selectVehicleAndType("50001");
    await userEvent.click(screen.getByRole("button", { name: "地図で駐車場所を確認" }));
    const suggestion = await screen.findByRole("button", { name: /現在地からの候補 豊中センター/ });
    expect(screen.getByRole("button", { name: "この場所で確定" })).toBeDisabled();
    await userEvent.click(suggestion);
    expect(screen.getByRole("button", { name: "A-1" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(screen.getByRole("button", { name: "A-1" }));
    await userEvent.type(screen.getByRole("textbox", { name: /鍵の場所/ }), "鍵は事務所");
    await userEvent.click(screen.getByRole("button", { name: "この場所で確定" }));
    expect(wasPosted()).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    await waitFor(() => expect(wasPosted()).toBe(true));
    expect(postedBody()).toMatchObject({ parkingPolicy: "required_map", parking: {
      vehicleId: "v1", status: "parked", placeId: "p1", slotId: "s1", coords: null, note: "鍵は事務所",
    } });
  });

  it("位置が取れず日報だけ保存された場合、ピンで駐車を確認して元の送信キーで再試行する", async () => {
    const reward = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({
      blocks: [{ id: "reward", type: "today_reward", todayReward: 12_000 }],
    });
    mockEndpoints({ parkingFails: true, postScreen: reward });
    render(<SWRConfig value={{ provider: () => new Map() }}><SubmitPageClientV2 /></SWRConfig>);
    await selectVehicleAndType("50001");
    await userEvent.click(screen.getByRole("button", { name: "地図で駐車場所を確認" }));
    expect(await screen.findByText(/現在地を確認できません/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "地図にピンを置く" }));
    await userEvent.click(screen.getByRole("button", { name: "この場所で確定" }));
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    expect(await screen.findByText("駐車場所の記録が残っています")).toBeInTheDocument();
    expect(reward).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "日報の送信が完了しました！" })).not.toBeInTheDocument();
    expect(postedBody().parking).toMatchObject({ status: "parked", placeId: null, coords: { lat: 34.69, lng: 135.5 } });
    await userEvent.click(screen.getByRole("button", { name: "駐車場所を再試行" }));
    expect(await screen.findByText("日報は保存済みですが、報酬の見込みを読み込めませんでした。")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "報酬を読み込み直す" }));
    expect(await screen.findByText("12,000円")).toBeVisible();
    expect(reward).toHaveBeenCalledTimes(2);
    const sent = mockApiFetch.mock.calls.filter(([url, opts]) => String(url).includes("/api/reports/v2") && opts?.method === "POST")
      .map(([, opts]) => JSON.parse(String(opts?.body)));
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
  });

  it("前日には現在地を読まず、駐車した時刻とピン選択を求める", async () => {
    mockEndpoints();
    render(<SWRConfig value={{ provider: () => new Map() }}><SubmitPageClientV2 /></SWRConfig>);
    await userEvent.click(await screen.findByRole("button", { name: "前日を選ぶ" }));
    await selectVehicleAndType("50001");
    await userEvent.click(screen.getByRole("button", { name: "地図で駐車場所を確認" }));
    await userEvent.click(screen.getByRole("button", { name: "地図にピンを置く" }));
    expect(locationMock.locate).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "この場所で確定" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("実際に停めた時刻（必須）"), { target: { value: "20:41" } });
    await userEvent.click(screen.getByRole("button", { name: "この場所で確定" }));
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    await waitFor(() => expect(wasPosted()).toBe(true));
    expect(postedBody()).toMatchObject({ reportDate: "2026-11-23", parking: { at: "2026-11-23T20:41:00+09:00" } });
  });
});

describe("SubmitPageClientV2 — コースを追加", () => {
  beforeEach(() => mockApiFetch.mockReset());

  it("担当の追加候補だけをキーボードで選び、通常シフトと申請を区別して送信する", async () => {
    mockEndpoints({ candidates: [course, { ...course, cycleNo: 2, cycleLabel: "C2" }] });
    render(<SWRConfig value={{ provider: () => new Map() }}><SubmitPageClientV2 /></SWRConfig>);
    const add = await screen.findByRole("button", { name: "コースを追加" });
    add.focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("コースA C2")).toBeInTheDocument();
    expect(screen.queryByText("コースA C1")).not.toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(await screen.findByText("承認待ちの追加")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "コースを追加" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "追加を取り消す" }));
    await userEvent.click(screen.getByRole("button", { name: "コースを追加" }));
    await userEvent.click(await screen.findByText("コースA C2"));
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    await waitFor(() => expect(wasPosted()).toBe(true));
    expect(postedBody().items).toMatchObject([
      { courseId: "c1", cycleNo: 1, request: false },
      { courseId: "c1", cycleNo: 2, request: true },
    ]);
  });

  it("追加候補がゼロでも現在のシフト・送信は残す", async () => {
    mockEndpoints({ candidates: [course] });
    render(<SWRConfig value={{ provider: () => new Map() }}><SubmitPageClientV2 /></SWRConfig>);
    expect(await screen.findByText("コースA")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "コースを追加" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "送信" })).toBeEnabled();
  });
});

describe("SubmitPageClientV2 — 送信後の報酬取得", () => {
  beforeEach(() => mockApiFetch.mockReset());

  function pendingFetch() {
    let resolve!: (value: unknown) => void;
    const promise = new Promise<unknown>((r) => { resolve = r; });
    return { promise, resolve };
  }
  const amount = (todayReward: number) => ({ blocks: [
    { id: "greeting", type: "greeting", title: "日報を送信しました", message: "" },
    { id: "reward", type: "today_reward", todayReward },
  ] });
  const postCount = () => mockApiFetch.mock.calls.filter(([url, init]) => url === "/api/reports/v2" && init?.method === "POST").length;
  const rewardReads = () => mockApiFetch.mock.calls.filter(([url]) => url.startsWith("/api/me/submit-screen?"));

  async function submitFixture(mileage = "50001") {
    await selectVehicleAndType(mileage);
    await userEvent.click(screen.getByRole("button", { name: "地図で駐車場所を確認" }));
    await userEvent.click(screen.getByRole("button", { name: "地図にピンを置く" }));
    await userEvent.click(screen.getByRole("button", { name: "この場所で確定" }));
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
  }

  it("送信開始から同じ文言とバーで進み、取得後だけ実額と完了を表示する", async () => {
    const post = pendingFetch();
    const get = pendingFetch();
    mockEndpoints({ postReport: () => post.promise, postScreen: () => get.promise });
    render(<SWRConfig value={{ provider: () => new Map() }}><SubmitPageClientV2 /></SWRConfig>);
    await submitFixture();
    const bar = screen.getByRole("progressbar", { name: "日報の処理状況" });
    expect(bar).toBeVisible();
    expect(bar).not.toHaveAttribute("aria-valuenow");
    const waitingText = screen.getByRole("status");
    expect(waitingText).toHaveTextContent(/^送信しています$/);
    expect(bar.firstElementChild).toHaveStyle("transform: scaleX(0.25)");
    expect(rewardReads()).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "送信" })).not.toBeInTheDocument();
    expect(screen.queryByText(/¥0/)).not.toBeInTheDocument();

    await act(async () => post.resolve({ parkingSaved: true }));
    expect(screen.getByRole("progressbar", { name: "日報の処理状況" })).toBe(bar);
    expect(screen.getByRole("status")).toBe(waitingText);
    expect(waitingText).toHaveTextContent(/^送信しています$/);
    expect(bar.firstElementChild).toHaveStyle("transform: scaleX(0.75)");
    expect(screen.queryByText(/画面を閉じず|日報は保存済み|報酬を確認しています/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "日報の送信が完了しました！" })).not.toBeInTheDocument();

    await act(async () => get.resolve(amount(12_000)));
    expect(screen.getByText("12,000円")).toBeVisible();
    expect(screen.getByRole("heading", { name: "日報の送信が完了しました！" })).toBeVisible();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.queryByText(/^0円$/)).not.toBeInTheDocument();
    expect(postCount()).toBe(1);
  });

  it("日報の保存に失敗した場合は入力へ戻り、値と送信キーを保持する", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("日報の保存に失敗しました")).mockResolvedValueOnce({ parkingSaved: true });
    mockEndpoints({ postReport: send, postScreen: () => Promise.resolve(amount(12_000)) });
    render(<SWRConfig value={{ provider: () => new Map() }}><SubmitPageClientV2 /></SWRConfig>);
    await submitFixture();
    expect(await screen.findByText("日報の保存に失敗しました")).toBeVisible();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText(/現在:/)).toHaveValue(50001);
    expect(rewardReads()).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "送信" }));
    expect(await screen.findByText("12,000円")).toBeVisible();
    const bodies = mockApiFetch.mock.calls.filter(([url, init]) => url === "/api/reports/v2" && init?.method === "POST")
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toEqual(bodies[1]);
  });

  it("報酬の取得が失敗しても日報は保存済みと明示し、再取得だけで実際の0円を表示する", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(amount(0));
    mockEndpoints({ postScreen: load });
    render(<SWRConfig value={{ provider: () => new Map() }}><SubmitPageClientV2 /></SWRConfig>);
    await submitFixture();
    expect(screen.getByRole("alert")).toHaveTextContent("日報は保存済みですが、報酬の見込みを読み込めませんでした。");
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "日報の送信が完了しました！" })).toBeVisible();
    expect(screen.queryByText("¥0")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "報酬を読み込み直す" }));
    expect(await screen.findByText("¥0")).toBeVisible();
    expect(postCount()).toBe(1);
    expect(rewardReads()).toHaveLength(2);
    expect(rewardReads()[0][0]).toBe(rewardReads()[1][0]);
  });

  it("タイムアウト後の遅延応答が再試行で表示した金額を上書きしない", async () => {
    const first = pendingFetch();
    const second = pendingFetch();
    const load = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    mockEndpoints({ postScreen: load });
    const timers = vi.spyOn(window, "setTimeout");
    try {
      render(<SWRConfig value={{ provider: () => new Map() }}><SubmitPageClientV2 /></SWRConfig>);
      await submitFixture();
      const timeout = timers.mock.calls.find(([, delay]) => delay === 20_000)?.[0];
      expect(timeout).toBeTypeOf("function");
      act(() => { (timeout as () => void)(); });
      expect(screen.getByRole("alert")).toHaveTextContent("日報は保存済み");
      expect(rewardReads()[0][1]?.signal?.aborted).toBe(true);
      await userEvent.click(screen.getByRole("button", { name: "報酬を読み込み直す" }));
      await act(async () => second.resolve(amount(8_000)));
      expect(screen.getByText("8,000円")).toBeVisible();
      await act(async () => first.resolve(amount(12_000)));
      expect(screen.queryByText("12,000円")).not.toBeInTheDocument();
      expect(screen.getByText("8,000円")).toBeVisible();
      expect(postCount()).toBe(1);
    } finally {
      timers.mockRestore();
    }
  });
});
