import { act, cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { createFixtureStore } from "./fixtureStore";
import { submitScreenFixture } from "../../../../../scripts/previews/fixtures/submitScreen";
import { blockTitle, driverChoices, rankingName } from "@/lib/submitScreenBuilder";
const m = vi.hoisted(() => ({ resolve: vi.fn(), fetch: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiFetch: m.fetch, getStoredDriver: () => ({ name: "見本管理者" }) }));
vi.mock("@/lib/useApi", () => ({ useApi: (key: string) => ({ data: m.resolve(key), isInitialLoading: false, error: undefined, mutate: m.refresh }) }));
vi.mock("@/lib/capabilities", () => ({ hasCapability: () => true }));
vi.mock("@/lib/components/AdminLayout", () => ({ AdminLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
import Builder from "@/app/(admin)/admin/(events)/submit-screen/page";
const makeStore = () => createFixtureStore(submitScreenFixture, { scenario: "normal", role: "admin" });
let store: ReturnType<typeof makeStore>;
beforeEach(() => {
  store = makeStore();
  m.resolve.mockImplementation((key: string) => { const result = store.resolve(key); return result.status === "ok" ? result.data : undefined; });
  m.fetch.mockImplementation((key: string, init?: RequestInit) => store.fetch(key, init));
  m.refresh.mockResolvedValue(undefined);
});
afterEach(cleanup);

it("同名でもIDが違う候補を保ち、氏名・No.・稼働終了を区別する", () => {
  const rows = [{ id: "a", name: "内海 健太", display_name: "内海", list_no: 3 }, { id: "b", name: "内海 彩", display_name: "内海", list_no: 4 }];
  const result = driverChoices([...rows, rows[0]]);
  expect(result).toHaveLength(2);
  expect(result.map(d => d.label)).toEqual(["内海 健太", "内海 彩"]);
  expect(result.map(d => d.detail)).toEqual(["No.3", "No.4"]);
  const same = [{ ...rows[0], name: "前原 翔", list_no: 5 }, { ...rows[1], name: "前原 翔", list_no: 16 }];
  expect(same.map(d => rankingName(d, same))).toEqual(["前原 翔（No.5）", "前原 翔（No.16）"]);
  expect(blockTitle({ id: "r", type: "personal_ranking", label: "宅急便", enabled: true, metricFields: [], carrierIds: [], targetDriverIds: [] })).toBe("宅急便");
});

it("共通ハンドルで並べ替え、移動先を示し、保存した順序を保持する", async () => {
  render(<Builder/>);
  const list = await screen.findByRole("list", { name: "送信後画面の表示順" });
  const handle = within(list).getByRole("button", { name: "宅急便を並べ替え" });
  fireEvent.keyDown(handle, { key: " " });
  fireEvent.keyDown(handle, { key: "Home" });
  expect(screen.getByText(/宅急便 → 1番目（先頭）/)).toBeInTheDocument();
  fireEvent.keyDown(handle, { key: " " });
  expect(within(list).getAllByRole("heading")[0]).toHaveTextContent("1. 宅急便");
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(m.fetch).toHaveBeenCalled());
  const result = store.resolve("/api/admin/submit-screen");
  expect(result.status === "ok" && (result.data as { config: { blocks: { id: string }[] } }).config.blocks[0].id).toBe("rank-parcel");
});

it("同じ姓の候補を検索でき、選択済みの稼働終了者を勝手に外さない", async () => {
  render(<Builder/>);
  fireEvent.click(await screen.findByRole("button", { name: "ネコポスの設定" }));
  const picker = within(screen.getByRole("region", { name: "対象ドライバー" }));
  expect(picker.queryByRole("searchbox")).not.toBeInTheDocument();
  fireEvent.click(picker.getByRole("button", { name: "対象ドライバーを変更" }));
  const selectedEnded = picker.getAllByRole("checkbox", { name: /^前原 / });
  expect(selectedEnded).toHaveLength(2);
  expect(selectedEnded.every(input => (input as HTMLInputElement).checked)).toBe(true);
  expect(picker.getByText("No.16 · 稼働終了")).toBeInTheDocument();
  fireEvent.change(picker.getByRole("searchbox"), { target: { value: "内海" } });
  expect(picker.getAllByRole("checkbox", { name: /^内海 / })).toHaveLength(2);
  expect(picker.getByText("内海 健太")).toBeInTheDocument();
  expect(picker.getByText("内海 彩")).toBeInTheDocument();
});

it("保存失敗時に編集を残し、再保存できる", async () => {
  store.failNextWrite();
  render(<Builder/>);
  fireEvent.click(await screen.findByRole("button", { name: "宅急便の設定" }));
  const title = screen.getByRole("textbox", { name: "表示名" });
  fireEvent.change(title, { target: { value: "宅急便の完了個数" } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await screen.findByText("保存に失敗しました");
  expect(title).toHaveValue("宅急便の完了個数");
  fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(screen.queryByText("未保存", { exact: true })).not.toBeInTheDocument());
});

it("ランキング対象の追加はDB保存失敗後も残り、再保存して取得し直せる", async () => {
  store = createFixtureStore(submitScreenFixture, { scenario: "save-error", role: "admin" });
  render(<Builder/>);
  fireEvent.click(await screen.findByRole("button", { name: "宅急便の設定" }));
  const picker = within(screen.getByRole("region", { name: "対象ドライバー" }));
  fireEvent.click(picker.getByRole("button", { name: "対象ドライバーを変更" }));
  fireEvent.click(picker.getByRole("checkbox", { name: /^吉田 拓海/ }));
  const savedTargets = () => {
    const result = store.resolve("/api/admin/submit-screen");
    if (result.status !== "ok") throw new Error("Fixture could not be read");
    return (result.data as { config: { blocks: { id: string; targetDriverIds?: string[] }[] } }).config.blocks.find(b => b.id === "rank-parcel")?.targetDriverIds;
  };
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await screen.findByText("保存できませんでした。もう一度保存してください。");
  expect(picker.getByRole("checkbox", { name: /^吉田 拓海/ })).toBeChecked();
  expect(savedTargets()).toEqual(["sample-a", "sample-c"]);
  expect(screen.getByText("未保存", { exact: true })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(screen.queryByText("未保存", { exact: true })).not.toBeInTheDocument());
  expect(savedTargets()).toEqual(["sample-a", "sample-c", "sample-g"]);
});

it("保存通信中の追加編集を古い保存応答で巻き戻さない", async () => {
  let finish!: () => Promise<void>;
  m.fetch.mockImplementationOnce((key: string, init?: RequestInit) => new Promise(resolve => {
    finish = async () => resolve(await store.fetch(key, init));
  }));
  render(<Builder/>);
  fireEvent.click(await screen.findByRole("button", { name: "宅急便の設定" }));
  const title = screen.getByRole("textbox", { name: "表示名" });
  fireEvent.change(title, { target: { value: "保存する名前" } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  fireEvent.change(title, { target: { value: "通信中の追加編集" } });
  await act(async () => { await finish(); });
  expect(title).toHaveValue("通信中の追加編集");
  expect(screen.getByText("未保存", { exact: true })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(screen.queryByText("未保存", { exact: true })).not.toBeInTheDocument());
  const result = store.resolve("/api/admin/submit-screen");
  expect(result.status === "ok" && (result.data as { config: { blocks: { id: string; label?: string }[] } }).config.blocks.find(b => b.id === "rank-parcel")?.label).toBe("通信中の追加編集");
});

it("却下済みが古い取得結果に残っていても候補と画面見本に出さず、保存済みの対象IDは維持する", async () => {
  const active = { id: "active", name: "見本 申請者", display_name: null, status: "active", list_no: 4 };
  const rejected = { ...active, id: "rejected", status: "rejected", list_no: null };
  expect(driverChoices([active, rejected]).map(d => d.id)).toEqual(["active"]);
  const read = m.resolve.getMockImplementation()!;
  const cache = new WeakMap<object, unknown>();
  m.resolve.mockImplementation((key: string) => {
    const data = read(key);
    if (!data) return data;
    if (!cache.has(data)) cache.set(data, { ...data, drivers: [{ ...rejected, name: "却下の見本" }, ...data.drivers],
      config: { ...data.config, blocks: data.config.blocks.map((block: { id: string; targetDriverIds?: string[] }) => block.id === "rank-post" ? { ...block, targetDriverIds: Array.from(new Set([...block.targetDriverIds!, "rejected"])) } : block) } });
    return cache.get(data);
  });
  render(<Builder/>);
  fireEvent.click(await screen.findByRole("button", { name: "ネコポスの設定" }));
  fireEvent.click(screen.getByRole("button", { name: "対象ドライバーを変更" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "稼働終了も表示" }));
  expect(screen.queryByRole("checkbox", { name: /^却下の見本/ })).not.toBeInTheDocument();
  expect(screen.queryByText("却下の見本")).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "表示名" }), { target: { value: "確認用" } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(screen.queryByText("未保存", { exact: true })).not.toBeInTheDocument());
  const result = store.resolve("/api/admin/submit-screen");
  expect(result.status === "ok" && (result.data as { config: { blocks: { id: string; targetDriverIds?: string[] }[] } }).config.blocks.find(b => b.id === "rank-post")?.targetDriverIds).toEqual(["sample-b", "sample-e", "sample-f", "rejected"]);
});
