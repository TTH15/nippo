// 本番設定を読まず、外部接続なしのPostgresへ全マイグレーションを適用して、業務の終わりの保存を検証する。
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";

const container = `hakotora-work-finish-${process.pid}`;
const run = (args, input) => execFileSync("docker", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 1 << 26 });
const psql = ["exec", "-i", container, "psql", "-U", "postgres", "-Atq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"];
const sql = input => run(psql, input).trim();
const service = input => sql(`SET ROLE service_role; ${input}`);
const json = input => JSON.parse(service(input));
const fails = (input, pattern, note) => assert.throws(() => service(input), error => pattern.test(String(error.stderr)), note ?? input);
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ORG, ORG2, ANN, BEN, CAR, YARD] = [1, 2, 11, 12, 31, 41].map(id);
const quote = value => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
const ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString();
const angles = ["front", "right", "rear", "left"];
const shots = tag => angles.map(angle => ({ angle, path: `${tag}/${angle}` }));

let n = 100;
const start = (change = {}) => {
  const row = { id: id(++n), purpose: "work", status: "open", started_at: ago(480), ended_at: null, ...change };
  sql(`INSERT INTO vehicle_sessions(id,vehicle_id,org_id,recorded_by,purpose,status,started_at,ended_at)
    VALUES ('${row.id}','${CAR}','${ORG}','${ANN}','${row.purpose}','${row.status}','${row.started_at}',${row.ended_at ? `'${row.ended_at}'` : "NULL"})`);
  return row.id;
};
const who = (session, { org = ORG, driver = ANN } = {}) => `'${org}','${driver}','${session}'`;
const inspect = (session, change, as) => `SELECT record_work_end_inspection(${who(session, as)},${quote({ method: "qr", close: false, photos: shots("a"), ...change })})`;
const inspectionOf = session => sql(`SELECT id FROM vehicle_inspections WHERE session_id='${session}' AND phase='post'`);
const finish = (session, change, { inspection = inspectionOf(session), ...as } = {}) => `SELECT finish_work_session(${who(session, as)},${inspection ? `'${inspection}'` : "NULL"},${quote({
  confirmed_at: ago(0), meter_path: "m", photos: [], gps_status: "captured", lat: 35, lng: 135, accuracy_m: 10, detected_by: "session_end", place_id: null, slot_id: null, place_name: null, end_lat: 35, end_lng: 135, ...change })})`;
const locate = (session, points, as) => service(`SELECT record_work_locations(${who(session, as)},${quote(points.map(minutes => ({ at: ago(minutes), lat: 35, lng: 135, accuracyM: 5 })))})`);
const row = session => JSON.parse(sql(`SELECT to_jsonb(s) FROM vehicle_sessions s WHERE id='${session}'`));
const parked = session => sql(`SELECT count(*) FROM vehicle_positions WHERE client_key='${session}:parking'`);
const tracked = session => Number(sql(`SELECT count(*) FROM vehicle_positions WHERE client_key LIKE '${session}:gps:%'`));
const photosOf = session => sql(`SELECT string_agg(p.angle||'='||p.photo_path, ',' ORDER BY p.angle) FROM vehicle_inspection_photos p JOIN vehicle_inspections i ON i.id=p.inspection_id WHERE i.session_id='${session}'`);

try {
  run(["run", "--rm", "-d", "--pull", "never", "--network", "none", "--name", container, "-e", "POSTGRES_PASSWORD=fixture-only", "postgres:17"]);
  let ready = false;
  for (let attempt = 0; attempt < 60 && !ready; attempt++) {
    try { run(["exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]); ready = true; }
    catch { await new Promise(resolve => setTimeout(resolve, 250)); }
  }
  assert.ok(ready, "Postgres did not become ready");
  sql(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text, created_at timestamptz DEFAULT now(), UNIQUE(bucket_id,name));
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;`);
  // Base より先に適用するので、Base の migration がない状態で動くことを確かめる
  const files = readdirSync("supabase/migrations").filter(file => file.endsWith(".sql") && !/_base_/.test(file)).sort();
  sql(files.map(file => {
    const source = readFileSync(`supabase/migrations/${file}`, "utf8");
    return /^\s*BEGIN;/m.test(source) ? source : `BEGIN;\n${source}\nCOMMIT;`;
  }).join("\n;\n"));
  sql(`INSERT INTO organizations(id,name,code) VALUES ('${ORG}','試験運送','T1'),('${ORG2}','架空運輸','T2');
    INSERT INTO drivers(id,name,role,company_code,org_id,status,works_as_driver) VALUES ('${ANN}','安藤 杏','DRIVER','T1','${ORG}','active',true),('${BEN}','別府 勉','DRIVER','T1','${ORG}','active',true);
    INSERT INTO vehicles(id,owner_org_id,manufacturer,brand,number_prefix,number_class,number_hiragana,number_numeric) VALUES ('${CAR}','${ORG2}','スズキ','エブリイ','京都','480','り','1024');
    INSERT INTO map_places(id,org_id,name,lat,lng) VALUES ('${YARD}','${ORG}','伏見車庫',34.9,135.7);`);

  // ---- 点検写真 ----
  const work = start();
  assert.equal(json(inspect(work, {})).status, "open", "点検写真だけでは終わらない");
  json(inspect(work, { photos: shots("b"), method: "manual", fallback_reason: "汚れ" }));
  assert.equal(sql(`SELECT count(*) FROM vehicle_inspections WHERE session_id='${work}'`), "1", "送り直しても点検は1件");
  assert.equal(photosOf(work), "front=b/front,left=b/left,rear=b/rear,right=b/right");
  assert.deepEqual([row(work).end_method, row(work).approval_status, row(work).ended_at], ["manual", "pending", null]);
  fails(inspect(work, {}, { driver: BEN }), /WSE04/); fails(inspect(work, {}, { org: ORG2 }), /WSE04/);

  // ---- 失敗したら何も残さない ----
  fails(finish(work, { photos: [{ angle: "extra:1", path: "x" }], lat: null, lng: null, detected_by: null }), /vehicle_positions_coords_check/, "場所がない");
  assert.deepEqual([row(work).status, parked(work), photosOf(work).includes("extra")], ["open", "0", false]);
  fails(finish(work, {}, { inspection: id(999) }), /inspection not found/);
  fails(finish(work, {}, { driver: BEN }), /WSE04/);

  // ---- 駐車して終わる ----
  const confirmed = ago(20);
  assert.equal(locate(work, [30, 10]), "t");
  assert.deepEqual(json(finish(work, { confirmed_at: confirmed, place_id: YARD, place_name: "伏見車庫", photos: [{ angle: "extra:1", path: "x" }] })), { place_name: "伏見車庫" });
  assert.deepEqual([row(work).status, Date.parse(row(work).ended_at), photosOf(work).includes("extra:1=x")], ["closed", Date.parse(confirmed), true]);
  assert.deepEqual(json(finish(work, { place_id: null, place_name: "別の場所" })), { place_name: "伏見車庫" }, "送り直しは最初の記録を返す");
  assert.deepEqual([parked(work), Date.parse(row(work).ended_at)], ["1", Date.parse(confirmed)]);
  assert.equal(json(inspect(work, { photos: shots("late") })).status, "closed");
  assert.ok(!photosOf(work).includes("late"), "終わったあとに点検写真を差し替えない");

  // ---- 終わったあとの位置 ----
  const before = tracked(work);
  assert.equal(locate(work, [25, 15, 1]), "f", "終わったことを端末へ返す");
  assert.equal(tracked(work), before + 1, "業務中の分だけを受ける");
  assert.equal(locate(work, [25]), "f");
  const fresh = start();
  assert.equal(locate(fresh, [500, 100, 100]), "t"); assert.equal(tracked(fresh), 1, "開始前と重複は残さない");
  for (const as of [{ driver: BEN }, { org: ORG2 }]) assert.equal(locate(fresh, [1], as), "", "他人・他社の業務には書けない");

  // ---- 時刻は開始〜受信の間 ----
  json(inspect(fresh, {})); json(finish(fresh, { confirmed_at: ago(9999), place_name: "駅前", lat: null, lng: null, accuracy_m: null, detected_by: null, gps_status: "denied" }));
  assert.equal(row(fresh).ended_at, row(fresh).started_at);
  const future = start(); json(inspect(future, { close: true, confirmed_at: ago(-60) }));
  assert.ok(Date.parse(row(future).ended_at) <= Date.now() + 5000 && row(future).status === "closed", "引き渡しは点検写真と一緒に終わる");

  // ---- 旧いサーバーが先に閉じた業務 ----
  const legacy = change => { const session = start({ status: "closed", ...change }); sql(`INSERT INTO vehicle_inspections(session_id,vehicle_id,org_id,recorded_by,phase) VALUES ('${session}','${CAR}','${ORG}','${ANN}','post')`); return session; };
  const recent = legacy({ ended_at: ago(5) }), ended = row(recent).ended_at;
  json(finish(recent, {})); assert.deepEqual([parked(recent), row(recent).ended_at], ["1", ended]);
  fails(finish(legacy({ started_at: ago(4000), ended_at: ago(3000) }), {}), /WSE09/);

  // ---- 同時に届いたとき ----
  const send = promisify(execFile), race = start(); json(inspect(race, {}));
  const at = ago(3), inspection = inspectionOf(race);
  const call = input => send("docker", [...psql.filter(arg => arg !== "-i"), "-c", "SET ROLE service_role", "-c", input]);
  await Promise.all([
    ...["A", "B", "C"].map(name => call(finish(race, { confirmed_at: at, place_name: name }, { inspection }))),
    ...[1, 2, 5, 6].map(minutes => call(`SELECT record_work_locations(${who(race)},${quote([{ at: ago(minutes), lat: 35, lng: 135, accuracyM: 5 }])})`)),
  ]);
  assert.equal(parked(race), "1", "駐車は1件だけ");
  assert.equal(row(race).status, "closed");
  locate(race, [0]); assert.equal(sql(`SELECT count(*) FROM vehicle_positions WHERE client_key LIKE '${race}:gps:%' AND created_at > (SELECT created_at FROM vehicle_positions WHERE client_key='${race}:parking') AND at > '${at}'`), "0", "終わったあとに受けた終了後の位置はない");

  for (const role of ["anon", "authenticated"]) for (const input of [inspect(race, {}), finish(race, {}, { inspection }), `SELECT record_work_locations(${who(race)},'[]')`]) {
    assert.throws(() => sql(`SET ROLE ${role}; ${input}`), error => /permission denied/.test(String(error.stderr)));
  }
  console.log("業務の終わり: 点検の送り直し、駐車との一括保存、失敗時の取り消し、最初の記録の維持、終了後の位置の拒否、時刻の範囲、旧サーバーとの移行、同時送信、他人/他社/直接アクセスの拒否を確認");
} finally {
  try { run(["rm", "-f", container]); } catch { /* 起動失敗時も他のコンテナへ触れない */ }
}
