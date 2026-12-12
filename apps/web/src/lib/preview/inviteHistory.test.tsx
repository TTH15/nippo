import { useState, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createFixtureStore } from "./fixtureStore";
import { usersPendingFixture } from "../../../../../scripts/previews/fixtures/usersPending";
const m = vi.hoisted(() => ({ resolve: vi.fn(), fetch: vi.fn(), canWrite: true }));
vi.mock("@/lib/api", () => ({ apiFetch: m.fetch, getStoredDriver: () => ({ name: "見本管理者" }) }));
vi.mock("@/lib/capabilities", () => ({ hasCapability: () => m.canWrite }));
vi.mock("@/lib/components/AdminLayout", () => ({ AdminLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("swr", () => ({ default: (key: string) => {
  const [, refresh] = useState(0);
  return { data: m.resolve(key), isLoading: false, mutate: async () => refresh(value => value + 1) };
} }));
import Page from "@/app/(admin)/admin/(resource)/users/pending/page";
let store: ReturnType<typeof createFixtureStore>;
function setup(scenario = "normal") {
  store = createFixtureStore(usersPendingFixture, { scenario, role: "admin" });
  m.resolve.mockImplementation((key: string) => { const result = store.resolve(key); return result.status === "ok" ? result.data : undefined; });
  m.fetch.mockImplementation((key: string, init?: RequestInit) => store.fetch(key, init));
}
beforeEach(() => { m.canWrite = true; setup(); });
afterEach(cleanup);
const openInvites = async () => fireEvent.click(await screen.findByRole("button", { name: "招待リンク" }));
it("有効な招待だけを通常表示し、期限切れ・使用済み・失効済みは履歴で確認する", async () => {
  render(<Page/>);
  await openInvites();
  expect(screen.getByText("有効な招待見本")).toBeInTheDocument();
  expect(screen.queryByText("期限切れの招待見本")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "履歴（3件）" }));
  const history = within(screen.getByRole("list", { name: "招待履歴" }));
  for (const name of ["期限切れの招待見本", "使用済みの招待見本", "失効済みの招待見本"]) expect(history.getByText(name)).toBeInTheDocument();
  expect(history.queryByRole("button")).not.toBeInTheDocument();
});
it("期限切れだけ残る場合も有効な招待へ混ぜず、モーダルの再表示では履歴を閉じる", async () => {
  setup("expired-invites");
  render(<Page/>);
  await openInvites();
  expect(screen.getByText("有効な招待はありません")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "履歴（1件）" }));
  expect(screen.getByText("期限切れの招待見本")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
  await openInvites();
  expect(screen.queryByText("期限切れの招待見本")).not.toBeInTheDocument();
});
it("失効の保存失敗では有効な招待を残し、再試行成功後は履歴へ移す", async () => {
  store.failNextWrite();
  render(<Page/>);
  await openInvites();
  fireEvent.click(screen.getByRole("button", { name: "失効" }));
  await screen.findByRole("alertdialog");
  expect(screen.getByText("有効な招待見本")).toBeInTheDocument();
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "閉じる" }));
  fireEvent.click(screen.getByRole("button", { name: "失効" }));
  await waitFor(() => expect(screen.getByText("有効な招待はありません")).toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "履歴（4件）" }));
  expect(within(screen.getByRole("list", { name: "招待履歴" })).getByText("有効な招待見本")).toBeInTheDocument();
});
it("閲覧専用では履歴だけ確認でき、発行・失効の操作は出ない", async () => {
  m.canWrite = false;
  render(<Page/>);
  await openInvites();
  expect(screen.queryByRole("button", { name: "リンクを発行" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "失効" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "履歴（3件）" }));
  expect(screen.getByText("期限切れの招待見本")).toBeInTheDocument();
});
