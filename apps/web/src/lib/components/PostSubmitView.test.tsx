import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { PostSubmitView, ReportSubmitWaitView } from "./PostSubmitView";

vi.mock("@/lib/components/CountUp", () => ({
  CountUp: ({ value, prefix }: { value: number; prefix?: string }) => <span>{prefix}{value.toLocaleString("ja-JP")}</span>,
}));

it("報酬の見込み・控除前・1日分のリースと未反映の追加件数を分けて表示する", () => {
  render(<PostSubmitView onClose={() => {}} data={{ blocks: [{
    id: "reward", type: "today_reward", todayReward: 12_000,
    breakdown: { beforeLease: 14_000, dailyLease: 2_000, monthlyLease: false, pendingCourseCount: 1 },
  }] }} />);
  for (const text of ["¥12,000", "リース控除前（税込）", "14,000円", "日額リース（1日分）", "−2,000円", "承認待ちのコース追加 1件は含みません。"])
    expect(screen.getByText(text)).toBeVisible();
  expect(screen.queryByText(/翌朝3時に確定/)).not.toBeInTheDocument();
});

it("月額契約には日額を差し引かず、承認待ち0件を未反映として表示しない", () => {
  render(<PostSubmitView onClose={() => {}} data={{ blocks: [{
    id: "reward", type: "today_reward", todayReward: 14_000,
    breakdown: { beforeLease: 14_000, dailyLease: 0, monthlyLease: true, pendingCourseCount: 0 },
  }] }} />);
  expect(screen.getByText("月額リースは月の報酬から差し引きます。")).toBeVisible();
  expect(screen.getByText("0円")).toBeVisible();
  expect(screen.queryByText(/承認待ちのコース追加/)).not.toBeInTheDocument();
});

it("従来の応答に内訳がない場合も金額を表示する", () => {
  render(<PostSubmitView onClose={() => {}} data={{ blocks: [{ id: "reward", type: "today_reward", todayReward: 0 }] }} />);
  expect(screen.getByText("¥0")).toBeVisible();
  expect(screen.queryByText(/リース控除前/)).not.toBeInTheDocument();
});

it("待機は専用の割合不明バーで、保存完了後は文言のみ切り替える", () => {
  const { rerender } = render(<ReportSubmitWaitView phase="submit" />);
  const bar = screen.getByRole("progressbar", { name: "日報の処理状況" });
  const heading = screen.getByRole("heading", { name: "日報の処理中" });
  const segments = () => [...bar.querySelectorAll("[data-report-stage]")].map(segment => segment.getAttribute("data-report-stage"));
  expect(bar).not.toHaveAttribute("aria-valuenow");
  expect(bar).toHaveAttribute("aria-valuetext", "日報を送信しています");
  expect(segments()).toEqual(["active", "pending"]);
  expect(screen.getByRole("status")).toHaveTextContent("画面を閉じずにお待ちください。");
  expect(screen.queryByText(/日報は保存済み/)).not.toBeInTheDocument();
  rerender(<ReportSubmitWaitView phase="reward" />);
  expect(screen.getByRole("progressbar", { name: "日報の処理状況" })).toBe(bar);
  expect(screen.getByRole("heading", { name: "日報の処理中" })).toBe(heading);
  expect(bar).toHaveAttribute("aria-valuetext", "日報は保存済みです。報酬を確認しています");
  expect(segments()).toEqual(["complete", "active"]);
  expect(screen.getByText(/日報は保存済みです/)).toBeVisible();
  expect(screen.queryByText(/画面を閉じず/)).not.toBeInTheDocument();
});

it("送信済みの結果に完了を明示しつつ、運営文言・報酬非表示とブロック順を保つ", () => {
  render(<PostSubmitView confirmed onClose={vi.fn()} data={{ todayReward: 25_000, blocks: [
    { id: "first", type: "greeting", title: "最初の案内", message: "運営からのメッセージ" },
    { id: "second", type: "greeting", title: "次の案内", message: "" },
  ] }} />);
  expect(screen.getByRole("heading", { name: "日報の送信が完了しました！" })).toBeVisible();
  expect(screen.getByText("最初の案内")).toBeVisible();
  expect(screen.getByText("運営からのメッセージ")).toBeVisible();
  expect(screen.queryByText("¥25,000")).not.toBeInTheDocument();
  expect(screen.getAllByRole("heading").map((heading) => heading.textContent?.trim())).toEqual(["日報の送信が完了しました！", "次の案内"]);
});


it("取得済み実額を読み上げ可能にし、アニメーション中の表示額は読み上げない", () => {
  render(<PostSubmitView onClose={vi.fn()} data={{ blocks: [{ id: "reward", type: "today_reward", todayReward: 12_000 }] }} />);
  expect(screen.getByText("12,000円").closest("[aria-hidden]")).toBeNull();
  expect(screen.getByText("¥12,000").closest("[aria-hidden=true]")).not.toBeNull();
  expect(screen.getByText("¥12,000").closest(".psv-reveal")).not.toBeNull();
});
