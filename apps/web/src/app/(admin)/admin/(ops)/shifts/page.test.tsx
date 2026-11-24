import { act, cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
vi.mock("@/lib/api", () => import("../../../../../../../../scripts/previews/shifts-services"));
vi.mock("@/lib/useApi", () => import("../../../../../../../../scripts/previews/shifts-services"));
vi.mock("@/lib/capabilities", () => import("../../../../../../../../scripts/previews/shifts-services"));
vi.mock("@/lib/realtime/cellCursors", () => import("../../../../../../../../scripts/previews/shifts-services"));
vi.mock("@/lib/swr", () => import("../../../../../../../../scripts/previews/shifts-services"));
vi.mock("swr", () => import("../../../../../../../../scripts/previews/shifts-services"));
vi.mock("@/server/shiftRequests/diff", () => import("../../../../../../../../scripts/previews/shifts-services"));
vi.mock("@/lib/components/AdminLayout", () => ({ AdminLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/lib/components/VehiclePlate", () => ({
  formatPlateNumeric: (value: string) => value,
  VehiclePlate: ({ vehicle }: { vehicle: { id: string } }) => <span data-testid="vehicle-plate">{vehicle.id}</span>,
}));
import ShiftsPage from "./page";
import { ShiftWorkspaceContext } from "@/lib/shiftMemo/workspace";
import { resetPreviewShifts, setPreviewDuplicateVehicleScenario, setPreviewLeaseScenario, setPreviewMixedVehicleScenario } from "../../../../../../../../scripts/previews/shifts-services";

afterEach(() => { cleanup(); vi.useRealTimers(); });
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); resetPreviewShifts(); vi.setSystemTime(new Date("2026-08-31T12:00:00+09:00")); Element.prototype.scrollIntoView = vi.fn(); });
describe("本番シフトページの表示操作", () => {
  it("契約区分を表示し、月替わり・絞り込み・段分け解除が予定を書き換えず反映される", async () => {
    render(<ShiftsPage />);
    const table = await screen.findByRole("table", { name: "ドライバー別シフト表" });
    expect(within(table).getByRole("columnheader", { name: "月額リース 3人" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "日額リース 5人" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "9月前半を表示" }));
    await waitFor(() => expect(within(table).getByRole("columnheader", { name: "月額リース 4人" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "表示" }));
    const displayPanel = screen.getByRole("dialog", { name: "表示" });
    fireEvent.click(within(displayPanel).getByRole("button", { name: "リース区分で絞り込み" }));
    fireEvent.click(screen.getByRole("button", { name: "月額リース" }));
    expect(within(table).queryByText("田中")).not.toBeInTheDocument();
    expect(within(table).getAllByText("佐藤").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /^全員\s*4$/ })).toBeInTheDocument();
    fireEvent.click(within(displayPanel).getByRole("checkbox", { name: "契約区分でまとめる" }));
    expect(within(table).queryByRole("columnheader", { name: "月額リース 4人" })).not.toBeInTheDocument();
    expect(within(table).getAllByText("月額リース")).toHaveLength(4);
    fireEvent.click(within(displayPanel).getByRole("button", { name: "契約区分" }));
    expect(within(table).queryByText("月額リース")).not.toBeInTheDocument();
    expect(within(table).getAllByTestId("vehicle-plate").length).toBeGreaterThan(0);
  });
  it("取得失敗でリースなしに分類せず、再読込で区分表示へ戻る", async () => {
    setPreviewLeaseScenario("error");
    render(<ShiftsPage />);
    const table = await screen.findByRole("table", { name: "ドライバー別シフト表" });
    fireEvent.click(screen.getByRole("button", { name: "表示" }));
    const displayPanel = screen.getByRole("dialog", { name: "表示" });
    expect(within(displayPanel).getByRole("alert")).toHaveTextContent("契約区分を取得できませんでした");
    expect(within(table).queryByText("リースなし")).not.toBeInTheDocument();
    expect(within(table).getAllByText("佐藤").length).toBeGreaterThan(0);
    expect(within(displayPanel).getByRole("button", { name: "リース区分で絞り込み" })).toBeDisabled();
    fireEvent.click(within(displayPanel).getByRole("button", { name: "再読み込み" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(within(table).getByRole("columnheader", { name: "月額リース 3人" })).toBeInTheDocument();
  });
  it("未設定はリースなし、月額フィルターが0件でも条件を戻せる", async () => {
    render(<ShiftsPage />);
    const table = await screen.findByRole("table", { name: "ドライバー別シフト表" });
    act(() => setPreviewLeaseScenario("empty"));
    expect(within(table).getByRole("columnheader", { name: "リースなし 12人" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "表示" }));
    const displayPanel = screen.getByRole("dialog", { name: "表示" });
    fireEvent.click(within(displayPanel).getByRole("button", { name: "リース区分で絞り込み" }));
    fireEvent.click(screen.getByRole("button", { name: "月額リース" }));
    expect(within(table).getByText(/該当するドライバーはいません/)).toBeInTheDocument();
    fireEvent.click(within(displayPanel).getByRole("button", { name: "リース区分で絞り込み" }));
    fireEvent.click(screen.getByRole("button", { name: "すべての契約" }));
    expect(within(table).getAllByText("佐藤").length).toBeGreaterThan(0);
  });
  it("稼働人数の下に車両の過不足を出し、同じ車両の重複割り当てを赤枠で示す", async () => {
    setPreviewDuplicateVehicleScenario(true);
    render(<ShiftsPage />);
    const table = await screen.findByRole("table", { name: "ドライバー別シフト表" });
    // 架空データ: 車両12台・毎日1人休み・佐藤と田中が同じ車 → 稼働11人でも必要は10台、2台余る（+2・hover と読み上げは全文）
    const balances = table.querySelectorAll('[data-vehicle-balance="2"]');
    expect(balances.length).toBeGreaterThan(0);
    expect(balances[0]).toHaveTextContent("+2");
    expect(balances[0]).toHaveAttribute("title", "車 余り2台");
    const frames = table.querySelectorAll("[data-duplicate-vehicle]");
    expect(frames.length).toBeGreaterThan(0);
    expect(frames[0]).toHaveAttribute("title", "同じ車両を2人以上に割り当てています");
    expect(within(table).getAllByTestId("vehicle-plate").length).toBeGreaterThan(frames.length);
    // 重複を解消すると枠が消え、必要台数が1台増えて余りは1台になる
    setPreviewDuplicateVehicleScenario(false);
    await waitFor(() => expect(table.querySelectorAll("[data-duplicate-vehicle]")).toHaveLength(0));
    expect(table.querySelectorAll('[data-vehicle-balance="1"]').length).toBeGreaterThan(0);
  });

  it("同日の別コースの車両と未設定を隠さず、代表車両をコピーしない", async () => {
    setPreviewMixedVehicleScenario();
    render(<ShiftsPage />);
    const table = await screen.findByRole("table", { name: "ドライバー別シフト表" });
    const details = within(table).getByText("コース別の車両").parentElement!;
    expect(details).toHaveTextContent("大阪 480 り 1201");
    expect(details).toHaveTextContent("大阪 480 り 3269");
    expect(details).toHaveTextContent("車両未設定");
    expect(details.querySelector('[draggable="true"]')).toBeNull();
    const dayRow = details.closest("tr")!;
    expect(within(dayRow).getAllByText("＋").length).toBeGreaterThan(0);
  });

  it("旧密度設定を引き継ぎ、表示パネルで車両・時刻を切り替える", async () => {
    localStorage.setItem("shifts_view_density", "compact");
    render(<ShiftsPage />);
    await screen.findByRole("button", { name: "表示" });
    expect(screen.queryByRole("button", { name: "標準" })).not.toBeInTheDocument();
    const table = screen.getByRole("table", { name: "ドライバー別シフト表" });
    expect(within(table).queryAllByTestId("vehicle-plate")).toHaveLength(0);
    const period = screen.getByRole("group", { name: "表示する年月と期間" });
    expect(within(period).getByRole("button", { name: /年.*月/ })).toBeInTheDocument();
    expect(within(period).getByRole("button", { name: /^前半\s*（1〜15日）$/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "表示" }));
    const options = screen.getByRole("group", { name: "表示する項目" });
    fireEvent.click(within(options).getByRole("button", { name: "車両" }));
    expect(within(table).getAllByTestId("vehicle-plate").length).toBeGreaterThan(0);
    fireEvent.click(within(options).getByRole("button", { name: "集合時刻" }));
    expect(screen.getAllByText("集合 07:30").length).toBeGreaterThan(0);
    fireEvent.click(within(options).getByRole("button", { name: "シフト" }));
    expect(JSON.parse(localStorage.getItem("shifts_display_items")!)).toEqual({ shift: false, vehicle: true, meetingTime: true });
    expect(screen.getByRole("button", { name: /^全員\s*12$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^稼働\s*\d+$/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /^未割当\s*\d+$/ })).toBeInTheDocument();
  });
});


describe("シフト表とメモの入口", () => {
  it("メモの期間を変えてからシフト表へ移っても年月・前後半を引き継ぎ、上部に画面タブを重ねない", async () => {
    const memo = render(<ShiftWorkspaceContext.Provider value="memo"><ShiftsPage /></ShiftWorkspaceContext.Provider>);
    expect(screen.getByRole("heading", {name:"シフトメモ",level:1})).toBeInTheDocument();
    expect(screen.queryByRole("button", {name:"シフト表"})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name:"9月前半を表示"}));
    await waitFor(() => expect(screen.getByRole("button", {name:"2026年9月"})).toBeInTheDocument());
    memo.unmount();
    render(<ShiftsPage />);
    expect(screen.getByRole("heading", {name:"シフト表",level:1})).toBeInTheDocument();
    expect(screen.getByRole("button", {name:"2026年9月"})).toBeInTheDocument();
    expect(screen.getByRole("button", {name:"前半（1〜15日）"})).toHaveAttribute("aria-pressed","true");
  });
});
