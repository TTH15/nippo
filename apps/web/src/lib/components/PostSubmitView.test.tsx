import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { PostSubmitView } from "./PostSubmitView";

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
