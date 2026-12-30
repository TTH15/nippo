// @vitest-environment node
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ORG, OP, SESSION, CAR, KEY, YARD, ANN] = [1, 2, 3, 4, 5, 6, 7].map(id);
const mock = vi.hoisted(() => ({ rpc: vi.fn(), sign: vi.fn(), upload: vi.fn(), remove: vi.fn(), resolve: vi.fn(), signedIn: true }));
vi.mock("@/server/auth/base", async original => {
  const actual = await original<typeof import("@/server/auth/base")>();
  return { ...actual, requireBase: async () => mock.signedIn ? { driverId: OP, orgId: ORG, sessionId: SESSION, identityId: "i", tokenVersion: 0 } : actual.baseSessionEnded() };
});
vi.mock("@/server/db/client", () => ({ supabase: { rpc: mock.rpc, storage: { from: () => ({ createSignedUrls: mock.sign, upload: mock.upload, remove: mock.remove }) } } }));
vi.mock("@/server/vehicleQr/resolve", () => ({ resolveVehicleByToken: mock.resolve }));

import { parseHandoff } from "./handoffs";
import { GET as snapshot } from "@/app/api/base/snapshot/route";
import { POST as record } from "@/app/api/base/handoffs/route";
import { POST as photo } from "@/app/api/base/photos/route";
import { POST as resolve } from "@/app/api/base/vehicles/resolve/route";
import { GET as history } from "@/app/api/base/vehicles/[id]/route";
import { POST as keys } from "@/app/api/base/vehicles/[id]/keys/route";
import { POST as damages } from "@/app/api/base/vehicles/[id]/damages/route";
import { GET as cleanup } from "@/app/api/cron/handoff-photos/route";

const request = (body?: unknown, url = "http://localhost/api/base/x", headers = {}) =>
  new NextRequest(url, body === undefined ? { headers } : { method: "POST", body: JSON.stringify(body) });
const params = (value: string) => ({ params: Promise.resolve({ id: value }) });
const input = (change: object = {}) => ({
  requestId: id(20), vehicleId: CAR, from: ANN, to: null, vehicleMoved: true, keyIds: [KEY], handedAt: "2026-12-28T09:00:00+09:00",
  placeId: YARD, slotId: null, dueBackOn: null, acknowledged: false, note: "", photos: [{ angle: "front", uri: "file:///a", path: `${ORG}/${OP}/handoff-1.jpg` }],
  expectedLatestId: null, correctsId: null, correctionReason: "", cancelled: false, ...change,
});
beforeEach(() => {
  vi.clearAllMocks(); mock.signedIn = true;
  mock.rpc.mockResolvedValue({ data: id(30), error: null });
  mock.sign.mockImplementation(async (paths: string[]) => ({ data: paths.map(path => ({ path, signedUrl: `signed:${path}` })), error: null }));
  mock.upload.mockResolvedValue({ error: null }); mock.remove.mockResolvedValue({ error: null });
});

describe("入力", () => {
  it("端末だけで使う値を送らず、追加の写真に番号を付ける", () => {
    const parsed = parseHandoff(input({ photos: [{ angle: "front", uri: "x", path: "a" }, { angle: "extra", uri: "x", path: "b" }, { angle: "extra", uri: "x", path: "c" }] }));
    expect(parsed).toMatchObject({ handed_at: "2026-12-28T00:00:00.000Z", from_party: ANN, to_driver_id: null,
      photos: [{ angle: "front", path: "a" }, { angle: "extra:1", path: "b" }, { angle: "extra:2", path: "c" }] });
  });
  it.each([
    ["車両", { vehicleId: "x" }], ["相手", { from: "x" }], ["鍵", { keyIds: ["x"] }], ["時刻", { handedAt: "昨日" }], ["返却予定", { dueBackOn: "2026-02-30" }],
    ["保存前の写真", { photos: [{ angle: "front", uri: "file:///a" }] }], ["角度", { photos: [{ angle: "top", path: "a" }] }], ["長いメモ", { note: "あ".repeat(201) }],
    ["削除済みの人へ渡す", { to: "removed:名前" }],
    ["車体写真に付けた傷の印", { photos: [{ angle: "front", path: "a", mark: { angle: "front", x: 0, y: 0, isNew: true } }] }],
    ["写真の外を指す傷の印", { photos: [{ angle: "extra", path: "a", mark: { angle: "front", x: 1.1, y: 0, isNew: true } }] }],
    ["新しいかどうかのない傷の印", { photos: [{ angle: "extra", path: "a", mark: { angle: "front", x: 0, y: 0 } }] }],
  ])("%s の形が違えば断る", (_name, change) => expect(parseHandoff(input(change))).toBeNull());
  it("傷の印は接写と一緒に渡す", () => {
    expect(parseHandoff(input({ photos: [{ angle: "extra", path: "a", mark: { angle: "left", x: 0.2, y: 1, isNew: true, note: "こすった", uri: "x" } }] }))?.photos)
      .toEqual([{ angle: "extra:1", path: "a", mark: { angle: "left", x: 0.2, y: 1, is_new: true, note: "こすった" } }]);
  });
  it("削除済みの人からの返却と、その人あての記録の取り消しは通す", () => {
    expect(parseHandoff(input({ from: "removed:名前" }))?.from_party).toBe("removed:名前");
    expect(parseHandoff(input({ to: "removed:名前", cancelled: true, correctsId: id(9) }))).toMatchObject({ to_driver_id: null, cancelled: true });
  });
});

describe("記録", () => {
  it("会社・担当者・ログインはトークンの値を使う", async () => {
    expect(await (await record(request({ ...input(), orgId: "other", operatorId: "other" }))).json()).toEqual({ id: id(30) });
    expect(mock.rpc).toHaveBeenCalledWith("record_vehicle_handoff", expect.objectContaining({ p_org: ORG, p_operator: OP, p_session: SESSION }));
  });
  it.each([["BHO01", 409, "BASE_CONFLICT"], ["BHO02", 409, "BASE_VEHICLE_STOPPED"], ["BHO03", 409, "BASE_PHOTOS_MISSING"], ["BHO04", 404, "BASE_NOT_FOUND"],
    ["42501", 401, "BASE_SESSION_ENDED"], ["22023", 400, "BASE_INVALID"], ["XX000", 503, "BASE_UNAVAILABLE"]])("DBの %s を %d で返す", async (code, status, name) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mock.rpc.mockResolvedValue({ data: null, error: { code } });
    const response = await record(request(input()));
    expect([response.status, (await response.json()).code]).toEqual([status, name]);
  });
  it("ログインが切れていれば何も読まない", async () => {
    mock.signedIn = false;
    for (const response of [await snapshot(request()), await record(request(input())), await photo(request({})), await resolve(request({})), await history(request(), params(CAR)), await keys(request({ label: "予備" }), params(CAR)), await damages(request({ damage: KEY, as: "repaired" }), params(CAR))]) {
      expect((response as NextResponse).status).toBe(401);
    }
    expect(mock.rpc).not.toHaveBeenCalled();
  });
});

describe("写真", () => {
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";
  it("受渡し用の名前で担当者の範囲に保存する。画像でない中身は断る", async () => {
    expect((await (await photo(request({ base64: png, mime: "image/png" }))).json()).path).toMatch(new RegExp(`^${ORG}/${OP}/handoff-\\d+-[0-9a-f]+\\.png$`));
    expect((await photo(request({ base64: Buffer.from("<svg>").toString("base64"), mime: "image/png" }))).status).toBe(400);
    expect(mock.upload).toHaveBeenCalledTimes(1);
  });
  it("一覧では閲覧URLを発行せず、車両を開いたときに自社の範囲だけ発行する", async () => {
    const rows = [{ id: id(9), photos: [{ angle: "front", path: `${ORG}/${OP}/handoff-1.jpg` }, { angle: "extra:1", path: `${id(99)}/x/handoff-2.jpg` }] }];
    mock.rpc.mockImplementation(async (name: string) => ({ data: name === "base_snapshot" ? { vehicles: [], handoffs: rows } : name === "base_vehicle_access" ? "owner"
      : name === "base_vehicle_damages" ? [{ id: id(8), path: `${ORG}/${OP}/handoff-1.jpg`, viewPath: `${id(99)}/x/handoff-2.jpg` }] : rows, error: null }));
    expect((await (await snapshot(request())).json()).handoffs[0].photos[0].uri).toBeNull();
    expect(mock.sign).not.toHaveBeenCalled();
    const body = await (await history(request(), params(CAR))).json();
    expect(body.handoffs[0].photos.map((p: { angle: string; uri: string | null }) => [p.angle, p.uri])).toEqual([["front", `signed:${ORG}/${OP}/handoff-1.jpg`], ["extra", null]]);
    expect(body.next).toBeNull();
    expect(body.damages).toMatchObject([{ uri: `signed:${ORG}/${OP}/handoff-1.jpg`, viewUri: null }]);
    mock.rpc.mockClear();
    expect((await (await history(request(undefined, `http://localhost/x?before=${id(9)}`), params(CAR))).json()).damages).toEqual([]);
    expect(mock.rpc.mock.calls.some(([name]) => name === "base_vehicle_damages")).toBe(false);
  });
  it("後片付けは合言葉が必要で、稼働の写真を消さない", async () => {
    vi.stubEnv("CRON_SECRET", "s");
    expect((await cleanup(request())).status).toBe(401);
    mock.rpc.mockResolvedValue({ data: ["o/d/handoff-1.jpg", "o/d/1.jpg"], error: null });
    expect(await (await cleanup(request(undefined, undefined, { authorization: "Bearer s" }))).json()).toEqual({ removed: 1 });
    expect(mock.remove).toHaveBeenCalledWith(["o/d/handoff-1.jpg"]);
  });
});

describe("傷", () => {
  it("直した傷か付け間違いとして台帳から外す", async () => {
    expect((await damages(request({ damage: KEY, as: "repaired" }), params(CAR))).status).toBe(200);
    expect(mock.rpc).toHaveBeenLastCalledWith("close_vehicle_damage", { p_org: ORG, p_operator: OP, p_vehicle: CAR, p_damage: KEY, p_as: "repaired" });
    for (const body of [{}, { damage: "x", as: "repaired" }, { damage: KEY, as: "other" }]) expect((await damages(request(body), params(CAR))).status).toBe(400);
  });
});

describe("QRと鍵", () => {
  const qr = "nippo://v/abcdefghijklmnopqrstuv";
  it("故障中の車も受け取るために通し、扱えない車は番号を返さない", async () => {
    mock.resolve.mockResolvedValue({ code: "vehicle_inactive", vehicle: { id: CAR } });
    mock.rpc.mockResolvedValue({ data: "owner", error: null });
    expect(await (await resolve(request({ qr }))).json()).toEqual({ vehicleId: CAR });
    mock.resolve.mockResolvedValue({ code: "not_authorized", vehicle: { id: CAR } });
    mock.rpc.mockResolvedValue({ data: null, error: null });
    const denied = await resolve(request({ qr }));
    expect(denied.status).toBe(404); expect(JSON.stringify(await denied.json())).not.toContain(CAR);
  });
  it.each([["revoked", "BASE_QR_REVOKED"], ["pending_attach", "BASE_QR_PENDING"], ["unknown", "BASE_QR_UNKNOWN"]])("%s のQR", async (code, name) => {
    mock.resolve.mockResolvedValue({ code });
    expect((await (await resolve(request({ qr }))).json()).code).toBe(name);
  });
  it("鍵は追加か廃止のどちらか1つだけ", async () => {
    expect((await keys(request({ label: " 予備 " }), params(CAR))).status).toBe(200);
    expect(mock.rpc).toHaveBeenLastCalledWith("save_vehicle_key", { p_org: ORG, p_vehicle: CAR, p_label: "予備", p_key: null });
    expect((await keys(request({ retire: KEY }), params(CAR))).status).toBe(200);
    for (const body of [{}, { label: " " }, { label: "予備", retire: KEY }, { retire: "x" }, { retire: null }]) expect((await keys(request(body), params(CAR))).status).toBe(400);
  });
});
