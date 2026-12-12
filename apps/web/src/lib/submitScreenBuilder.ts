import type { SubmitBlock } from "@/lib/submitScreenBlocks";
import { getDisplayName } from "@/lib/displayName";

export type DriverCandidate = { id: string; name: string; display_name: string | null; list_no?: number | null; status?: string };
export const BLOCK_LABEL = {
  greeting: "あいさつ", today_reward: "今日の報酬", event_points: "イベント・チームポイント",
  personal_count: "個人の個数", personal_ranking: "個人ランキング",
};
export function blockTitle(block: SubmitBlock) {
  return "label" in block && block.label.trim() ? block.label.trim() : BLOCK_LABEL[block.type];
}
export function driverChoices(drivers: DriverCandidate[]) {
  // 同じ名前でも別の登録を勝手に統合しない。APIから同じIDが重複した場合だけ除く。
  return [...new Map(drivers.map(driver => [driver.id, driver])).values()].filter(driver => driver.status !== "rejected").map(driver => ({
    ...driver,
    label: driver.name.trim() || getDisplayName(driver) || "名前未設定",
    detail: [getDisplayName(driver) && driver.name && !driver.name.includes(getDisplayName(driver)) ? `表示名 ${getDisplayName(driver)}` : "",
      driver.list_no != null ? `No.${driver.list_no}` : "", driver.status === "inactive" ? "稼働終了" : ""].filter(Boolean).join(" · "),
  }));
}

export function rankingName(driver: DriverCandidate, drivers: DriverCandidate[]) {
  const sameName = drivers.filter(item => item.name === driver.name);
  if (sameName.length < 2) return driver.name;
  const detail = driver.list_no != null ? `No.${driver.list_no}` : `登録${sameName.findIndex(item => item.id === driver.id) + 1}`;
  return `${driver.name}（${detail}）`;
}
