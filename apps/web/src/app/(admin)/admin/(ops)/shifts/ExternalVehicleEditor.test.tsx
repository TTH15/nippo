import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ExternalVehicleEditor, type ExternalVehicleFields } from "./ExternalVehicleEditor";

vi.mock("@/lib/useApi", () => ({ useApi: () => ({ data: { companies: ["見本運送"] } }) }));
afterEach(cleanup);

function open(row: ExternalVehicleFields = {}) {
  const save = vi.fn().mockResolvedValue(undefined);
  render(<ExternalVehicleEditor label="豊中 C1" row={row} startEditing disabled={false} onSave={save} />);
  return save;
}
function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function choose(label: string, option: string) {
  fireEvent.click(screen.getByRole("button", { name: label }));
  fireEvent.click(screen.getByRole("button", { name: option }));
}

it("取引先と分割入力したフルナンバーをシフトに保存する", async () => {
  const save = open();
  choose("会社名", "見本運送");
  change("一連番号", "１２３４");
  fireEvent.click(screen.getByText("フルナンバーを入力"));
  choose("地域", "京都");
  change("分類番号", "４８１");
  choose("かな", "り");
  await waitFor(() => expect(save).toHaveBeenCalledWith({
    company: "見本運送", number: "京都 481 り 12-34", expectedCompany: null, expectedNumber: null,
  }));
});

it("任意の会社名と短い番号だけでも保存する", async () => {
  const save = open();
  choose("会社名", "自由入力");
  change("会社名を入力", "未登録の運送会社");
  change("一連番号", "７");
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ number: "7", company: "未登録の運送会社" })));
});

it("既存の自由記述番号は会社名だけの編集で書き換えない", async () => {
  const save = open({ external_vehicle_number: "社内番号A", external_vehicle_company: "旧社名" });
  change("会社名を入力", "新社名");
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ number: "社内番号A", expectedNumber: "社内番号A" })));
});

it("不正な一連番号を受け付けず、フルナンバーの不足を表示する", async () => {
  const save = open();
  change("一連番号", "12345");
  expect(screen.getByLabelText("一連番号")).toHaveValue("");
  expect(screen.getByRole("alert")).toHaveTextContent("数字1〜4桁");
  change("一連番号", "12-34");
  fireEvent.click(screen.getByText("フルナンバーを入力"));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("地域・分類番号・かな"));
  expect(save).not.toHaveBeenCalled();
});

it("保存待ち中も入力でき、次の保存は直前の成功値と比較する", async () => {
  const save = open();
  let release!: () => void;
  save.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
  change("一連番号", "1234");
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  change("一連番号", "5678");
  expect(screen.getByLabelText("一連番号")).toBeEnabled();
  await act(async () => release());
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1][0]).toMatchObject({ number: "56-78", expectedNumber: "12-34" });
  expect(screen.queryByRole("button", { name: "保存" })).not.toBeInTheDocument();
});

it("画面を閉じる直前の入力も送信する", async () => {
  const save = open();
  change("一連番号", "7");
  cleanup();
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ number: "7" })));
});

it("保存失敗は入力を保持し、再試行で保存できる", async () => {
  const save = open();
  save.mockRejectedValueOnce(new Error("通信に失敗しました"));
  change("一連番号", "7");
  await screen.findByText("通信に失敗しました");
  expect(screen.getByLabelText("一連番号")).toHaveValue("7");
  fireEvent.click(screen.getByRole("button", { name: "再試行" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(screen.getByRole("status")).toHaveTextContent("保存済み");
});
