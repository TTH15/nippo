// 本番設定を読まず、外部接続なしのPostgresへ全マイグレーションを適用して、Base の受渡し記録を検証する。
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";

const container = `hakotora-base-handoffs-${process.pid}`;
const run = (args, input) => execFileSync("docker", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 1 << 26 });
const psql = ["exec", "-i", container, "psql", "-U", "postgres", "-Atq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"];
const sql = input => run(psql, input).trim();
const service = input => sql(`SET ROLE service_role; ${input}`);
const json = input => JSON.parse(service(input));
const fails = (input, pattern, note) => assert.throws(() => service(input), error => pattern.test(String(error.stderr)), note ?? input);
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ORG, ORG2, OP, ANN, BEN, OUT, OTHER, CAR, BAD, LOAN, FOREIGN, YARD, SLOT, YARD2, COURSE, S1, S2, JOB, DENT] =
  [1, 2, 10, 11, 12, 13, 14, 31, 32, 33, 34, 41, 42, 43, 51, 61, 62, 71, 35].map(id);
const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const day = n => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const quote = value => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;

let n = 100, photoNo = 0;
/** 担当者が保存した受渡し用の写真を用意する。 */
const photos = (angles = ["front", "right", "rear", "left"], owner = OP) => {
  const rows = angles.map(angle => ({ angle, path: `${ORG}/${owner}/handoff-${++photoNo}.jpg` }));
  sql(`INSERT INTO storage.objects(bucket_id,name) VALUES ${rows.map(p => `('vehicle-inspection-photos','${p.path}')`).join(",")}`);
  return rows;
};
const latest = vehicle => sql(`SELECT id FROM vehicle_handoffs WHERE vehicle_id='${vehicle}' AND org_id='${ORG}' ORDER BY seq DESC LIMIT 1`) || null;
const query = (input, { org = ORG, operator = OP, session = S1 } = {}) => `SELECT record_vehicle_handoff('${org}','${operator}','${session}',${quote(input)})`;
const input = change => ({ request_id: id(++n), vehicle_id: CAR, vehicle_moved: true, key_ids: [], handed_at: new Date().toISOString(), photos: [],
  expected_latest_id: latest(change.vehicle_id ?? CAR), ...change });
const give = (to, change = {}) => input({ to_driver_id: to, acknowledged: true, ...change });
const receive = (from, change = {}) => input({ from_party: from, place_id: YARD, ...change });
const save = value => service(query(value));
const holder = (vehicle, key) => service(`SELECT vehicle_holder('${ORG}','${vehicle}'${key ? `,'${key}'` : ""})`);
const counts = () => sql("SELECT (SELECT count(*) FROM vehicle_handoffs)||'/'||(SELECT count(*) FROM vehicle_handoff_keys)||'/'||(SELECT count(*) FROM vehicle_inspection_photos)||'/'||(SELECT count(*) FROM vehicle_positions)");
const snapshot = (org = ORG) => json(`SELECT base_snapshot('${org}','${today}')`);

try {
  run(["run", "--rm", "-d", "--pull", "never", "--network", "none", "--name", container, "-e", "POSTGRES_PASSWORD=fixture-only", "postgres:17"]);
  let ready = false;
  for (let attempt = 0; attempt < 60 && !ready; attempt++) {
    try { run(["exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]); ready = true; }
    catch { await new Promise(resolve => setTimeout(resolve, 250)); }
  }
  assert.ok(ready, "Postgres did not become ready");
  // Supabase が用意する役割と保管場所だけを、同じ名前で置く。
  sql(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text, created_at timestamptz DEFAULT now(), UNIQUE(bucket_id,name));
    GRANT USAGE ON SCHEMA storage TO service_role; GRANT ALL ON ALL TABLES IN SCHEMA storage TO service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;`);
  // 公開の順どおり、Base より後の日付のものを先に適用しても通ることを確かめる
  const isBase = file => /_base_/.test(file);
  const files = readdirSync("supabase/migrations").filter(file => file.endsWith(".sql")).sort((a, b) => isBase(a) - isBase(b) || a.localeCompare(b));
  sql(files.map(file => {
    const source = readFileSync(`supabase/migrations/${file}`, "utf8");
    return /^\s*BEGIN;/m.test(source) ? source : `BEGIN;\n${source}\nCOMMIT;`;
  }).join("\n;\n"));

  sql(`INSERT INTO organizations(id,name,code) VALUES ('${ORG}','試験運送','T1'),('${ORG2}','架空運輸','T2');
    INSERT INTO drivers(id,name,role,company_code,org_id,status,works_as_driver,phone) VALUES
      ('${OP}','担当','ADMIN','T1','${ORG}','active',false,null),('${ANN}','安藤 杏','DRIVER','T1','${ORG}','active',true,'090-0000-0001'),
      ('${BEN}','別府 勉','DRIVER','T1','${ORG}','active',true,null),('${OUT}','退職 者','DRIVER','T1','${ORG}','inactive',true,null),
      ('${OTHER}','他社 人','DRIVER','T2','${ORG2}','active',true,null);
    INSERT INTO vehicles(id,owner_org_id,manufacturer,brand,number_prefix,number_class,number_hiragana,number_numeric,is_unavailable,unavailable_reason,purchase_cost) VALUES
      ('${CAR}','${ORG}','スズキ','エブリイ','京都','480','り','1024',false,null,987654),('${BAD}','${ORG}','日産','クリッパー','京都','480','り','6139',true,'故障',0),
      ('${LOAN}','${ORG2}','ホンダ','N-VAN','神戸','480','れ','5280',false,null,0),('${FOREIGN}','${ORG2}','ホンダ','N-VAN','神戸','480','れ','5281',false,null,0);
    INSERT INTO vehicle_loans(vehicle_id,loan_date,borrower_org_id) SELECT '${LOAN}',d::date,'${ORG}' FROM unnest(ARRAY['${day(0)}','${day(1)}','${day(3)}']) d;
    INSERT INTO map_places(id,org_id,name,lat,lng) VALUES ('${YARD}','${ORG}','伏見車庫',34.9,135.7),('${YARD2}','${ORG2}','他社車庫',34,135);
    INSERT INTO parking_slots(id,org_id,place_id,label,geometry,lat,lng) VALUES ('${SLOT}','${ORG}','${YARD}','A3','{}',34.91,135.71);
    INSERT INTO base_sessions(id,org_id,driver_id,device_id) VALUES ('${S1}','${ORG}','${OP}','${id(81)}'),('${S2}','${ORG2}','${OTHER}','${id(82)}');
    INSERT INTO courses(id,name,org_id,meeting_time) VALUES ('${COURSE}','試験便','${ORG}','08:30');
    INSERT INTO shifts(shift_date,course_id,driver_id,vehicle_id,org_id) SELECT d::date,'${COURSE}','${ANN}','${CAR}','${ORG}' FROM unnest(ARRAY['${day(0)}','${day(1)}','${day(2)}','${day(4)}']) d;
    INSERT INTO spot_jobs(id,org_id,title,job_date,meeting_time,created_by) VALUES ('${JOB}','${ORG}','単発','${day(0)}','07:15','${OP}');
    INSERT INTO spot_job_members(job_id,driver_id,vehicle_id) VALUES ('${JOB}','${BEN}','${BAD}');`);

  // ---- 一覧 ----
  const first = snapshot();
  const car = (data, vehicle) => data.vehicles.find(v => v.id === vehicle);
  assert.deepEqual(first.vehicles.map(v => v.id).sort(), [CAR, BAD, LOAN].sort(), "自社の車と、今日借りている車だけ");
  assert.deepEqual(car(first, CAR).keys.map(k => k.label), ["本鍵", "スペア"]);
  assert.deepEqual(car(snapshot(), CAR).keys, car(first, CAR).keys, "読み直しても鍵を増やさない");
  assert.equal(car(first, BAD).condition, "broken");
  assert.deepEqual(car(first, LOAN).borrowed, { company: "架空運輸", until: day(1) }, "続けて借りる最後の日まで");
  assert.doesNotMatch(JSON.stringify(first), /987654|cost|lease|recovery/, "金額の項目を返さない");
  assert.deepEqual(first.assignments, [
    { vehicleId: BAD, personId: BEN, startsAt: "07:15", untilOn: today }, { vehicleId: CAR, personId: ANN, startsAt: "08:30", untilOn: day(2) }]);
  assert.deepEqual(first.people.map(p => p.name).sort(), ["別府 勉", "安藤 杏"].sort());
  assert.deepEqual(first.places, [{ id: YARD, name: "伏見車庫", slots: [{ id: SLOT, label: "A3" }] }]);
  assert.doesNotMatch(JSON.stringify(first), /phone|090-/, "名簿の電話番号は一覧に含めない");
  const contact = (vehicle = CAR, org = ORG) => service(`SELECT base_vehicle_contact('${org}','${vehicle}')`);
  const [main, spare] = car(first, CAR).keys.map(k => k.id);
  const loanKey = car(first, LOAN).keys[0].id;

  // ---- 渡す → 受け取る → 次の人へ渡す ----
  assert.equal(holder(CAR), "unknown", "記録がない車を会社にあるとは見なさない");
  fails(query(give(ANN)), /BHO03/, "必須の人は写真なしで渡せない");
  fails(query(give(ANN, { photos: photos(["front", "right", "rear"]) })), /BHO03/);
  const before = counts();
  const gave = give(ANN, { key_ids: [main, spare], photos: photos(["front", "right", "rear", "left", "extra:1"]), due_back_on: day(2), note: " すり傷 " });
  const g1 = save(gave);
  assert.equal(save({ ...gave, expected_latest_id: null }), g1, "応答が届かなかった再送で二重に作らない");
  assert.deepEqual([JSON.parse(contact()), contact(CAR, ORG2), contact(BAD)], [{ personId: ANN, phone: "090-0000-0001" }, "", ""], "電話番号は、いま持っている人の分だけ");
  assert.deepEqual([holder(CAR), holder(CAR, main), counts()], [ANN, ANN, "1/2/5/0"], before);
  assert.equal(sql(`SELECT phase||recorded_by FROM vehicle_inspections WHERE handoff_id='${g1}'`), `pre${OP}`);
  fails(query({ ...gave, vehicle_id: BAD }), /22023/, "別の車に同じ再送番号は使えない");
  fails(query(give(BEN, { photos: photos() })), /22023/, "人が持っている車は、受け取ってから渡す");
  fails(query(receive(BEN, { photos: photos() })), /22023/, "持っていない人からは受け取れない");
  fails(query(receive(ANN, { place_id: null, photos: photos() })), /22023/, "駐車場所なしの返却はできない");
  fails(query(receive(ANN, { place_id: YARD2, photos: photos() })), /BHO04/, "他社の車庫は選べない");
  const r1 = save(receive(ANN, { slot_id: SLOT, key_ids: [main], photos: photos() }));
  assert.deepEqual([holder(CAR), holder(CAR, main), holder(CAR, spare)], ["company", "company", ANN], "車だけ戻り、スペアが残った状態");
  assert.equal(sql(`SELECT place_name||'|'||lat||'|'||kind||'|'||source FROM vehicle_positions WHERE client_key='handoff:${r1}'`), "伏見車庫 A3|34.91|parked|manual");
  service(`SELECT set_driver_handoff_photo_requirement('${ORG}','${BEN}',false,true)`);
  fails(query(give(BEN, { key_ids: [spare] })), /22023/, "別の人が持っている鍵は渡せない");
  const g2 = save(give(BEN, { key_ids: [main] }));
  assert.equal(holder(CAR), BEN, "任意の人には写真なしで渡せる");
  save(input({ from_party: ANN, vehicle_moved: false, key_ids: [spare] }));
  assert.deepEqual([holder(CAR), holder(CAR, spare)], [BEN, "company"], "鍵だけの返却は車の持ち主を変えない");
  fails(query(input({ from_party: ANN, vehicle_moved: false })), /22023/);

  // ---- 競合と途中失敗 ----
  const mark = counts();
  fails(query(receive(BEN, { expected_latest_id: g2 })), /BHO01/, "先に記録された分を見ていない");
  const [used] = JSON.parse(sql(`SELECT vehicle_handoff_json(h)->'photos' FROM vehicle_handoffs h WHERE id='${r1}'`));
  fails(query(receive(BEN, { photos: [used] })), /BHO03/, "使用済みの写真を使い回せない");
  fails(query(receive(BEN, { photos: [{ angle: "front", path: `${ORG}/${OP}/handoff-none.jpg` }] })), /BHO03/, "保存されていない写真");
  fails(query(receive(BEN, { photos: photos(["front"], ANN) })), /BHO03/, "ほかの人が保存した写真");
  const aged = photos(); sql(`UPDATE storage.objects SET created_at=now()-interval '6 days 1 hour' WHERE name='${aged[0].path}'`);
  fails(query(receive(BEN, { photos: aged })), /BHO03/, "まもなく片付ける写真は使わず、送り直してもらう");
  fails(query(receive(BEN, { key_ids: [loanKey] })), /BHO04/, "ほかの車の鍵");
  fails(query(receive(BEN), { session: S2 }), /42501/, "他人のログイン");
  assert.equal(counts(), mark, "失敗したら何も残らない");
  const race = await Promise.allSettled(Array.from({ length: 6 }, () => receive(BEN)).map(value =>
    promisify(execFile)("docker", ["exec", container, "psql", "-U", "postgres", "-Atq", "-v", "ON_ERROR_STOP=1", "-c", query(value)])));
  assert.equal(race.filter(r => r.status === "fulfilled").length, 1, "同時に記録しても1件だけ");

  // ---- 訂正と取り消し ----
  const r2 = latest(CAR);
  const fix = change => ({ ...receive(BEN), corrects_id: r2, correction_reason: "場所違い", ...change });
  fails(query(fix({ corrects_id: r1 })), /BHO01/, "直せるのは最新の記録だけ");
  fails(query(fix({ correction_reason: " " })), /22023/, "理由が必須");
  fails(query(fix({ from_party: null, to_driver_id: ANN, place_id: null })), /22023/, "向きは変えられない");
  const f1 = save(fix({ slot_id: SLOT }));
  assert.equal(sql(`SELECT (SELECT handed_at FROM vehicle_handoffs WHERE id='${f1}')=(SELECT handed_at FROM vehicle_handoffs WHERE id='${r2}')`), "t", "起きた時刻は変えない");
  assert.equal(sql(`SELECT string_agg(client_key,',') FROM vehicle_positions WHERE client_key IN ('handoff:${r2}','handoff:${f1}')`), `handoff:${f1}`, "地図には直した場所だけ");
  save(input({ corrects_id: f1, correction_reason: "車両違い", cancelled: true }));
  assert.equal(holder(CAR), BEN, "取り消すと、ひとつ前へ戻る");
  assert.equal(sql(`SELECT count(*) FROM vehicle_handoffs WHERE id IN ('${r2}','${f1}')`), "2", "元の記録は履歴に残る");

  // ---- 故障中・借用車・他社 ----
  fails(query(give(BEN, { vehicle_id: BAD })), /BHO02/, "故障中は渡せない");
  save(receive(BEN, { vehicle_id: BAD }));
  assert.equal(holder(BAD), "company", "故障中でも受け取れる");
  fails(query(give(BEN, { vehicle_id: FOREIGN })), /BHO04/, "借りていない他社の車");
  fails(query(give(OTHER)), /BHO04/, "他社の人");
  fails(query(give(OUT)), /BHO04/, "退職した人");
  save(give(BEN, { vehicle_id: LOAN, key_ids: [loanKey] }));
  sql(`DELETE FROM vehicle_loans WHERE vehicle_id='${LOAN}'`);
  assert.equal(car(snapshot(), LOAN).id, LOAN, "期間を過ぎても、返ってくるまでは出す");
  save(receive(BEN, { vehicle_id: LOAN, key_ids: [loanKey] }));
  assert.equal(car(snapshot(), LOAN), undefined, "返ったら一覧から外れる");
  fails(query(give(BEN, { vehicle_id: LOAN })), /BHO04/);
  assert.deepEqual([snapshot(ORG2).handoffs, JSON.parse(service(`SELECT base_vehicle_history('${ORG2}','${LOAN}',NULL,20)`))], [[], []], "貸した会社に、借りた会社の記録は見えない");

  // ---- 端末の時計・履歴・鍵・削除 ----
  const late = save(receive(BEN, { handed_at: new Date(Date.now() + 3600_000).toISOString(), key_ids: [main] }));
  assert.equal(sql(`SELECT handed_at<=now() FROM vehicle_handoffs WHERE id='${late}'`), "t", "未来の時刻を残さない");
  save(give(BEN, { handed_at: "2026-01-05T00:00:00Z", key_ids: [main] }));
  assert.equal(holder(CAR), BEN, "時計が遅れた端末の記録でも、記録した順で決まる");
  const page = json(`SELECT base_vehicle_history('${ORG}','${CAR}',NULL,3)`);
  const next = json(`SELECT base_vehicle_history('${ORG}','${CAR}','${page[2].id}',50)`);
  assert.equal(page.length + next.length, Number(sql(`SELECT count(*) FROM vehicle_handoffs WHERE vehicle_id='${CAR}'`)));
  assert.deepEqual(next.at(-1).photos.map(p => p.angle), ["front", "right", "rear", "left", "extra:1"]);
  const third = service(`SELECT save_vehicle_key('${ORG}','${CAR}',' 予備 ',NULL)`);
  fails(`SELECT save_vehicle_key('${ORG}','${CAR}','予備',NULL)`, /23505/);
  fails(`SELECT save_vehicle_key('${ORG2}','${CAR}',NULL,'${third}')`, /BHO04/);
  service(`SELECT save_vehicle_key('${ORG}','${CAR}',NULL,'${third}')`);
  assert.equal(car(snapshot(), CAR).keys.length, 2);
  sql(`DELETE FROM spot_jobs; DELETE FROM drivers WHERE id='${BEN}'`);
  assert.equal(holder(CAR), "removed:別府 勉", "メンバーを削除しても、会社が持っていることにはならない");
  assert.equal(snapshot().people.find(p => p.id === "removed:別府 勉").active, false);
  fails(query(receive("removed:別人")), /22023/);
  save(receive("removed:別府 勉", { key_ids: [main] }));
  assert.equal(holder(CAR), "company");
  service(`DELETE FROM map_places WHERE id='${YARD}'`);
  assert.equal(json(`SELECT base_vehicle_history('${ORG}','${CAR}',NULL,1)`)[0].placeName, "伏見車庫");

  // ---- 傷の台帳 ----
  const damages = (vehicle = CAR, org = ORG) => json(`SELECT base_vehicle_damages('${org}','${vehicle}')`);
  const marked = (mark, angles) => { const rows = photos([...(angles ?? ["front", "right", "rear", "left"]), "extra:1"]); rows.at(-1).mark = { angle: "left", x: 0.25, y: 0.5, is_new: true, note: " こすった ", ...mark }; return rows; };
  sql(`INSERT INTO map_places(id,org_id,name,lat,lng) VALUES ('${YARD}','${ORG}','伏見車庫',34.9,135.7);
    INSERT INTO vehicles(id,owner_org_id,number_numeric) VALUES ('${DENT}','${ORG}','815')`);
  const on = change => ({ vehicle_id: DENT, ...change });
  save(give(ANN, on({ photos: marked({ is_new: false, note: "" }) })));
  assert.deepEqual(damages().length, 0, "ほかの車の傷は混ざらない");
  assert.deepEqual(damages(DENT).map(d => [d.isNew, d.since, d.holders, d.note]), [[false, null, [], ""]], "前からあった傷に期間は付けない");
  const back = save(receive(ANN, on({ photos: marked({}) })));
  const [dent] = damages(DENT);
  assert.deepEqual([dent.angle, dent.x, dent.y, dent.note, dent.isNew], ["left", 0.25, 0.5, "こすった", true]);
  assert.deepEqual(dent.holders, [{ id: ANN, name: "安藤 杏" }], "前回の写真から今回までの持ち主");
  assert.equal(dent.since, json(`SELECT to_jsonb(handed_at) FROM vehicle_handoffs WHERE vehicle_id='${DENT}' ORDER BY seq LIMIT 1`));
  assert.ok(dent.viewPath !== dent.path && dent.path.includes("/handoff-"));
  service(`SELECT set_driver_handoff_photo_requirement('${ORG}','${ANN}',false,true)`);
  save(give(ANN, on())); save(receive(ANN, on()));
  const parked = save(give(ANN, on({ photos: marked({ angle: "right" }) })));
  assert.deepEqual(damages(DENT).find(d => d.angle === "right").holders, [null, { id: ANN, name: "安藤 杏" }], "写真のない受渡しをはさむと、会社にあった間も含めて広がる");
  for (const bad of [{ angle: "front", x: 2 }, { angle: "top" }]) fails(query(receive(ANN, on({ photos: marked(bad) }))), /23514|22023/);
  fails(query(receive(ANN, on({ photos: marked({}, ["front"]) }))), /22023/, "印を付けた向きの車体写真が要る");
  fails(query({ ...give(ANN, on({ photos: marked({}) })), corrects_id: parked, correction_reason: "x" }), /22023/, "訂正では傷を増やさない");
  const kept = damages(DENT).length;
  const fixed = save({ ...give(ANN, on()), corrects_id: parked, correction_reason: "写真違い" });
  assert.equal(damages(DENT).length, kept, "訂正しても傷は残る");
  save(input(on({ corrects_id: fixed, correction_reason: "車両違い", cancelled: true })));
  assert.equal(damages(DENT).some(d => d.angle === "right"), false, "記録を取り消したら、そこで見つけた傷も外れる");
  assert.ok(damages(DENT).some(d => d.id === dent.id) && back);
  // 見つけた受渡しの「渡した人」を直したら、期間の持ち主も直した人になる（CAL は最初の記録で前の持ち主が分からない）
  const CAL = id(36); sql(`INSERT INTO vehicles(id,owner_org_id,number_numeric) VALUES ('${CAL}','${ORG}','816'); INSERT INTO drivers(id,name,role,company_code,org_id,status,works_as_driver) VALUES ('${id(15)}','千葉 蓮','DRIVER','T1','${ORG}','active',true)`);
  const cal = change => ({ vehicle_id: CAL, ...change });
  service(`SELECT set_driver_handoff_photo_requirement('${ORG}','${id(15)}',false,true)`);
  save(receive(null, cal({ from_party: id(15), photos: photos() })));
  const wrong = save(give(ANN, cal())); void wrong;
  const found = save(receive(ANN, cal({ photos: marked({}) })));
  assert.deepEqual(damages(CAL)[0].holders.map(h => h?.name ?? null), [null, "安藤 杏"]);
  save({ ...receive(id(15), cal()), corrects_id: found, correction_reason: "相手違い" });
  assert.ok(damages(CAL)[0].holders.some(h => h?.name === "千葉 蓮"), "直したあとの人を示す");
  const close = (as, { org = ORG, vehicle = DENT } = {}) => `SELECT close_vehicle_damage('${org}','${org === ORG ? OP : OTHER}','${vehicle}','${dent.id}','${as}')`;
  fails(close("repaired", { org: ORG2 }), /BHO04/, "他社の傷"); fails(close("repaired", { vehicle: CAR }), /BHO04/); fails(close("lost"), /22023/);
  assert.equal(service(close("repaired")), dent.id); assert.equal(service(close("repaired")), dent.id, "再送しても同じ結果"); fails(close("mistake"), /BHO04/);
  assert.equal(damages(DENT).some(d => d.id === dent.id), false);
  assert.equal(sql(`SELECT closed_as||closed_by_name FROM vehicle_damages WHERE id='${dent.id}'`), "repaired担当", "直した記録は残る");
  fails("UPDATE vehicle_damages SET note='x'", /permission denied/); fails("DELETE FROM vehicle_damages", /permission denied/);

  service(`SELECT set_driver_handoff_photo_requirement('${ORG}','${ANN}',true,false)`);

  // ---- 設定・後片付け・直接アクセス ----
  assert.equal(json(`SELECT driver_settings_overview('${ORG}',true,true)`).drivers.find(d => d.id === ANN).handoffPhoto, true);
  fails(`SELECT set_driver_handoff_photo_requirement('${ORG}','${ANN}',false,false)`, /40001/);
  fails(`SELECT set_driver_handoff_photo_requirement('${ORG2}','${ANN}',false,true)`, /P0002/);
  sql(`UPDATE storage.objects SET created_at=now()-interval '8 days'; INSERT INTO storage.objects(bucket_id,name,created_at) VALUES ('vehicle-inspection-photos','${ORG}/${OP}/1-work.jpg','2020-01-01')`);
  const unused = service("SELECT unused_handoff_photos(500)").split("\n");
  assert.ok(unused.length > 0 && unused.every(name => name.includes("/handoff-")), "稼働の写真には触れない");
  assert.equal(sql(`SELECT count(*) FROM vehicle_inspection_photos WHERE photo_path IN (${unused.map(name => `'${name}'`).join(",")})`), "0", "使用中の写真は残す");
  for (const table of ["vehicle_handoffs", "vehicle_handoff_keys"]) {
    fails(`UPDATE ${table} SET org_id=org_id`, /permission denied/); fails(`DELETE FROM ${table}`, /permission denied/);
  }
  for (const role of ["anon", "authenticated"]) {
    for (const table of ["vehicle_keys", "vehicle_handoffs", "vehicle_handoff_keys", "vehicle_damages", "vehicle_handoffs_effective"]) {
      assert.throws(() => sql(`SET ROLE ${role}; SELECT * FROM ${table}`), error => /permission denied/.test(String(error.stderr)), `${role} ${table}`);
    }
    assert.throws(() => sql(`SET ROLE ${role}; SELECT base_snapshot('${ORG}','${today}')`), error => /permission denied/.test(String(error.stderr)));
  }
  console.log("Base 受渡し: 渡す・返却・次の人、鍵だけ、二重送信、同時記録、競合、途中失敗、訂正・取り消し、故障中、借用車、他社の車/人/鍵/車庫/写真の拒否、メンバー削除、傷の期間・持ち主・取り消し・修理、写真の後片付け、直接アクセスの拒否を確認");
} finally {
  try { run(["rm", "-f", container]); } catch { /* 起動失敗時も他のコンテナへ触れない */ }
}
