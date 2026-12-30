import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ tables: {} as Record<string, unknown[]>, filters: [] as unknown[][], signed: [] as string[] }));
vi.mock("@/server/db/client", () => ({ supabase: {
  from: (table: string) => {
    const query: Record<string, unknown> = {};
    for (const name of ["select", "eq", "in", "not", "gte", "lt", "order"]) query[name] = (...args: unknown[]) => { mocks.filters.push([table, name, ...args]); return query; };
    query.range = async () => ({ data: mocks.tables[table] ?? [], error: null });
    query.maybeSingle = async () => ({ data: { photo_capture_tasks: [{ id: "key", label: "鍵を置いた場所", stage: "parking", required: false }] }, error: null });
    return query;
  },
  storage: { from: (bucket: string) => ({ createSignedUrl: async (path: string) => { mocks.signed.push(`${bucket}/${path}`); return { data: { signedUrl: `signed:${path}` } }; } }) },
} }));
import { businessDateOf, dateRanges, loadAttachmentDetail, loadAttachmentSummaries } from "./attachments";

const photo = (id: string, angle: string, photo_path: string | null = `org/driver/${id}.jpg`) => ({ id, angle, photo_path });
beforeEach(() => {
  mocks.filters.length = 0; mocks.signed.length = 0;
  mocks.tables = {
    vehicle_positions: [
      { id: "old", driver_id: "driver", vehicle_id: "van", report_date: "2026-12-16", at: "2026-12-16T09:00:00Z", place_name: "仮置き", note: null, lat: 1, lng: 2 },
      { id: "new", driver_id: "driver", vehicle_id: "van", report_date: "2026-12-16", at: "2026-12-16T10:00:00Z", place_name: null, note: null, lat: 1, lng: 2 },
    ],
    report_source_images: [{ id: "sheet", driver_id: "driver", report_date: "2026-12-16", storage_path: "org/driver/sheet.png", courses: { name: "昼" } }],
    vehicle_inspections: [
      // 22時に始めて翌朝4時に終えた稼働。終了写真も始めた日の分
      { id: "post", recorded_by: "driver", phase: "post", created_at: "2026-12-16T19:00:00Z", odometer_photo_path: "org/driver/meter.jpg", vehicle_sessions: { started_at: "2026-12-16T13:00:00Z", purpose: "work" },
        vehicle_inspection_photos: [photo("k", "extra:key"), photo("l", "left"), photo("f", "front"), photo("none", "right", null)] },
      { id: "private", recorded_by: "driver", phase: "pre", created_at: "2026-12-16T01:00:00Z", odometer_photo_path: "org/driver/private.jpg", vehicle_sessions: { started_at: "2026-12-16T01:00:00Z", purpose: "private" }, vehicle_inspection_photos: [] },
      { id: "next", recorded_by: "driver", phase: "pre", created_at: "2026-12-17T01:00:00Z", odometer_photo_path: "org/driver/next.jpg", vehicle_sessions: null, vehicle_inspection_photos: [] },
      { id: "base-handoff", recorded_by: "driver", phase: "post", created_at: "2026-12-16T10:00:00Z", odometer_photo_path: null, vehicle_sessions: null, vehicle_inspection_photos: [{ id: "handoff", angle: "front", photo_path: "org/driver/handoff-1.jpg" }] },
      { id: "foreign", recorded_by: "driver", phase: "post", created_at: "2026-12-16T11:00:00Z", odometer_photo_path: "other/driver/meter.jpg", vehicle_sessions: null, vehicle_inspection_photos: [] },
    ],
  };
});
it("営業日は午前3時で切り替える", () => {
  expect(businessDateOf("2026-12-16T17:59:00Z")).toBe("2026-12-16");
  expect(businessDateOf("2026-12-16T18:00:00Z")).toBe("2026-12-17");
});
it("離れた日は別々の範囲で読む", () => {
  expect(dateRanges(["2026-12-16", "2026-01-05", "2026-12-12", "2026-12-16"])).toEqual([{ start: "2026-01-05", end: "2026-01-05" }, { start: "2026-12-12", end: "2026-12-16" }]);
});
it("一覧は自社だけを読み、最後の返却場所と、業務の写真の枚数を返す。URLは作らない", async () => {
  const items = await loadAttachmentSummaries("org", ["2026-12-16"]);
  expect(items).toEqual([{ date: "2026-12-16", driverId: "driver", photoCount: 6, places: [expect.objectContaining({ id: "new", name: "登録外の場所" })] }]);
  for (const table of ["vehicle_positions", "report_source_images", "vehicle_inspections"]) expect(mocks.filters).toContainEqual([table, "eq", "org_id", "org"]);
  expect(mocks.signed).toEqual([]);
});
it("1人1日の写真は本人に絞り、決まった順と項目名で返す。別会社の保存先には発行しない", async () => {
  const detail = await loadAttachmentDetail("org", "driver", "2026-12-16");
  expect(detail.photos.map(item => [item.group, item.label, item.url])).toEqual([
    ["report", "昼", "signed:org/driver/sheet.png"], ["end", "メーター", "signed:org/driver/meter.jpg"],
    ["end", "前", "signed:org/driver/f.jpg"], ["end", "左", "signed:org/driver/l.jpg"], ["end", "鍵を置いた場所", "signed:org/driver/k.jpg"],
    ["end", "メーター", null],
  ]);
  expect(mocks.filters).toContainEqual(["vehicle_inspections", "eq", "recorded_by", "driver"]);
  expect(mocks.filters).toContainEqual(["vehicle_positions", "eq", "driver_id", "driver"]);
});
