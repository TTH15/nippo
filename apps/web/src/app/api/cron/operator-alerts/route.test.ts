// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ from: vi.fn(), send: vi.fn() }));
vi.mock("@/server/db/client", () => ({ supabase: { from: m.from } }));
vi.mock("@/server/notifications/operatorAlert", () => ({ sendOperatorAlerts: m.send, retryOperatorAlerts: async () => 0 }));
import { GET } from "./route";
const req = (authorization?: string) => new NextRequest("http://localhost/api/cron/operator-alerts", { headers: authorization ? { authorization } : {} });
beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "isolated-test-secret"); vi.spyOn(console, "error").mockImplementation(() => {});
  m.send.mockReset().mockResolvedValue({ checkIn: 1, parking: 0 });
  const q: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve({ data: [{ org_id: "a" }, { org_id: "b" }], error: null }).then(done) };
  for (const k of ["select", "eq", "or", "order", "range"]) q[k] = () => q;
  m.from.mockReset().mockReturnValue(q);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
it("シークレットがなければ DB に触れない", async () => {
  expect((await GET(req("Bearer wrong"))).status).toBe(401);
  vi.stubEnv("CRON_SECRET", ""); expect((await GET(req())).status).toBe(503);
  expect(m.from).not.toHaveBeenCalled();
});
it("1社が失敗しても他社へ送り、失敗は500で残す", async () => {
  m.send.mockRejectedValueOnce(new Error("x"));
  const res = await GET(req("Bearer isolated-test-secret"));
  expect(res.status).toBe(500);
  expect((await res.json()).results).toEqual([{ orgId: "a", reason: "error" }, { orgId: "b", retried: 0, checkIn: 1, parking: 0 }]);
});
