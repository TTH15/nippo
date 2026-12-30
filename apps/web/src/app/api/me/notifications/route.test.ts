// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ alerts: [] as unknown[], orgs: vi.fn(async (): Promise<string[]> => []), or: [] as string[] }));
vi.mock("@/server/auth", () => ({ requireAuth: async () => ({ driverId: "me" }), isAuthError: () => false }));
vi.mock("@/server/identity", () => ({ resolveIdentityId: async () => "identity" }));
vi.mock("@/server/notifications/operatorAlert", () => ({ ALERT_KINDS: ["alert_check_in", "alert_parking"], alertVisibleOrgs: m.orgs }));
vi.mock("@/server/db/client", () => ({ supabase: { from: () => {
  let probe = false;
  const q: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve({ data: probe ? m.alerts : [], count: 0, error: null }).then(done) };
  for (const k of ["select", "eq", "is", "order", "limit"]) q[k] = () => q;
  q.in = () => { probe = true; return q; };
  q.or = (filter: string) => { m.or.push(filter); return q; };
  return q;
} } }));
import { GET } from "./route";
const get = () => GET(new NextRequest("http://localhost/api/me/notifications"));
beforeEach(() => { m.alerts = []; m.or.length = 0; m.orgs.mockClear(); });
it("アラートを受けたことがない人には、余分な確認をしない", async () => {
  expect((await get()).status).toBe(200); expect(m.orgs).not.toHaveBeenCalled(); expect(m.or).toEqual([]);
});
it("アラートは、いま見る権限がある会社の分だけを一覧と未読に数える", async () => {
  m.alerts = [{ id: "n" }]; m.orgs.mockResolvedValueOnce(["a"]); await get();
  const kinds = "kind.not.in.(alert_check_in,alert_parking)";
  expect(m.or).toEqual([`${kinds},org_id.in.(a)`, `${kinds},org_id.in.(a)`]);
  m.or.length = 0; await get(); expect(m.or).toEqual([kinds, kinds]);
});
it("権限を確かめられなければ見せない", async () => {
  m.alerts = [{ id: "n" }]; m.orgs.mockRejectedValueOnce(new Error("x")); vi.spyOn(console, "error").mockImplementation(() => {});
  expect((await get()).status).toBe(500);
});
