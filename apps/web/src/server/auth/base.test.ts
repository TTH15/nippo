// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const D = "00000000-0000-4000-8000-000000000001", OTHER = "00000000-0000-4000-8000-000000000002";
const I = "00000000-0000-4000-8000-0000000000a1", O = "00000000-0000-4000-8000-0000000000b1";
const S = "00000000-0000-4000-8000-0000000000c1", DEVICE = "00000000-0000-4000-8000-0000000000d1";

const mock = vi.hoisted(() => ({ row: vi.fn(), rpc: vi.fn(), capabilities: vi.fn(), verifyPasskey: vi.fn() }));
vi.mock("@/server/db/client", () => {
  const from = (table: string) => {
    let updating = false;
    const query: Record<string, unknown> = {
      select: () => query, eq: () => query, update: () => { updating = true; return query; },
      maybeSingle: async () => mock.row(table, updating),
      then: (resolve: (value: unknown) => void) => resolve(mock.row(`${table}[]`, false)),
    };
    return query;
  };
  return { supabase: { from, rpc: mock.rpc } };
});
vi.mock("./permissions", async original => ({ ...await original<object>(), resolveCapabilities: mock.capabilities }));
vi.mock("@simplewebauthn/server", () => ({
  verifyAuthenticationResponse: mock.verifyPasskey, verifyRegistrationResponse: vi.fn(), generateRegistrationOptions: vi.fn(),
  generateAuthenticationOptions: async () => ({ challenge: "server-challenge" }),
}));

import { requireAuth } from "./index";
import { signToken } from "./jwt";
import { requireBase, signBaseToken } from "./base";
import { createChallengeToken } from "./webauthn";
import { POST as options } from "@/app/api/base/auth/options/route";
import { POST as verify } from "@/app/api/base/auth/verify/route";
import { POST as end } from "@/app/api/base/auth/end/route";
import { GET as session } from "@/app/api/base/session/route";
import { POST as webLogin } from "@/app/api/auth/webauthn/login/verify/route";

const operator = { driverId: D, identityId: I, orgId: O, tokenVersion: 2, sessionId: S };
const driver = { id: D, name: "試験者", role: "CUSTOM_BASE", company_code: "AAA", org_id: O, identity_id: I, status: "active", token_version: 2 };
let member: Record<string, unknown> | null;
let live: boolean;
let used: Set<string>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("JWT_SECRET", "base-auth-test-secret");
  member = { ...driver }; live = true; used = new Set();
  mock.capabilities.mockResolvedValue(new Set(["can_operate_base"]));
  mock.verifyPasskey.mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 0 } });
  mock.row.mockImplementation((table: string, updating: boolean) => {
    if (table === "passkey_credentials") return { data: updating ? { id: "c" } : { id: "c", identity_id: I, credential_id: "c", public_key: "\\x01", counter: 0 }, error: null };
    if (table === "drivers[]") return { data: member ? [member] : [], error: null };
    if (table === "drivers") return { data: member, error: null };
    return { data: null, error: null };
  });
  mock.rpc.mockImplementation(async (name: string, args: Record<string, string>) => {
    if (name === "consume_webauthn_challenge") { const fresh = !used.has(args.p_challenge_hash); used.add(args.p_challenge_hash); return { data: fresh, error: null }; }
    if (name === "touch_base_session") return { data: live, error: null };
    if (name === "start_base_session") return { data: S, error: null };
    return { data: false, error: null };
  });
});

const request = (path: string, token?: string, body?: unknown) => new NextRequest(`http://localhost${path}`, {
  method: body === undefined ? "GET" : "POST",
  headers: token ? { authorization: `Bearer ${token}` } : {},
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const status = (result: unknown) => result instanceof Response ? result.status : 200;
const baseToken = async () => (await signBaseToken(operator)).token;
const login = async (extra: object = {}, purpose: "login" | "base_login" = "base_login") => verify(request("/api/base/auth/verify", undefined, {
  response: { id: "c" }, challengeToken: await createChallengeToken({ challenge: crypto.randomUUID(), purpose }), deviceId: DEVICE, deviceName: "車庫のiPad", ...extra,
}));
const called = (name: string) => mock.rpc.mock.calls.filter(([rpc]) => rpc === name);

describe("トークンの分離", () => {
  it.each(["/api/admin/vehicles", "/api/admin/invoices", "/api/me/profile", "/api/work/location", "/api/platform/orgs"])("Baseのトークンは既存API %s で401", async path => {
    expect(status(await requireAuth(request(path, await baseToken())))).toBe(401);
  });
  it.each(["work", "admin"] as const)("%s のトークンはBaseで401", async purpose => {
    const token = await signToken({ driverId: D, role: "ADMIN", companyCode: "AAA", identityId: I, orgId: O, tokenVersion: 2, purpose, sessionId: S });
    expect(status(await requireBase(request("/api/base/session", token)))).toBe(401);
    expect((await end(request("/api/base/auth/end", token, {}))).status).toBe(401);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("宛先だけ・用途だけを合わせたトークンも、なし・改ざんも401", async () => {
    const sign = (purpose: string, audience: string) => new SignJWT({ purpose, identity_id: I, current_org_id: O, token_version: 2 })
      .setProtectedHeader({ alg: "HS256" }).setSubject(D).setAudience(audience).setJti(S).setIssuedAt().setExpirationTime("1h")
      .sign(new TextEncoder().encode("base-auth-test-secret"));
    for (const token of [undefined, `${await baseToken()}x`, await sign("admin", "hakotora-base"), await sign("base", "hakotora-admin")]) {
      expect(status(await requireBase(request("/api/base/session", token)))).toBe(401);
    }
  });
  it("Baseの全ルートが requireBase を通る（ログインの3つを除く）", () => {
    const root = join(process.cwd(), "src/app/api/base");
    const routes = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(file => file.endsWith("route.ts") && !/^auth[\\/](options|verify|end)[\\/]/.test(file));
    expect(routes.length).toBeGreaterThan(0);
    for (const file of routes) {
      const source = readFileSync(join(root, file), "utf8");
      const handlers = source.match(/export (async function|const) (GET|POST|PUT|PATCH|DELETE)/g) ?? [];
      expect(source.match(/await requireBase\(/g)?.length ?? 0, file).toBeGreaterThanOrEqual(handlers.length);
    }
  });
});

describe("毎回の確認", () => {
  it("使えるログインだけ通し、担当者を返す", async () => {
    const response = await session(request("/api/base/session", await baseToken()));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ operator: { id: D, name: "試験者" } });
    expect(called("touch_base_session")[0][1]).toEqual({ p_session: S, p_org: O, p_driver: D });
  });
  it("操作なし・交代で終わったログインは401", async () => {
    live = false;
    expect(status(await requireBase(request("/api/base/session", await baseToken())))).toBe(401);
  });
  it.each([["退職", { status: "retired" }], ["全端末ログアウト", { token_version: 3 }], ["会社の変更", { org_id: "other" }]])("%s で401", async (_name, change) => {
    member = { ...driver, ...change };
    expect(status(await requireBase(request("/api/base/session", await baseToken())))).toBe(401);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("権限の取り消しは403で、最終操作の時刻も進めない", async () => {
    mock.capabilities.mockResolvedValue(new Set(["can_manage_vehicles"]));
    expect(status(await requireBase(request("/api/base/session", await baseToken())))).toBe(403);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("DB障害では通さず503", async () => {
    const token = await baseToken();
    mock.capabilities.mockRejectedValueOnce(new Error("offline"));
    expect(status(await requireBase(request("/api/base/session", token)))).toBe(503);
    mock.rpc.mockResolvedValueOnce({ data: null, error: { message: "offline" } });
    expect(status(await requireBase(request("/api/base/session", token)))).toBe(503);
  });
});

describe("ログイン", () => {
  it("開始時のチャレンジはBase用で、Webのログインには使えない", async () => {
    const { challengeToken } = await (await options()).json();
    const body = { response: { id: "c" }, challengeToken };
    expect((await webLogin(request("/api/auth/webauthn/login/verify", undefined, body))).status).toBe(401);
    expect((await verify(request("/api/base/auth/verify", undefined, { ...body, deviceId: DEVICE }))).status).toBe(200);
  });
  it("Webのログイン用チャレンジはBaseで使えない", async () => {
    expect((await login({}, "login")).status).toBe(401);
    expect(called("start_base_session")).toHaveLength(0);
  });
  it("Baseのトークンと担当者だけを返し、業務・運営のトークンやCookieを渡さない", async () => {
    const response = await login();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(["expiresAt", "operator", "token"]);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(status(await requireBase(request("/api/base/session", body.token)))).toBe(200);
    expect(called("start_base_session")[0][1]).toMatchObject({ p_org: O, p_driver: D, p_identity: I, p_version: 2, p_device: DEVICE, p_device_name: "車庫のiPad" });
  });
  it("同じ応答の再送では発行しない", async () => {
    const challengeToken = await createChallengeToken({ challenge: "x", purpose: "base_login" });
    expect((await login({ challengeToken })).status).toBe(200);
    expect((await login({ challengeToken })).status).toBe(401);
    expect(called("start_base_session")).toHaveLength(1);
  });
  it("権限がなければ403。別の人による再開は、元のログインを終わらせずに403", async () => {
    mock.capabilities.mockResolvedValueOnce(new Set(["can_manage_vehicles"]));
    expect((await login()).status).toBe(403);
    const response = await login({ resumeDriverId: OTHER });
    expect([response.status, (await response.json()).code]).toEqual([403, "BASE_DIFFERENT_OPERATOR"]);
    expect(called("start_base_session")).toHaveLength(0);
    expect((await login({ resumeDriverId: D })).status).toBe(200);
  });
  it("所属なし・本人確認の失敗・保存失敗ではトークンを出さない", async () => {
    mock.verifyPasskey.mockResolvedValueOnce({ verified: false });
    expect((await login()).status).toBe(401);
    member = null;
    expect((await login()).status).toBe(401);
    member = { ...driver };
    mock.rpc.mockImplementation(async (name: string) => name === "consume_webauthn_challenge" ? { data: true, error: null } : { data: null, error: { message: "offline" } });
    expect((await login()).status).toBe(503);
  });
  it.each([{ deviceId: "x" }, { deviceId: undefined }, { response: null }, { challengeToken: 1 }, { resumeDriverId: "x" }])("不正な入力は400: %j", async extra => {
    expect((await login(extra)).status).toBe(400);
  });
  it("権限を失った後でも自分のログインは終了でき、理由は決まった値だけ保存する", async () => {
    mock.capabilities.mockResolvedValue(new Set());
    expect((await end(request("/api/base/auth/end", await baseToken(), { reason: "switched" }))).status).toBe(200);
    expect((await end(request("/api/base/auth/end", await baseToken(), { reason: "other" }))).status).toBe(200);
    expect(called("end_base_session").map(([, args]) => args.p_reason)).toEqual(["switched", "signed_out"]);
  });
});
