import { act, cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { ShiftExportData } from "@/lib/shiftExport/data";
const m = vi.hoisted(() => ({ resolve: vi.fn(), fetch: vi.fn(), refresh: vi.fn(), exportData: null as ShiftExportData | null }));
vi.mock("@/lib/api", () => ({ apiFetch: m.fetch, getStoredDriver: () => ({ id: "preview-admin", name: "サンプル管理者" }) }));
vi.mock("@/lib/useApi", () => ({ useApi: (key: string | null) => ({ data: key ? m.resolve(key) : undefined, isInitialLoading: false, isLoading: false, mutate: m.refresh, refresh: m.refresh }) }));
vi.mock("@/lib/capabilities", () => ({ hasCapability: (cap: string) => ["can_manage_shifts", "can_dispatch", "can_manage_vehicles", "can_manage_members", "can_edit_reports"].includes(cap) }));
vi.mock("@/lib/realtime/cellCursors", () => import("../../../../../../../../scripts/previews/shifts-services"));
vi.mock("@/lib/swr", () => import("../../../../../../../../scripts/previews/shifts-services"));
vi.mock("swr", () => ({ preload: vi.fn(), mutate: vi.fn() }));
vi.mock("@/server/shiftRequests/diff", () => ({ summarizeHistory: () => [] }));
vi.mock("@/lib/components/AdminLayout", () => ({ AdminLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
// 画像化は省略するが、本番ページから出力へ渡る配置・未割当のデータを検査する。
vi.mock("./ShiftExportDialog", () => ({ ShiftExportDialog: ({ data }: { data: ShiftExportData }) => { m.exportData = data; return <div data-testid="export-preview" />; } }));
import ShiftsPage from "./page";
import { createFixtureStore } from "@/lib/preview/fixtureStore";
import { shiftsFixture } from "../../../../../../../../scripts/previews/fixtures/shifts";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
beforeEach(() => {
  localStorage.clear();
  vi.setSystemTime(new Date("2026-08-12T12:00:00+09:00"));
  Element.prototype.scrollIntoView = vi.fn();
  m.exportData = null;
  const store = createFixtureStore(shiftsFixture, { scenario: "period-roster", role: "admin" });
  m.resolve.mockImplementation((key: string) => { const r = store.resolve(key); return r.status === "ok" ? r.data : undefined; });
  m.fetch.mockImplementation((key: string, init?: RequestInit) => store.fetch(key, init));
  m.refresh.mockResolvedValue(undefined);
});

it("終了者の無効C1・廃止コースを表と出力に残し、未割当へ誤分類しない", async () => {
  render(<ShiftsPage />);
  const table = await screen.findByRole("table", { name: "ドライバー別シフト表" });
  const endedRow = within(table).getByText("鈴木").closest("tr")!;
  expect(within(endedRow).getAllByText("過去コース")).toHaveLength(15);
  expect(within(endedRow).getAllByText("C1")).toHaveLength(15);
  expect(within(table).queryByText("佐藤")).not.toBeInTheDocument();
  const unassignedRow = within(table).getByText("未割当", { exact: true }).closest("tr")!;
  expect(unassignedRow).not.toHaveTextContent("鈴木");
  fireEvent.click(screen.getByRole("button", { name: "シフトを画像保存・エクスポート" }));
  fireEvent.click(screen.getByRole("button", { name: "シフト表の画像" }));
  await screen.findByTestId("export-preview");
  const ended = m.exportData!.rows.find(r => r.name === "鈴木")!;
  expect(ended.cells[0]).toMatchObject({ kind: "courses", courses: [{ label: "過去コース C1" }] });
  expect(m.exportData!.unassigned.every(names => !names.includes("鈴木"))).toBe(true);
});

it("表示で過去便を保持しても、追加候補へ無効C1を増やさない", async () => {
  render(<ShiftsPage />);
  const table = await screen.findByRole("table", { name: "ドライバー別シフト表" });
  const row = within(table).getByText("田中").closest("tr")!;
  fireEvent.click(within(row).getAllByRole("button", { name: "＋" })[0]);
  fireEvent.click(screen.getByRole("button", { name: "シフトを修正" }));
  expect(screen.getByText(/修正後に日報の再承認が必要/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "承認を解除して修正を開始" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "承認を解除して修正を開始" })).not.toBeInTheDocument());
  fireEvent.click(within(row).getAllByRole("button", { name: "＋" })[0]);
  await screen.findByRole("button", { name: "＋C2" });
  expect(screen.getByRole("button", { name: "＋C2" }).parentElement).toHaveTextContent("過去コース");
  expect(screen.queryByRole("button", { name: "＋C1" })).not.toBeInTheDocument();
});

it.each(["normal", "conflict"])("配車の応答待ちに次の操作が入る場合 (%s)", async scenario => {
  const store = createFixtureStore(shiftsFixture, { scenario, role: "admin" });
  m.resolve.mockImplementation((key: string) => {
    const result = store.resolve(key);
    return result.status === "ok" ? result.data : undefined;
  });
  let release!: () => void;
  const firstResponse = new Promise<void>(resolve => { release = resolve; });
  const writes: { expectedVehicleId: string | null; usesExternalVehicle: boolean }[] = [];
  m.fetch.mockImplementation(async (key: string, init?: RequestInit) => {
    if (key === "/api/admin/shifts/vehicle") {
      writes.push(JSON.parse(String(init?.body)));
      if (writes.length === 1) await firstResponse;
    }
    return store.fetch(key, init);
  });
  render(<ShiftsPage />);
  const table = await screen.findByRole("table", { name: "ドライバー別シフト表" });
  const row = within(table).getByText("高橋").closest("tr")!;
  fireEvent.click(within(row).getAllByRole("button")[13]);
  fireEvent.click(await screen.findByRole("button", { name: "車両なし" }));
  fireEvent.click(screen.getByRole("button", { name: "他社車両" }));
  expect(writes).toHaveLength(1);
  expect(writes[0].expectedVehicleId).toBeTruthy();
  release();
  if (scenario === "conflict") {
    await screen.findByText("別の変更が保存されています");
    expect(writes).toHaveLength(1);
  } else {
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toMatchObject({ expectedVehicleId: null, usesExternalVehicle: true });
    await waitFor(() => expect(within(within(row).getAllByRole("button")[13]).getByRole("img", { name: "他社車両" })).toBeInTheDocument());
    expect(screen.queryByText("別の変更が保存されています")).not.toBeInTheDocument();
  }
});

it("C2を外して戻した直後の配車は、コースの車両引き継ぎより後に保存する", async () => {
  const store = createFixtureStore(shiftsFixture, { scenario: "normal", role: "admin" });
  m.resolve.mockImplementation((key: string) => {
    const result = store.resolve(key);
    return result.status === "ok" ? result.data : undefined;
  });
  let release!: () => void;
  const firstResponse = new Promise<void>(resolve => { release = resolve; });
  const cycleWrites: { key: string; driverId?: string | null; vehicleId?: string | null; expectedVehicleId?: string | null }[] = [];
  m.fetch.mockImplementation(async (key: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (body.cycleNo === 2) {
      cycleWrites.push({ key, ...body });
      if (cycleWrites.length === 1) await firstResponse;
    }
    return store.fetch(key, init);
  });
  render(<ShiftsPage />);
  const table = await screen.findByRole("table", { name: "ドライバー別シフト表" });
  const row = within(table).getByText("鈴木").closest("tr")!;
  fireEvent.click(within(row).getAllByRole("button")[13]);
  fireEvent.click(await screen.findByTitle("C2を外す"));
  fireEvent.click(await screen.findByRole("button", { name: "＋C2" }));
  fireEvent.click(screen.getByRole("button", { name: "車両なし" }));
  expect(cycleWrites).toHaveLength(1);
  release();
  await waitFor(() => expect(cycleWrites).toHaveLength(4));
  expect(cycleWrites.map(w => w.key)).toEqual([
    "/api/admin/shifts", "/api/admin/shifts", "/api/admin/shifts/vehicle", "/api/admin/shifts/vehicle",
  ]);
  expect(cycleWrites[2].vehicleId).toBeTruthy();
  expect(cycleWrites[3]).toMatchObject({ vehicleId: null, expectedVehicleId: cycleWrites[2].vehicleId });
  expect(screen.queryByText("別の変更が保存されています")).not.toBeInTheDocument();
});

it("週・月・カスタムの切り替えが本番シフト表の取得期間に反映される", async () => {
  const requested: string[] = [];
  const original = m.resolve.getMockImplementation()!;
  m.resolve.mockImplementation((key: string) => { requested.push(key); return original(key); });
  render(<ShiftsPage />);
  fireEvent.click(screen.getByRole("button", { name: "週" }));
  await waitFor(() => expect(requested.some(key => /shifts\?start=2026-08-12&end=2026-08-18$/.test(key))).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: "月" }));
  await waitFor(() => expect(requested.some(key => /shifts\?start=2026-08-01&end=2026-08-31$/.test(key))).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: "カスタム" }));
  expect(screen.getByRole("button", { name: /期間を編集/ })).toBeInTheDocument();
});

it("先頭コースが未設定でも1日の共通車両を表示・出力し、コース追加時に引き継ぐ", async () => {
  const store = createFixtureStore(shiftsFixture, { scenario: "day-vehicle", role: "admin" });
  m.resolve.mockImplementation((key: string) => {
    const result = store.resolve(key);
    return result.status === "ok" ? result.data : undefined;
  });
  const writes: { key: string; vehicleId?: string | null }[] = [];
  m.fetch.mockImplementation(async (key: string, init?: RequestInit) => {
    writes.push({ key, ...JSON.parse(String(init?.body ?? "{}")) });
    return store.fetch(key, init);
  });
  render(<ShiftsPage />);
  const table = await screen.findByRole("table", { name: "ドライバー別シフト表" });
  const row = within(table).getByText("鈴木").closest("tr")!;
  // 8月13日は先頭の物集女Rが未設定、③にだけ車両が保存されている。
  const cell = within(row).getAllByRole("button")[12];
  expect(cell).not.toHaveTextContent("車両なし");
  fireEvent.click(screen.getByRole("button", { name: "シフトを画像保存・エクスポート" }));
  fireEvent.click(screen.getByRole("button", { name: "シフト表の画像" }));
  const exported = m.exportData!.rows.find(r => r.name === "鈴木")!.cells[12];
  expect(exported).toMatchObject({ kind: "courses", courses: [
    { label: "物集女R", vehicle: { kind: "fleet", plate: { id: "00000000-0000-4000-8000-000000000201" } } },
    { label: "③", vehicle: { kind: "fleet", plate: { id: "00000000-0000-4000-8000-000000000201" } } },
  ] });
  fireEvent.click(cell);
  fireEvent.click((await screen.findAllByTitle("このコースを外す"))[0]);
  fireEvent.click(await screen.findByTitle("物集女Rを追加"));
  await waitFor(() => expect(writes.some(w => w.key === "/api/admin/shifts/vehicle" && w.vehicleId === "00000000-0000-4000-8000-000000000201")).toBe(true));
});

it.each([false, true])("車両を保存していたコースの解除は、残るコースへの引き継ぎ成功後だけ保存する（失敗=%s）", async fails => {
  const store = createFixtureStore(shiftsFixture, { scenario: "day-vehicle", role: "admin" });
  m.resolve.mockImplementation((key: string) => {
    const result = store.resolve(key);
    return result.status === "ok" ? result.data : undefined;
  });
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const writes: { key: string; courseId?: string; vehicleId?: string | null; driverId?: string | null }[] = [];
  m.fetch.mockImplementation(async (key: string, init?: RequestInit) => {
    if (key.startsWith("/api/admin/shifts")) writes.push({ key, ...JSON.parse(String(init?.body ?? "{}")) });
    if (key === "/api/admin/shifts/vehicle") {
      await pending;
      if (fails) throw new Error("offline");
    }
    return store.fetch(key, init);
  });
  render(<ShiftsPage />);
  const table = await screen.findByRole("table", { name: "ドライバー別シフト表" });
  const row = within(table).getByText("鈴木").closest("tr")!;
  fireEvent.click(within(row).getAllByRole("button")[12]);
  fireEvent.click((await screen.findAllByTitle("このコースを外す"))[1]);
  expect(writes).toEqual([expect.objectContaining({ key: "/api/admin/shifts/vehicle", courseId: "00000000-0000-4000-8000-000000000101", vehicleId: "00000000-0000-4000-8000-000000000201" })]);
  await act(async () => { release(); });
  if (fails) {
    expect(writes).toHaveLength(1);
    expect(screen.getByText("自動保存に失敗しました")).toBeInTheDocument();
  } else {
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toMatchObject({ key: "/api/admin/shifts", courseId: "00000000-0000-4000-8000-000000000102", driverId: null });
    expect(screen.queryByText("自動保存に失敗しました")).not.toBeInTheDocument();
  }
});

it("スマホの初回は選択日のみ取得し、非表示のPC表を作らない", async () => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  m.resolve.mockClear();
  const { preload } = await import("swr");
  vi.mocked(preload).mockClear();
  render(<ShiftsPage />);
  await screen.findByRole("button", { name: "表示する日付" });
  expect(screen.queryByRole("table", { name: "ドライバー別シフト表" })).not.toBeInTheDocument();
  const keys = () => m.resolve.mock.calls.map(([key]) => String(key)).filter(key => key.startsWith("/api/admin/shifts?"));
  expect(new Set(keys())).toEqual(new Set(["/api/admin/shifts?start=2026-08-12&end=2026-08-12"]));
  expect(preload).not.toHaveBeenCalled();
  await waitFor(() => expect(preload).toHaveBeenCalled(), { timeout: 2000 });
  const prefetched = vi.mocked(preload).mock.calls.map(([key]) => String(key));
  expect(prefetched).toContain("/api/admin/shifts?start=2026-08-11&end=2026-08-11");
  expect(prefetched).toContain("/api/admin/shifts?start=2026-08-13&end=2026-08-13");
  expect(prefetched.every(key => new URLSearchParams(key.split("?")[1]).get("start") === new URLSearchParams(key.split("?")[1]).get("end"))).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "次の日" }));
  await waitFor(() => expect(keys()).toContain("/api/admin/shifts?start=2026-08-13&end=2026-08-13"));
  expect(screen.getByRole("button", { name: "表示する日付" })).toHaveTextContent("2026/8/13");
});

it("スマホでも期間出力を開く時だけ半月分を取得し、必要な期間全体を出力へ渡す", async () => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  m.resolve.mockClear();
  render(<ShiftsPage />);
  await screen.findByRole("button", { name: "表示する日付" });
  fireEvent.click(screen.getByRole("button", { name: "シフトを画像保存・エクスポート" }));
  fireEvent.click(screen.getByRole("button", { name: "シフト表の画像" }));
  await screen.findByTestId("export-preview");
  expect(m.exportData!.days).toHaveLength(15);
  expect(m.exportData!.days[0].iso).toBe("2026-08-01");
  expect(m.exportData!.rows.every(row => row.cells.length === 15)).toBe(true);
  expect(m.resolve.mock.calls.map(([key]) => key)).toContain("/api/admin/shifts?start=2026-08-01&end=2026-08-15");
});

it("単日の後に期間を開いてもプレビューが同じ日を二重生成せず、保存を保持する", async () => {
  const store = createFixtureStore(shiftsFixture, { scenario: "large", role: "admin" });
  type Result = { shifts: { id: string; vehicle_id: string | null; shift_date: string; course_id: string; cycle_no: number; slot: number }[] };
  const resolve = (start: string, end: string) => {
    const r = store.resolve(`/api/admin/shifts?start=${start}&end=${end}`);
    if (r.status !== "ok") throw new Error("fixture load failed");
    return r.data as Result;
  };
  const day = resolve("2026-08-12", "2026-08-12");
  const row = day.shifts[0];
  await store.fetch("/api/admin/shifts/vehicle", { method: "POST", body: JSON.stringify({ shiftDate: row.shift_date, courseId: row.course_id, cycleNo: row.cycle_no, slot: row.slot, vehicleId: null }) });
  const period = resolve("2026-08-01", "2026-08-15");
  expect(new Set(period.shifts.map(s => s.id)).size).toBe(period.shifts.length);
  expect(new Set(period.shifts.map(s => s.shift_date)).size).toBe(15);
  expect(period.shifts.find(s => s.id === row.id)?.vehicle_id).toBeNull();
  // 同じ開始日で範囲を広げても、まだない日だけ補う。
  expect(new Set(resolve("2026-08-01", "2026-08-31").shifts.map(s => s.shift_date)).size).toBe(31);
});
