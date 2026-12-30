// @vitest-environment node
import { expect, it, vi } from "vitest";
vi.mock("@/server/db/client", () => ({ supabase: {} }));
import { parseHandoff } from "./handoffs";
import { createBaseClient } from "../../../../base/src/device/api";
import { createDraft, toInput } from "../../../../base/src/model/handoff";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
it("Base アプリが送る受渡しを、そのまま受け取れる", async () => {
  const vehicle = { id: id(1), plate: { id: id(1) }, model: "", condition: "ok", borrowed: null, monthly: false, workingPersonId: null, parked: null, keys: [{ id: id(2), label: "本鍵" }] } as never;
  const data = { vehicles: [vehicle], handoffs: [], places: [], assignments: [], people: [{ id: id(3), name: "A", phone: null, photoRequired: true }] } as never;
  const draft = createDraft(data, vehicle, "give", "2026-12-28", id(9));
  const path = (n: number) => `${id(5)}/base/${id(n)}.jpg`;
  Object.assign(draft, { personId: id(3), keyIds: [id(2)], photos: [...["front", "left", "rear", "right"].map((angle, i) => ({ angle, uri: "file:///x", path: path(20 + i) })), { angle: "extra", uri: "file:///y", path: path(30), mark: { angle: "left", x: .5, y: .5, isNew: true, note: "" } }] });
  let body = "";
  const api = createBaseClient({ baseUrl: "", readPhoto: async () => "", fetch: (async (_: string, i: RequestInit) => { body = String(i.body); return new Response("{}"); }) as never });
  await api.record(toInput(draft, true, new Date().toISOString()));
  expect(parseHandoff(JSON.parse(body) as never)).toMatchObject({ photos: { length: 5 } });
});
