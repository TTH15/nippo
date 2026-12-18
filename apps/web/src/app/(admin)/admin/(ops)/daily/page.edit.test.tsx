import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { createFixtureStore } from "@/lib/preview/fixtureStore";
import { dailyFixture } from "../../../../../../../../scripts/previews/fixtures/daily";
const m = vi.hoisted(() => ({ fetch: vi.fn(), resolve: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiFetch: m.fetch, getStoredDriver: () => ({ id: "preview-admin" }) }));
vi.mock("@/lib/useApi", () => ({ useApi: (key: string | null) => ({ data: key ? m.resolve(key) : undefined, isInitialLoading: false, mutate: m.refresh }) }));
vi.mock("@/lib/capabilities", () => ({ hasCapability: () => true }));
vi.mock("@/lib/components/AdminLayout", () => ({ AdminLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("./CourseRequests", () => ({ CourseRequestCards: () => null }));
vi.mock("../misc-reports/others/OtherReportsContent", () => ({ OtherReportsContent: () => null }));
// 遅延読み込みだけを除き、本番モーダル・共通の入力/確認・一覧をそのまま使う。
vi.mock("next/dynamic", () => ({ default: () => EditReportModal }));
import EditReportModal from "./EditReportModal";
import AdminDailyPage from "./page";
let store: ReturnType<typeof createFixtureStore>;
function setup(scenario = "edit-pending") {
  store = createFixtureStore(dailyFixture, { scenario, role: "admin" });
  m.resolve.mockImplementation((key: string) => { const r = store.resolve(key); return r.status === "ok" ? r.data : undefined; });
  m.fetch.mockImplementation((key: string, init?: RequestInit) => store.fetch(key, init));
  m.refresh.mockImplementation(() => { store.invalidate(); return Promise.resolve(); });
  render(<AdminDailyPage />);
}
async function edit() {
  fireEvent.click((await screen.findAllByRole("button", { name: "架空の配送コース C1を編集" }))[0]);
  return screen.findByRole("dialog", { name: "日報の編集" });
}
function change() {
  fireEvent.change(screen.getByRole("spinbutton", { name: "配達" }), { target: { value: "41" } });
  fireEvent.change(screen.getByRole("spinbutton", { name: "戻り" }), { target: { value: "9" } });
}
function choose(label: string) {
  fireEvent.click(screen.getByRole("button", { name: "保存後の状態" }));
  fireEvent.click(screen.getByRole("button", { name: label }));
}
const writes = () => m.fetch.mock.calls.filter(([, init]) => init?.method === "PUT");
afterEach(() => { cleanup(); vi.useRealTimers(); });
beforeEach(() => { vi.setSystemTime(new Date("2026-11-18T03:00:00Z")); vi.clearAllMocks(); Element.prototype.scrollIntoView = vi.fn(); });

it("変更だけでは送信しない。キャンセルと背景の破棄確認を取消して入力を保持し、破棄後の再編集は元の値", async () => {
  setup(); const dialog = await edit(); change();
  expect(m.fetch).not.toHaveBeenCalled();
  expect(screen.getByText("未保存の変更があります")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
  expect(screen.getByRole("dialog", { name: "変更を保存せず閉じますか？" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "編集に戻る" }));
  expect(screen.getByRole("spinbutton", { name: "配達" })).toHaveValue(41);
  fireEvent.click(dialog.parentElement!);
  fireEvent.click(screen.getByRole("button", { name: "変更を破棄して閉じる" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await edit();
  expect(screen.getByRole("spinbutton", { name: "配達" })).toHaveValue(42);
  expect(m.fetch).not.toHaveBeenCalled();
});

it("未変更/元に戻した入力は確認なしで閉じる。保存は最新の数量・文字・チェックをPUTし、承認しない", async () => {
  setup(); await edit(); change();
  fireEvent.change(screen.getByRole("spinbutton", { name: "配達" }), { target: { value: "42" } });
  fireEvent.change(screen.getByRole("spinbutton", { name: "戻り" }), { target: { value: "8" } });
  fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await edit(); change();
  fireEvent.change(screen.getByRole("textbox", { name: "メモ" }), { target: { value: "変更したメモ" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "確認済み" }));
  fireEvent.click(screen.getByRole("button", { name: "変更を保存" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(m.fetch).toHaveBeenCalledTimes(1);
  const body = JSON.parse(writes()[0][1].body);
  expect(body.entries.map((e: { valueNum: number | null; valueText: string | null }) => e.valueNum ?? e.valueText)).toEqual([41, 9, "変更したメモ", "true"]);
  expect(body.expectedSubmittedAt).toBeTruthy();
  await edit();
  expect(screen.getByRole("spinbutton", { name: "配達" })).toHaveValue(41);
});

it("承認選択だけでは送信しない。PUTの後に承認し、両方の完了まで閉じず連打・編集・キャンセルを防ぐ", async () => {
  setup(); const dialog = await edit(); change(); choose("承認する");
  expect(m.fetch).not.toHaveBeenCalled();
  let finishSave!: () => void, finishApprove!: (value: unknown) => void;
  m.fetch.mockImplementationOnce(() => new Promise<void>(resolve => { finishSave = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { finishApprove = resolve; }));
  const save = screen.getByRole("button", { name: "この内容で承認" });
  fireEvent.click(save); fireEvent.click(save); fireEvent.click(dialog.parentElement!);
  expect(screen.getByRole("button", { name: "キャンセル" })).toBeDisabled();
  expect(screen.getByRole("spinbutton", { name: "配達" })).toBeDisabled();
  expect(m.fetch).toHaveBeenCalledTimes(1);
  finishSave();
  await waitFor(() => expect(m.fetch).toHaveBeenCalledTimes(2));
  expect(m.fetch.mock.calls[1][0]).toBe("/api/admin/daily/approve");
  expect(dialog).toBeInTheDocument();
  finishApprove({ warnings: ["架空の承認時の注意"] });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(screen.getByText(/架空の承認時の注意/)).toBeInTheDocument();
});

it("PUT失敗は値を残して再保存でき、失敗時に承認しない", async () => {
  setup(); await edit(); change(); choose("承認する"); store.failNextWrite();
  fireEvent.click(screen.getByRole("button", { name: "この内容で承認" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("保存できませんでした。入力は残っています。");
  expect(screen.getByRole("spinbutton", { name: "配達" })).toHaveValue(41);
  expect(m.fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "この内容で承認" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(writes()).toHaveLength(2);
  expect(m.fetch.mock.calls.at(-1)?.[0]).toBe("/api/admin/daily/approve");
});

it.each([["edit-approval-error", "承認する", "この内容で承認", "承認"], ["edit-rejection-error", "却下する", "保存して却下", "却下"]])("%s: 保存済みを明示し、再試行はステータスだけ送信する", async (scenario, choice, label, action) => {
  setup(scenario); await edit(); change(); choose(choice);
  fireEvent.click(screen.getByRole("button", { name: label }));
  expect(await screen.findByRole("alert")).toHaveTextContent(`変更は保存済みですが、${action}できませんでした`);
  expect(screen.getByRole("spinbutton", { name: "配達" })).toHaveValue(41);
  expect(screen.getByRole("spinbutton", { name: "配達" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: `${action}を再試行` }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(writes()).toHaveLength(1);
  expect(m.fetch).toHaveBeenCalledTimes(3);
});

it("承認失敗後に閉じても破棄と表示せず、再編集は保存済みの値と最新の競合チェック値を使う", async () => {
  setup("edit-approval-error"); await edit(); change(); choose("承認する");
  fireEvent.click(screen.getByRole("button", { name: "この内容で承認" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await edit();
  expect(screen.getByRole("spinbutton", { name: "配達" })).toHaveValue(41);
  fireEvent.click(screen.getByRole("button", { name: "変更を保存" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(JSON.parse(writes()[0][1].body).expectedSubmittedAt).not.toBe(JSON.parse(writes()[1][1].body).expectedSubmittedAt);
});

it("承認済みの日報の修正は再承認するラベルと処理が一致する", async () => {
  setup("edit-approved"); fireEvent.click(screen.getByRole("button", { name: "すべて" })); await edit(); change();
  fireEvent.click(screen.getByRole("button", { name: "この内容で承認" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(m.fetch.mock.calls.map(([url]) => url)).toEqual([expect.stringContaining("/reports/"), "/api/admin/daily/approve"]);
});

it("状態だけの変更も未保存として確認し、再読み込み時の保護を解除する", async () => {
  setup(); await edit(); choose("承認する");
  const unload = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
  fireEvent.click(screen.getByRole("button", { name: "変更を破棄して閉じる" }));
  const cleanUnload = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(cleanUnload);
  expect(cleanUnload.defaultPrevented).toBe(false);
  expect(m.fetch).not.toHaveBeenCalled();
});

it("日付だけの変更も確認対象になり、保存・承認は変更後の日付を使う", async () => {
  setup(); await edit();
  fireEvent.click(screen.getByRole("button", { name: "日付" }));
  // fixtureの当月の日付と異なる1日を選ぶ。
  fireEvent.click(screen.getByRole("button", { name: /2026年11月1日/ }));
  expect(screen.getByText("未保存の変更があります")).toBeInTheDocument();
  choose("承認する");
  fireEvent.click(screen.getByRole("button", { name: "この内容で承認" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  const savedDate = JSON.parse(writes()[0][1].body).report_date;
  expect(savedDate).toMatch(/-01$/);
  expect(JSON.parse(m.fetch.mock.calls.at(-1)![1].body).date).toBe(savedDate);
});

it("追加申請は日報の行に並べ、承認は確認してから申請ごと送る。上の別欄には出さない", async () => {
  setup("course-request");
  expect((await screen.findAllByText("架空の追加コース")).length).toBeGreaterThan(0);
  expect(screen.queryByText("コース・便の追加申請")).toBeNull();
  fireEvent.click(screen.getAllByRole("button", { name: /^承認$/ })[0]);
  expect(m.fetch).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole("button", { name: "承認する" }));
  await waitFor(() => expect(m.fetch).toHaveBeenCalledTimes(1));
  const [path, init] = m.fetch.mock.calls[0];
  expect(path).toBe("/api/admin/daily/approve");
  expect(JSON.parse(init.body)).toMatchObject({ driverId: "driver-0", expectedRevision: "rev-1", requestIds: ["req-1", "req-2"] });
});
