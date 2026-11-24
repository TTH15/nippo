import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MePageContent } from "./page";
const mocks = vi.hoisted(() => ({ submit: vi.fn(), bundle: { vehicles: [] as { id: string }[], unlinked: [] as { id: string }[] }, error: undefined as Error | undefined, refresh: vi.fn(), kinds: { kinds: [{ key: "oil_change", label: "オイル交換", vehicleMode: "required", fields: [] }, { key: "expense", label: "経費報告", vehicleMode: "optional", fields: [] }, { key: "other", label: "その他", vehicleMode: "none", fields: [] }] } }));
vi.mock("@/lib/api", () => ({ apiFetch: mocks.submit, clearAuth: vi.fn(), getStoredDriver: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/useApi", () => ({ useApi: (key: string) => ({
  data: key === "me/report-vehicles" ? mocks.bundle : key === "/api/me/report-kinds" ? mocks.kinds : undefined,
  isInitialLoading: false, error: key === "me/report-vehicles" ? mocks.error : undefined, refresh: mocks.refresh,
}) }));
vi.mock("@/lib/components/VehiclePlate", () => ({ VehiclePlate: ({ vehicle }: { vehicle: { id: string } }) => <span>{vehicle.id}</span> }));
describe("諸報告の車両選択", () => {
  beforeEach(() => { mocks.bundle = { vehicles: [], unlinked: [] }; mocks.error = undefined; mocks.refresh.mockClear(); mocks.submit.mockReset().mockResolvedValue({ ok: true }); });
  it("紐付け車がなくても他車を選べる", () => {
    mocks.bundle.unlinked = [{ id: "other-vehicle" }];
    render(<MePageContent forceReport />);
    expect(screen.queryByText(/選択可能な車両がありません/)).toBeNull();
    const vehicle = screen.getByRole("button", { name: "other-vehicle" });
    fireEvent.click(vehicle);
    expect(vehicle.className).toContain("border-slate-900");
  });
  it("両一覧とも空の場合だけ車両なしを表示する", () => {
    render(<MePageContent forceReport />);
    expect(screen.getByText(/選択可能な車両がありません/)).toBeInTheDocument();
  });
  it("取得エラーは空一覧と区別し再取得できる", () => {
    mocks.error = new Error("fetch failed");
    render(<MePageContent forceReport />);
    expect(screen.queryByText(/選択可能な車両がありません/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "再読み込み" }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const assertPayload = (kind: string, id: string | null) => {
    const [path, init] = mocks.submit.mock.lastCall ?? [];
    expect(path).toBe("/api/reports/oil-change");
    expect(JSON.parse(init.body)).toMatchObject({ reportKind: kind, vehicleId: id, answers: {} });
  };

  it("初期は車両なし。必須の報告は選択まで送信しない", () => {
    mocks.bundle.vehicles = [{ id: "vehicle-1" }];
    render(<MePageContent forceReport />);
    expect(screen.getByRole("button", { name: "vehicle-1" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("button", { name: "車両なし" })).toBeNull();
    click("報告を送信する");
    expect(screen.getByText("車両を選択してください")).toBeInTheDocument();
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("任意の報告では前の種別の車両を持ち越さず、車両なしで送信する", async () => {
    mocks.bundle.vehicles = [{ id: "vehicle-1" }];
    render(<MePageContent forceReport />);
    click("vehicle-1");
    click("経費報告");
    expect(screen.getByRole("button", { name: "車両なし" })).toHaveAttribute("aria-pressed", "true");
    click("報告を送信する");
    await screen.findByText("報告を送信しました");
    assertPayload("expense", null);
  });

  it("任意の車両を明示解除でき、成功後の次の報告にも持ち越さない", async () => {
    mocks.bundle.vehicles = [{ id: "vehicle-1" }];
    render(<MePageContent forceReport />);
    click("経費報告");
    click("vehicle-1");
    click("車両なし");
    click("報告を送信する");
    await screen.findByText("報告を送信しました");
    assertPayload("expense", null);
    click("vehicle-1");
    click("報告を送信する");
    await screen.findByText("報告を送信しました");
    assertPayload("expense", "vehicle-1");
    expect(screen.getByRole("button", { name: "車両なし" })).toHaveAttribute("aria-pressed", "true");
  });

  it("車両なしの種別では欄を表示せず、車両を紐付けない", async () => {
    mocks.bundle.vehicles = [{ id: "vehicle-1" }];
    render(<MePageContent forceReport />);
    click("vehicle-1");
    click("その他");
    expect(screen.queryByRole("group", { name: /実施車両/ })).toBeNull();
    click("報告を送信する");
    await screen.findByText("報告を送信しました");
    assertPayload("other", null);
  });

  it("送信中は種別変更を防ぎ、失敗時は修正できるよう選択を保持する", async () => {
    mocks.bundle.vehicles = [{ id: "vehicle-1" }];
    let reject!: (reason: Error) => void;
    mocks.submit.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    render(<MePageContent forceReport />);
    click("経費報告");
    click("vehicle-1");
    click("報告を送信する");
    expect(screen.getByRole("button", { name: "その他" })).toBeDisabled();
    await act(async () => reject(new Error("送信できませんでした")));
    expect(await screen.findByText("送信できませんでした")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "vehicle-1" })).toHaveAttribute("aria-pressed", "true");
    click("報告を送信する");
    await waitFor(() => expect(mocks.submit).toHaveBeenCalledTimes(2));
    await screen.findByText("報告を送信しました");
  });

  it("オイル交換の走行距離確認は同じ車両で再送する", async () => {
    mocks.bundle.vehicles = [{ id: "vehicle-1" }];
    mocks.submit.mockResolvedValueOnce({ needsConfirm: true, message: "距離を確認してください" });
    render(<MePageContent forceReport />);
    click("vehicle-1");
    click("報告を送信する");
    await screen.findByText("距離を確認してください");
    expect(screen.getByRole("button", { name: "経費報告" })).toBeDisabled();
    click("はい、この距離で送信");
    await screen.findByText("報告を送信しました");
    assertPayload("oil_change", "vehicle-1");
    expect(JSON.parse(mocks.submit.mock.lastCall?.[1].body)).toMatchObject({ confirmed: true });
  });
});
