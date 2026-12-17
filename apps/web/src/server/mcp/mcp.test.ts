import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/db/client", () => ({ supabase: {} }));
import { assertPeriod, matchEntities } from "./businessData";
import { buildConfig } from "./config";
import { normalizeClientMetadata } from "./oauthProvider";
import { openRecord, sealRecord } from "./recordStore";
import { toWriteError } from "./writes";

const secret = "0123456789abcdef0123456789abcdef";
const env = { MCP_PUBLIC_ORIGIN: "https://app.example", MCP_OAUTH_SECRET: secret, JWT_SECRET: "another-secret" } as unknown as NodeJS.ProcessEnv;

describe("名前の照合", () => {
  const people = [{ id: "1", names: ["佐藤 花子"] }, { id: "2", names: ["佐藤 太郎"] }, { id: "3", names: ["佐藤　太郎"] }];
  it("完全一致が1件のときだけ確定する", () => {
    expect(matchEntities("佐藤花子", people).status).toBe("matched");
    expect(matchEntities("佐藤太郎", people)).toMatchObject({ status: "ambiguous", candidates: [{ id: "2" }, { id: "3" }] });
    expect(matchEntities("花子", people)).toMatchObject({ status: "ambiguous", candidates: [{ id: "1" }] });
    expect(matchEntities("・", people).status).toBe("not_found");
  });
});

describe("期間", () => {
  it("31日まで。実在しない日付と逆順は受け付けない", () => {
    expect(() => assertPeriod("2026-12-01", "2026-12-31")).not.toThrow();
    for (const [from, to] of [["2026-12-01", "2027-01-01"], ["2026-02-30", "2026-03-01"], ["2026-12-02", "2026-12-01"]]) expect(() => assertPeriod(from, to)).toThrow();
  });
});

describe("保存できなかったとき", () => {
  it("競合・入力・不明を区別し、DBの文面は見せてよいものだけ通す", () => {
    expect(toWriteError({ code: "40001", message: "internal", details: "change:2" })).toMatchObject({ code: "CONFLICT", position: 2 });
    expect(toWriteError({ code: "40P01" }).code).toBe("CONFLICT");
    expect(toWriteError({ code: "MCP01", message: "この車両は貸出中です" }).message).toContain("この車両は貸出中です");
    const other = toWriteError({ code: "23514", message: "secret_table" });
    expect(other.code).toBe("VALIDATION_ERROR");
    expect(other.message).not.toContain("secret_table");
  });
  it("会社のルールに反したときは、どのルールかを渡す", () => {
    expect(toWriteError({ code: "MCP02", details: '[{"ruleId":"r1"}]' })).toMatchObject({ code: "RULE_VIOLATION", rules: [{ ruleId: "r1" }] });
    expect(toWriteError({ code: "MCP02", details: "{" })).toMatchObject({ code: "RULE_VIOLATION", rules: [] });
  });
  it("応答が届かないときは、保存していないと言い切らない", () => {
    const error = toWriteError({ message: "fetch failed" });
    expect(error.code).toBe("UNAVAILABLE");
    expect(error.message).not.toContain("保存していません");
  });
});

describe("設定", () => {
  it("短い鍵・JWT鍵の使い回し・httpの公開URLを拒否する", () => {
    expect(buildConfig(env).resource).toBe("https://app.example/api/mcp");
    for (const bad of [{ MCP_OAUTH_SECRET: "short" }, { JWT_SECRET: secret }, { MCP_PUBLIC_ORIGIN: "http://app.example" }, { MCP_PUBLIC_ORIGIN: "" }]) expect(() => buildConfig({ ...env, ...bad })).toThrow();
  });
});

describe("保存するOAuth記録", () => {
  it("暗号化し、改ざんを検出する", () => {
    const key = Buffer.alloc(32, 7);
    const sealed = sealRecord(key, "AccessToken:id-1", { grantId: "g" });
    expect(sealed).not.toContain("grantId");
    expect(openRecord(key, "AccessToken:id-1", sealed)).toEqual({ grantId: "g" });
    expect(() => openRecord(key, "RefreshToken:id-1", sealed)).toThrow();
    expect(() => openRecord(key, "AccessToken:id-2", sealed)).toThrow();
  });
});

describe("連携先の登録情報", () => {
  it("使わない方式を外し、端末内の戻り先はネイティブとして扱う", () => {
    const metadata = normalizeClientMetadata({ client_id: "x", grant_types: ["authorization_code", "urn:ietf:params:oauth:grant-type:jwt-bearer"], redirect_uris: ["http://localhost/callback"] });
    expect(metadata).toMatchObject({ grant_types: ["authorization_code"], application_type: "native" });
  });
});
