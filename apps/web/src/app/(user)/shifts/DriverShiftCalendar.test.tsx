import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DriverShiftCalendar } from "./DriverShiftCalendar";
import type { MeShiftsResponse, MeShift } from "@repo/core/types";

afterEach(() => { cleanup(); vi.useRealTimers(); });
const first: MeShift = { shift_date: "2026-12-07", course_name: "豊中", course_full_name: "豊中エリア 集配コース",
  course_color: "#f59e0b", cycle_label: "C1", slot: 1, meeting_time: "07:30:00", end_time: "12:30:00",
  meeting_place: "南側入口", vehicle: { id: "v1", number_prefix: "京都", number_class: "480",
    number_hiragana: "り", number_numeric: "12-34", manufacturer: null, brand: null } };
function open(data?: MeShiftsResponse, error = false) {
  vi.setSystemTime(new Date("2026-12-06T12:00:00+09:00"));
  const retry = vi.fn(), onMonth = vi.fn();
  render(<DriverShiftCalendar month={{ year: 2026, month: 12 }} onMonthChange={onMonth} data={data} loading={false} error={error} onRetry={retry} />);
  return { retry, onMonth };
}

it("日付を押すと便ごとの正式名・時刻・車両が読める", () => {
  const second = { ...first, cycle_label: "C2", slot: 2, meeting_time: "13:00", end_time: "18:00",
    vehicle: { ...first.vehicle!, id: "v2", number_prefix: "大阪", number_numeric: "56-78" } };
  open({ shifts: [second, first], rest_days: [] });
  fireEvent.click(screen.getByRole("button", { name: /2026\/12\/07/ }));
  expect(screen.queryByText("2便")).not.toBeInTheDocument();
  const details = within(screen.getByRole("region", { name: "選択日の予定" }));
  expect(details.getAllByRole("heading", { name: first.course_full_name! })).toHaveLength(2);
  expect(details.getByText("07:30")).toBeInTheDocument();
  expect(details.getByText("13:00")).toBeInTheDocument();
  expect(details.getByRole("img", { name: "京都 480 り 12-34" })).toBeInTheDocument();
  expect(details.getByRole("img", { name: "大阪 480 り 56-78" })).toBeInTheDocument();
});

it("希望休を表示し、休みの取得に失敗した日は休と推定しない", () => {
  open({ shifts: [], rest_days: [{ date: "2026-12-05", kind: "requested" }], rest_days_unavailable: true });
  expect(screen.getByRole("button", { name: /2026\/12\/05/ })).toHaveTextContent("希望休");
  const day = screen.getByRole("button", { name: /2026\/12\/06/ });
  expect(day).toHaveAccessibleName(expect.stringContaining("割当なし"));
  fireEvent.click(day);
  expect(screen.getByRole("alert")).toHaveTextContent("希望休の情報を取得できませんでした");
});

it("取得エラーから再読み込みできる", () => {
  const { retry } = open(undefined, true);
  fireEvent.click(screen.getByRole("button", { name: "再読み込み" }));
  expect(retry).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("group", { name: "日付を選択" })).not.toBeInTheDocument();
});
