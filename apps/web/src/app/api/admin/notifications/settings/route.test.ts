// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ upsert: vi.fn(), row: null as Record<string, unknown> | null }));
vi.mock("@/server/auth", () => ({ requirePermission: async () => ({ driverId: "boss" }), isAuthError: () => false }));
vi.mock("@/server/db/tenant", () => ({ resolveOrgId: async () => "org" }));
vi.mock("@/server/db/client", () => ({ supabase: { from: () => ({ upsert: m.upsert, select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: m.row, error: null }) }) }) }) } }));
vi.mock("@/server/notifications/operatorAlert", async (original) => ({ ...await original<object>(), hasRecentCheckIn: async () => false, loadAlertCandidates: async () => [{ id: "boss", name: "見本", lineLinked: true, identityId: "secret" }], loadAlertPeople: async () => [{ id: "boss", name: "見本" }, { id: "taro", name: "太郎" }] }));
import { GET, PUT } from "./route";
const put = (body: object) => PUT(new NextRequest("http://localhost/x", { method: "PUT", body: JSON.stringify(body) }));
beforeEach(() => { m.upsert.mockReset().mockResolvedValue({ error: null }); m.row = null; });
it("届ける人を選ばずにアラートをオンにできない", async () => {
  expect((await put({ alertCheckInEnabled: true, alertRecipientIds: [] })).status).toBe(400);
  expect((await put({ alertRecipientIds: ["other-company"] })).status).toBe(400);
  expect((await put({ alertCheckInMinutes: 7 })).status).toBe(400);
  expect(m.upsert).not.toHaveBeenCalled();
  expect((await put({ alertCheckInEnabled: true, alertRecipientIds: ["boss", "boss"] })).status).toBe(200);
  expect(m.upsert.mock.calls[0][0]).toMatchObject({ org_id: "org", alert_check_in_enabled: true, alert_recipient_ids: ["boss"] });
});
it("届ける人を送らずにオンにしても、保存済みの人がいなければ断る", async () => {
  expect((await put({ alertCheckInEnabled: true })).status).toBe(400);
  m.row = { alert_check_in_enabled: true, alert_recipient_ids: ["boss"] };
  expect((await put({ alertRecipientIds: [] })).status).toBe(400);
  expect(m.upsert).not.toHaveBeenCalled();
  expect((await put({ alertParkingEnabled: true })).status).toBe(200);
  expect((await put({ alertCheckInEnabled: false, alertRecipientIds: [] })).status).toBe(200);
});
it("鳴らさない人は在籍中の人だけを保存し、外せば空に戻る", async () => {
  expect((await put({ alertMutedDriverIds: "taro" })).status).toBe(400);
  expect((await put({ alertMutedDriverIds: ["taro", "taro", "other-company"] })).status).toBe(200);
  expect(m.upsert.mock.calls[0][0].alert_muted_driver_ids).toEqual(["taro"]);
  await put({ alertMutedDriverIds: [] });
  expect(m.upsert.mock.calls[1][0].alert_muted_driver_ids).toEqual([]);
});
it("古い画面からの保存では、アラートの設定を変えない", async () => {
  await put({ assignmentEnabled: true });
  expect(Object.keys(m.upsert.mock.calls[0][0]).filter((k) => k.startsWith("alert_"))).toEqual([]);
});
it("権限をなくした人は選択から外して返し、identity は渡さない", async () => {
  m.row = { alert_muted_driver_ids: ["taro", "gone"], alert_recipient_ids: ["boss", "gone"], assignment_send_at: "20:00:00" };
  const body = await (await GET(new NextRequest("http://localhost/x"))).json();
  expect(body.settings.alertRecipientIds).toEqual(["boss"]);
  expect(body.settings.alertMutedDriverIds).toEqual(["taro"]);
  expect(body.appCheckInSeen).toBe(false);
  expect(body.alertCandidates).toEqual([{ id: "boss", name: "見本", lineLinked: true }]);
});
