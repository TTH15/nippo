// @vitest-environment node
import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { defaultSubmitScreenConfig, saveSubmitScreenConfig } from "./config";

type Reply = { status?: number; body: unknown };
const config = { ...defaultSubmitScreenConfig(), blocks: [{ id: "rank", type: "personal_ranking" as const, enabled: true,
  label: "宅急便", metricFields: [], carrierIds: [], targetDriverIds: ["existing", "added"] }] };

function database(replies: Reply[]) {
  const fetch = vi.fn(async () => {
    const reply = replies.shift();
    if (!reply) throw new Error("Unexpected database request");
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { "Content-Type": "application/json" } });
  });
  return { fetch, client: createClient("https://database.invalid", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch },
  }) };
}

it("設定の取得失敗時は新規登録へ進まない", async () => {
  const db = database([{ status: 403, body: { message: "lookup denied", code: "42501" } }]);
  await expect(saveSubmitScreenConfig(db.client, "own-org", config)).rejects.toMatchObject({ message: "lookup denied" });
  expect(db.fetch).toHaveBeenCalledTimes(1);
});

it.each(["update", "insert"])("%sのDBエラーを呼び出し元へ返す", async operation => {
  const db = database([{ body: operation === "update" ? { id: "config-id" } : null },
    { status: 400, body: { message: "write denied", code: "23514" } }]);
  await expect(saveSubmitScreenConfig(db.client, "own-org", config)).rejects.toMatchObject({ message: "write denied" });
});

it.each([
  { status: 406, body: { message: "Expected one row", code: "PGRST116" } },
  { status: 200, body: null },
])("更新行を確認できなければ保存成功にしない（$status）", async reply => {
  const db = database([{ body: { id: "config-id" } }, reply]);
  await expect(saveSubmitScreenConfig(db.client, "own-org", config)).rejects.toBeDefined();
});

it.each(["update", "insert"])("%s完了行を確認し、会社条件と選択したIDを保つ", async operation => {
  const db = database([{ body: operation === "update" ? { id: "config-id" } : null }, { body: { id: "config-id" } }]);
  await expect(saveSubmitScreenConfig(db.client, "own-org", config)).resolves.toBeUndefined();
  const [url, init] = db.fetch.mock.calls[1] as unknown as [string, RequestInit];
  const parsed = new URL(url);
  expect(parsed.searchParams.get("select")).toBe("id");
  expect(init.method).toBe(operation === "update" ? "PATCH" : "POST");
  if (operation === "update") {
    expect(parsed.searchParams.get("org_id")).toBe("eq.own-org");
    expect(parsed.searchParams.get("id")).toBe("eq.config-id");
  }
  expect(JSON.parse(init.body as string)).toMatchObject({ org_id: "own-org", blocks: config.blocks });
});
