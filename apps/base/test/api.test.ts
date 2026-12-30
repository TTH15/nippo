import { describe, expect, it, vi } from "vitest";
import { createBaseClient } from "../src/device/api";
import { damagePeriod, previousPhoto } from "../src/model/handoff";
import type { Damage, Handoff, HandoffInput } from "../src/model/types";

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const client = (...replies: (Response | Error)[]) => {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => { const r = replies.shift(); if (!r) throw new Error("no reply"); if (r instanceof Error) throw r; return r; });
  return { fetch, api: createBaseClient({ baseUrl: "https://example.test", readPhoto: async uri => { if (uri === "gone") throw new Error("missing"); return "AAAA"; }, fetch: fetch as unknown as typeof globalThis.fetch }) };
};
const login = () => reply(200, { token: "t", expiresAt: "", operator: { id: "a", name: "A" } });
const verify = { response: {}, challengeToken: "c", deviceId: "d", deviceName: "iPad" };
const kind = (p: Promise<unknown>) => p.then(() => "ok", e => e.kind);

describe("Base の API", () => {
  it("ログイン後だけ認証を付け、終了したら捨てる", async () => {
    const { api, fetch } = client(login(), reply(200, {}), reply(200, {}), reply(200, {}));
    await api.verify(verify); await api.load(); api.end(); await api.load();
    const auth = fetch.mock.calls.map(c => (c[1]!.headers as Record<string, string>).Authorization);
    expect(auth).toEqual([undefined, "Bearer t", "Bearer t", undefined]);
    expect(fetch.mock.calls[2][0]).toBe("https://example.test/api/base/auth/end");
  });
  it("ログイン前の終了は送らない", () => { const { api, fetch } = client(); api.end(); expect(fetch).not.toHaveBeenCalled(); });
  it("失敗を次の操作が分かる種類に分ける", async () => {
    for (const [status, code, expected] of [[409, "BASE_CONFLICT", "conflict"], [409, "BASE_VEHICLE_STOPPED", "stopped"], [409, "BASE_PHOTOS_MISSING", "photos"], [401, "BASE_SESSION_ENDED", "ended"], [403, "BASE_FORBIDDEN", "forbidden"], [503, "BASE_UNAVAILABLE", "failed"], [500, "", "failed"]] as const)
      expect(await kind(client(reply(status, { code })).api.load())).toBe(expected);
    expect(await kind(client(new Error("network")).api.load())).toBe("offline");
    expect(await kind(client(new Response("<html>", { status: 200 })).api.load())).toBe("failed");
  });
  it("端末から消えた写真は通信せず、待っても送れないものとして扱う", async () => { const { api, fetch } = client(); expect(await kind(api.uploadPhoto("gone"))).toBe("photos"); expect(fetch).not.toHaveBeenCalled(); });
  it("読めたが使えないQRは結果で、通信の失敗は例外で返す", async () => {
    expect(await client(reply(410, { code: "BASE_QR_REVOKED" })).api.resolveQr("x")).toEqual({ error: "revoked" });
    expect(await client(reply(200, { vehicleId: "v" })).api.resolveQr("x")).toEqual({ vehicleId: "v" });
    expect(await kind(client(new Error()).api.resolveQr("x"))).toBe("offline");
  });
  it("端末内の写真の場所は送らず、傷の位置は送る", async () => {
    const { api, fetch } = client(reply(200, {}));
    const mark = { angle: "left" as const, x: 0.5, y: 0.4, isNew: true, note: "" };
    await api.record({ photos: [{ angle: "left", uri: "file:///a", path: "p1" }, { angle: "extra", uri: "file:///b", path: "p2", mark }] } as HandoffInput);
    expect(JSON.parse(fetch.mock.calls[0][1]!.body as string).photos).toEqual([{ angle: "left", path: "p1" }, { angle: "extra", path: "p2", mark }]);
  });
});

describe("傷の見比べ", () => {
  const row = (id: string, angles: ("front" | "left")[], extra: Partial<Handoff> = {}) => ({ id, vehicleMoved: true, cancelled: false, correctsId: null, photos: angles.map(angle => ({ angle, uri: id })), ...extra }) as Handoff;
  it("同じ向きが残っている、いちばん新しい写真と比べる", () => {
    const rows = [row("3", ["front"]), row("2", ["front", "left"]), row("1", ["left"])];
    expect(previousPhoto(rows, "left")?.handoff.id).toBe("2");
    expect(previousPhoto(rows, "front", "3")?.handoff.id).toBe("2");
    expect(previousPhoto([], "front")).toBeNull();
  });
  it("前回の写真がなければ期間を示さない", () => {
    const damage = { isNew: true, since: null, holders: [] } as unknown as Damage;
    expect(damagePeriod(damage).kind).toBe("unknown");
    expect(damagePeriod({ ...damage, isNew: false }).kind).toBe("before");
    expect(damagePeriod({ ...damage, since: "2026-12-01T00:00Z", holders: [null] })).toEqual({ kind: "between", since: "2026-12-01T00:00Z", holders: [null] });
  });
});
