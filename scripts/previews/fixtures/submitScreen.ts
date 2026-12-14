import type { PreviewFixture } from "@/lib/preview/fixtureStore";
import type { SubmitBlock } from "@/lib/submitScreenBlocks";
import type { DriverCandidate } from "@/lib/submitScreenBuilder";

const drivers: DriverCandidate[] = [
  { id: "sample-a", name: "佐藤 翔太", display_name: "佐藤", list_no: 1, status: "active" },
  { id: "sample-b", name: "田中 美咲", display_name: "田中", list_no: 2, status: "active" },
  { id: "sample-c", name: "内海 健太", display_name: "内海", list_no: 3, status: "active" },
  { id: "sample-d", name: "内海 彩", display_name: "内海", list_no: 4, status: "active" },
  { id: "sample-e", name: "前原 翔", display_name: "前原", list_no: 5, status: "active" },
  { id: "sample-f", name: "前原 翔", display_name: "前原", list_no: 16, status: "inactive" },
  { id: "sample-g", name: "吉田 拓海", display_name: "吉田", list_no: 7, status: "active" },
  { id: "sample-rejected", name: "前原 翔", display_name: null, list_no: null, status: "rejected" },
  { id: "sample-h", name: "渡辺 悠斗", display_name: "渡辺", list_no: 8, status: "active" },
];
const rank = (id: string, label: string, unitId: string, targetDriverIds: string[]): SubmitBlock => ({
  id, label, type: "personal_ranking", enabled: true, metricFields: [{ unitId, fieldKey: "completed" }], carrierIds: ["carrier-yamato"], targetDriverIds,
});
function createData(scenario: string) {
  const blocks: SubmitBlock[] = [
    { id: "greeting", type: "greeting", enabled: true, title: "お疲れさまでした！", message: "" },
    { id: "reward", type: "today_reward", enabled: true },
    { id: "event", type: "event_points", enabled: true, source: "auto", eventId: null, showRanking: false },
    rank("rank-parcel", "宅急便", "unit-parcel", ["sample-a", "sample-c"]),
    rank("rank-post", "ネコポス", "unit-post", ["sample-b", "sample-e", "sample-f"]),
  ];
  return {
    saveAttempts: 0,
    config: { thanksTitle: "お疲れさまでした！", thanksMessage: "", rankingSource: "auto", linkedEventId: null,
      metricLabel: "完了個数", metricFields: [], targetDriverIds: [], teamRankingVisibleToDrivers: false,
      blocks: scenario === "empty" ? [] : scenario === "large" ? blocks.map(block => block.type === "personal_ranking" ? { ...block, targetDriverIds: [] } : block) : blocks,
      formNotice: { enabled: false, message: "", startDate: null, endDate: null } },
    drivers: scenario === "empty" ? [] : scenario === "large" ? Array.from({ length: 80 }, (_, index) => ({
      id: `sample-large-${index}`, name: `見本 配送${index + 1}`, display_name: index % 3 ? `配送${index + 1}` : "見本", list_no: index + 1, status: "active",
    })) : drivers,
    carriers: [
      { id: "carrier-yamato", name: "ヤマト", units: [
        { id: "unit-parcel", name: "宅急便", code: "parcel", fields: [{ id: "parcel-completed", field_key: "completed", label: "完了個数", group_label: null }, { id: "parcel-back", field_key: "back", label: "持戻個数", group_label: null }] },
        { id: "unit-post", name: "ネコポス", code: "post", fields: [{ id: "post-completed", field_key: "completed", label: "完了個数", group_label: null }] },
      ] },
      { id: "carrier-amazon", name: "Amazon", units: [{ id: "unit-amazon", name: "Amazon配送", code: "amazon", fields: [{ id: "amazon-completed", field_key: "completed", label: "完了個数", group_label: null }] }] },
    ],
    events: [{ id: "sample-event", name: "12月の配送チャレンジ", status: "active", starts_on: "2026-12-01", ends_on: "2026-12-31" }],
  };
}
export const submitScreenFixture: PreviewFixture<ReturnType<typeof createData>> = {
  id: "submit-screen", title: "送信後画面の設定", pathname: "/admin/submit-screen",
  scenarios: { normal: { label: "通常", description: "ドラッグ並べ替え・2つのランキング・同名の候補" },
    empty: { label: "未設定", description: "ブロックを追加して組み立てる" },
    large: { label: "多数の候補", description: "80人の候補を検索する" },
    "save-error": { label: "保存失敗と再試行", description: "最初の保存だけ失敗し、編集を残して再保存する" } },
  createState: ({ scenario }) => createData(scenario),
  read(state, { path }) { if (path === "/api/admin/submit-screen") return structuredClone({ ...state, drivers: state.drivers.filter(d => d.status !== "rejected") }); return undefined; },
  write(state, { path, method, body }, { role, scenario }) {
    if (path !== "/api/admin/submit-screen" || method !== "PUT") return undefined;
    if (role !== "admin") throw new Error("この操作の権限がありません。");
    if (scenario === "save-error" && state.saveAttempts++ === 0) throw new Error("保存できませんでした。もう一度保存してください。");
    state.config = { ...state.config, ...body, blocks: structuredClone(body.blocks as SubmitBlock[]) };
    return { ok: true, config: state.config };
  },
};
