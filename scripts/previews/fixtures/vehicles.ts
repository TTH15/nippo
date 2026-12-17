// 車両一覧（本番 /admin/vehicles のページ本体）用の架空データ。認証・DB・APIには接続しない。
import { loanDays, readUnavailability, UNAVAILABILITY_PATH, writeUnavailability, type PreviewLoan } from "./unavailability";
import { nextDay } from "@/lib/vehicleUnavailability";
import { todayJST } from "@/lib/date";
import type { PreviewFixture } from "@/lib/preview/fixtureStore";
import { deduplicateMeterReports } from "@/lib/dailyReportGrouping";

export type MockVehicle = {
  id: string;
  created_at: string;
  manufacturer: string | null;
  brand: string | null;
  model_code: string | null;
  model_key?: string | null;
  body_color: string | null;
  part_colors?: Record<string, string>;
  is_disposed: boolean;
  is_unavailable: boolean;
  unavailable_reason: string | null;
  is_ev: boolean;
  number_prefix: string | null;
  number_class: string | null;
  number_hiragana: string | null;
  number_numeric: string | null;
  plate_color: string;
  current_mileage: number;
  last_oil_change_mileage: number;
  oil_change_interval: number;
  purchase_cost: number;
  purchase_cost_items: null;
  lease_cost: number;
  monthly_insurance: number;
  recovery_start_month: null;
  recovery_carryover: number;
  image_url: null;
  image_focus_x: number;
  image_focus_y: number;
  next_shaken_date: string | null;
  jibaiseki_renewal_month: string | null;
  vehicle_drivers: Array<{ driver_id: string; drivers: { id: string; name: string } }>;
  driver_link_ids: string[];
};

export const previewDrivers = [
  { id: "driver-1", name: "佐藤 翔太" },
  { id: "driver-2", name: "高橋 健太" },
  { id: "driver-3", name: "田中 美咲" },
];

const base = {
  is_disposed: false, is_unavailable: false, unavailable_reason: null, is_ev: false, plate_color: "black",
  purchase_cost_items: null, monthly_insurance: 0, recovery_start_month: null, recovery_carryover: 0,
  image_url: null, image_focus_x: 50, image_focus_y: 50, next_shaken_date: null, jibaiseki_renewal_month: null,
  oil_change_interval: 3000, lease_cost: 35000,
} as const;

function linked(driver: (typeof previewDrivers)[number] | undefined) {
  return driver
    ? { vehicle_drivers: [{ driver_id: driver.id, drivers: driver }], driver_link_ids: [driver.id] }
    : { vehicle_drivers: [], driver_link_ids: [] };
}

export const seedVehicles: MockVehicle[] = [
  {
    ...base, id: "ffffffff-ffff-4fff-8fff-000000000001", created_at: "2026-07-03T09:00:00+09:00",
    manufacturer: "ダイハツ", brand: "ハイゼットカーゴ", model_code: "S700V", body_color: "#d7d9d8",
    number_prefix: "大阪", number_class: "480", number_hiragana: "り", number_numeric: "1201",
    current_mileage: 149030, last_oil_change_mileage: 148692, purchase_cost: 240000,
    next_shaken_date: "2026-11-20", jibaiseki_renewal_month: "2026-11", ...linked(previewDrivers[0]),
  },
  {
    // ID は次の車両より大きいが、登録日時が古いので先に表示される確認用データ。
    ...base, id: "ffffffff-ffff-4fff-8fff-000000000002", created_at: "2026-07-08T09:00:00+09:00",
    manufacturer: "スズキ", brand: "エブリイ", model_code: "DA17V", body_color: "#ffffff",
    number_prefix: "京都", number_class: "481", number_hiragana: "り", number_numeric: "6290",
    current_mileage: 140000, last_oil_change_mileage: 140000, purchase_cost: 0, ...linked(previewDrivers[1]),
  },
  {
    ...base, id: "00000000-0000-4000-8000-000000000003", created_at: "2026-07-12T09:00:00+09:00",
    manufacturer: "スズキ", brand: "エブリイ", model_code: "EBD-DA64V", body_color: "#272b30",
    number_prefix: "京都", number_class: "480", number_hiragana: "れ", number_numeric: "2752",
    current_mileage: 86200, last_oil_change_mileage: 84000, purchase_cost: 180000, ...linked(previewDrivers[2]),
  },
  {
    ...base, id: "00000000-0000-4000-8000-000000000004", created_at: "2026-07-05T09:00:00+09:00",
    manufacturer: "ホンダ", brand: "N-VAN", model_code: "JJ1", body_color: "#ffffff",
    is_unavailable: true, unavailable_reason: "修理中",
    number_prefix: "大阪", number_class: "480", number_hiragana: "り", number_numeric: "4810",
    current_mileage: 72000, last_oil_change_mileage: 70000, purchase_cost: 0, ...linked(undefined),
  },
];

const longNameVehicles: MockVehicle[] = [
  {
    ...seedVehicles[0], id: "00000000-0000-4000-8000-00000000long",
    manufacturer: "メルセデス・ベンツ・ジャパン合同会社", brand: "スプリンター ロングホイールベース ハイルーフ 特装仕様",
    model_code: "W907-LWB-HR-2026-SPECIAL", unavailable_reason: null,
  },
  {
    ...seedVehicles[3], id: "00000000-0000-4000-8000-0000000long2",
    is_unavailable: true,
    unavailable_reason: "事故修理のため長期入庫中。復帰予定は未定で、代車の手配を検討している（板金塗装と足回り交換）",
  },
  seedVehicles[1],
];

function manyVehicles(count: number): MockVehicle[] {
  const models = [
    ["ダイハツ", "ハイゼットカーゴ", "S700V"], ["スズキ", "エブリイ", "DA17V"], ["ホンダ", "N-VAN", "JJ1"], ["日産", "クリッパー", "DR17V"],
  ];
  const colors = ["#ffffff", "#d7d9d8", "#272b30", "#c8102e"];
  return Array.from({ length: count }, (_, i) => {
    const [manufacturer, brand, model_code] = models[i % models.length];
    return {
      ...base, id: `00000000-0000-4000-8000-${String(1000 + i).padStart(12, "0")}`,
      created_at: new Date(Date.parse("2025-01-10T09:00:00+09:00") + i * 86400000 * 9).toISOString(),
      manufacturer, brand, model_code, body_color: colors[i % colors.length],
      is_unavailable: i % 11 === 5, unavailable_reason: i % 11 === 5 ? "車検中" : null, is_ev: i % 13 === 7,
      number_prefix: i % 2 ? "京都" : "大阪", number_class: "480", number_hiragana: "りれろわ"[i % 4], number_numeric: String(1000 + ((i * 617) % 9000)),
      current_mileage: 20000 + i * 3100, last_oil_change_mileage: 18000 + i * 3100, purchase_cost: i % 3 ? 0 : 150000,
      ...linked(previewDrivers[i % 4 === 3 ? 99 : i % 3]),
    };
  });
}

type State = { vehicles: MockVehicle[]; colors: string[]; loans: PreviewLoan[]; failNext: boolean };

const PAGE_SIZE = 20;

export const vehiclesFixture: PreviewFixture<State> = {
  id: "vehicles",
  title: "車両",
  pathname: "/admin/vehicles",
  scenarios: {
    normal: { label: "通常", description: "4台。使用不可・未紐付け・オイル交換間近を含む" },
    empty: { label: "0件", description: "車両が1台も登録されていない" },
    "long-name": { label: "長い名前", description: "長いメーカー名・車種名・使用不可理由での折返し" },
    large: { label: "大量", description: "45台。20台ずつの追加読み込み" },
    "save-error": { label: "使えない期間の保存失敗", description: "最初の保存に失敗し、次で成功" },
    "meter-duplicates": { label: "C1/C2のメーター", description: "同じ読取値を1件にまとめ、前回との差を確認" },
  },
  createState: ({ scenario }) => ({
    vehicles: (scenario === "empty" ? [] : scenario === "long-name" ? longNameVehicles : scenario === "large" ? manyVehicles(45) : seedVehicles).map((v, index) => ({ ...v, ...(scenario === "meter-duplicates" && index === 0 ? { current_mileage: 149100 } : {}) })),
    colors: ["#ffffff", "#272b30", "#d7d9d8"],
    loans: ["normal", "save-error"].includes(scenario) ? loanDays(seedVehicles[1].id, nextDay(todayJST(), -1), nextDay(todayJST(), 6), null) : [],
    failNext: scenario === "save-error",
  }),
  read: (state, { path, params }, { driver, scenario }) => {
    const canViewCost = driver.capabilities.includes("can_view_vehicle_cost");
    if (path === "/api/admin/vehicles/check-number") return { vehicles: state.vehicles.filter(v =>
      !v.is_disposed && v.number_prefix === params.get("numberPrefix") && v.number_class === params.get("numberClass") &&
      v.number_hiragana === params.get("numberHiragana") && v.number_numeric === params.get("numberNumeric")
    ).map(v => ({ id: v.id, manufacturer: v.manufacturer, brand: v.brand })) };
    if (path === "/api/admin/vehicles") {
      const cursor = Number(params.get("cursor") ?? "0") || 0;
      const limit = Number(params.get("limit") ?? String(PAGE_SIZE)) || PAGE_SIZE;
      const page = state.vehicles.slice(cursor, cursor + limit).map(v => ({ ...v }));
      const hasMore = cursor + limit < state.vehicles.length;
      return { vehicles: page, canViewCost, availabilitySupported: true, hasMore, nextCursor: hasMore ? String(cursor + limit) : undefined };
    }
    if (path === UNAVAILABILITY_PATH) return readUnavailability(state);
    if (path === "/api/admin/org/vehicle-colors") return { colors: state.colors };
    if (path === "/api/admin/users" && params.get("all") === "1") return { drivers: previewDrivers };
    if (path === "/api/admin/vehicles/recovery") {
      return { canViewCost, recovery: Object.fromEntries(state.vehicles.map((v) => [v.id, { recovered: 0, remaining: v.purchase_cost }])) };
    }
    if (/^\/api\/admin\/vehicles\/[^/]+\/meter-logs$/.test(path)) {
      if (scenario !== "meter-duplicates") return { logs: [] };
      const vehicleId = path.split("/")[4];
      if (vehicleId !== seedVehicles[0].id) return { logs: [] };
      const end = params.get("end") ?? new Date().toISOString().slice(0, 10);
      const day = (offset: number) => new Date(Date.parse(`${end}T12:00:00Z`) + offset * 86400_000).toISOString().slice(0, 10);
      const rows = [
        { report_date: day(-2), meter_value: 149000 },
        { report_date: day(-1), meter_value: 149063 },
        { report_date: day(-1), meter_value: 149063 },
        { report_date: day(0), meter_value: 149100 },
      ].map(row => ({ ...row, driver_id: previewDrivers[0].id, vehicle_id: vehicleId }));
      return { logs: deduplicateMeterReports(rows).map(row => ({ report_date: row.report_date, meter_value: row.meter_value, driver: { ...previewDrivers[0], display_name: null } })) };
    }
    // プレート長押しの詳細シート。位置は架空の「稼働中・退勤打刻」を1件だけ返す
    const detail = path.match(/^\/api\/admin\/vehicles\/([^/]+)\/detail$/);
    if (detail) {
      const vehicle = state.vehicles.find((v) => v.id === detail[1]);
      if (!vehicle) return undefined;
      return {
        vehicle: {
          ...vehicle,
          position: {
            at: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
            source: "punch",
            kind: "checkin",
            placedBy: "",
            note: null,
            placeName: null,
            sessionStatus: "open",
            driverName: "佐藤 翔太",
          },
        },
      };
    }
    return undefined;
  },
  write: (state, { path, method, body }) => {
    if (path === UNAVAILABILITY_PATH) return writeUnavailability(state, body, { canDetach: true });
    if (path === "/api/admin/vehicles" && method === "POST") {
      const driverIds = Array.isArray(body.driverIds) ? (body.driverIds as string[]) : [];
      const created: MockVehicle = {
        ...base,
        id: `00000000-0000-4000-8000-${String(state.vehicles.length + 10).padStart(12, "0")}`,
        created_at: new Date(Date.parse("2026-09-01T09:00:00+09:00") + state.vehicles.length * 1000).toISOString(),
        manufacturer: (body.manufacturer as string) ?? null, brand: (body.brand as string) ?? null,
        model_key: (body.modelKey as string) ?? null,
        part_colors: (body.partColors as Record<string, string>) ?? {},
        model_code: (body.modelCode as string) ?? null, body_color: (body.bodyColor as string) ?? null,
        is_disposed: !!body.isDisposed, is_unavailable: false, unavailable_reason: null, is_ev: !!body.isEv,
        number_prefix: (body.numberPrefix as string) ?? null, number_class: (body.numberClass as string) ?? null,
        number_hiragana: (body.numberHiragana as string) ?? null, number_numeric: (body.numberNumeric as string) ?? null,
        plate_color: (body.plateColor as string) ?? "black",
        current_mileage: Number(body.currentMileage) || 0, last_oil_change_mileage: Number(body.lastOilChangeMileage) || 0,
        oil_change_interval: Number(body.oilChangeInterval) || 3000, purchase_cost: Number(body.purchaseCost) || 0,
        lease_cost: Number(body.leaseCost) || 35000, monthly_insurance: Number(body.monthlyInsurance) || 0,
        recovery_carryover: Number(body.recoveryCarryover) || 0,
        next_shaken_date: (body.nextShakenDate as string) ?? null, jibaiseki_renewal_month: (body.jibaisekiRenewalMonth as string) ?? null,
        vehicle_drivers: previewDrivers.filter((d) => driverIds.includes(d.id)).map((d) => ({ driver_id: d.id, drivers: d })),
        driver_link_ids: driverIds,
      };
      state.vehicles.push(created);
      return { vehicle: created };
    }
    const match = path.match(/^\/api\/admin\/vehicles\/([^/]+)$/);
    if (match && method === "PUT") {
      const target = state.vehicles.find((v) => v.id === match[1]);
      if (!target) return undefined;
      if (typeof body.manufacturer === "string") target.manufacturer = body.manufacturer;
      if (typeof body.brand === "string") target.brand = body.brand;
      if (body.partColors && typeof body.partColors === "object") target.part_colors = body.partColors as Record<string, string>;
      for (const [from, to] of [["modelCode", "model_code"], ["modelKey", "model_key"], ["bodyColor", "body_color"], ["nextShakenDate", "next_shaken_date"], ["numberPrefix", "number_prefix"], ["numberClass", "number_class"], ["numberHiragana", "number_hiragana"], ["numberNumeric", "number_numeric"]] as const) {
        if (from in body) target[to] = (body[from] as string) || null;
      }
      if (typeof body.currentMileage === "number") target.current_mileage = body.currentMileage;
      return { ok: true };
    }
    if (match && method === "DELETE") {
      state.vehicles = state.vehicles.filter((v) => v.id !== match[1]);
      return { ok: true };
    }
    if (path === "/api/admin/org/vehicle-colors") {
      if (typeof body.color === "string" && !state.colors.includes(body.color)) state.colors.push(body.color);
      if (Array.isArray(body.colors)) state.colors = body.colors as string[];
      return { ok: true };
    }
    return undefined;
  },
};
