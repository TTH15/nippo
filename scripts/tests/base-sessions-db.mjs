// 本番設定を読まず、外部接続なしのPostgresで Base の権限付与とログイン記録を検証する。
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const container = `hakotora-base-sessions-${process.pid}`;
const run = (args, input) => execFileSync("docker", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
const psql = ["exec", "-i", container, "psql", "-U", "postgres", "-Atq", "-v", "ON_ERROR_STOP=1"];
const sql = input => run(psql, input).trim();
const service = input => sql(`SET ROLE service_role; ${input}`);
const fails = (input, pattern) => assert.throws(() => sql(input), error => pattern.test(String(error.stderr)), input);
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ORG, ORG2, ANN, BEN, OUT, DEV] = [1, 2, 11, 12, 13, 21].map(id);
const start = (driver, { org = ORG, version = 0, device = DEV } = {}) =>
  `SELECT start_base_session('${org}','${driver}','${driver}',${version},'${device}','車庫のiPad')`;
const touch = (session, driver, org = ORG) => service(`SELECT touch_base_session('${session}','${org}','${driver}')`);
const reason = session => sql(`SELECT coalesce(end_reason,'open') FROM base_sessions WHERE id='${session}'`);
try {
  run(["run", "--rm", "-d", "--pull", "never", "--network", "none", "--name", container, "-e", "POSTGRES_PASSWORD=fixture-only", "postgres:17"]);
  let ready = false;
  for (let attempt = 0; attempt < 60 && !ready; attempt++) {
    try { run(["exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]); ready = true; }
    catch { await new Promise(resolve => setTimeout(resolve, 250)); }
  }
  assert.ok(ready, "Postgres did not become ready");
  sql(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE TABLE organizations(id uuid PRIMARY KEY);
    CREATE TABLE drivers(id uuid PRIMARY KEY, org_id uuid, identity_id uuid, status text, token_version integer DEFAULT 0);
    CREATE TABLE roles(id text PRIMARY KEY, key text, is_system boolean);
    CREATE TABLE role_capabilities(role_id text, capability text, PRIMARY KEY(role_id,capability));
    GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
    INSERT INTO organizations VALUES ('${ORG}'),('${ORG2}');
    INSERT INTO drivers VALUES ('${ANN}','${ORG}','${ANN}','active'),('${BEN}','${ORG}','${BEN}','active'),('${OUT}','${ORG}','${OUT}','retired');
    INSERT INTO roles VALUES ('admin','ADMIN',true),('fake','ADMIN',false),('acct','ACCOUNTING',true),('driver','DRIVER',true);`);
  sql(readFileSync("supabase/migrations/20261226150000_base_operator_sessions.sql", "utf8"));
  assert.equal(sql("SELECT string_agg(role_id,',') FROM role_capabilities WHERE capability='can_operate_base'"), "admin");

  const first = service(start(ANN));
  assert.equal(touch(first, ANN), "t");
  assert.equal(touch(first, BEN), "f", "他人のログインは使えない");
  assert.equal(touch(first, ANN, ORG2), "f", "他社からは使えない");
  const second = service(start(ANN));
  assert.deepEqual([reason(first), touch(first, ANN), touch(second, ANN)], ["resumed", "f", "t"]);
  const third = service(start(BEN));
  assert.deepEqual([reason(second), touch(second, ANN)], ["switched", "f"]);
  const elsewhere = service(start(ANN, { device: id(22) }));
  assert.equal(touch(third, BEN), "t", "別の端末でのログインに影響しない");

  sql(`UPDATE base_sessions SET last_seen_at=now()-interval '29 minutes' WHERE id='${third}'`);
  assert.equal(touch(third, BEN), "t", "30分以内は続けられる");
  sql(`UPDATE base_sessions SET last_seen_at=now()-interval '31 minutes' WHERE id='${third}'`);
  assert.deepEqual([touch(third, BEN), reason(third)], ["f", "expired"]);
  sql(`UPDATE base_sessions SET started_at=now()-interval '13 hours' WHERE id='${elsewhere}'`);
  assert.deepEqual([touch(elsewhere, ANN), reason(elsewhere)], ["f", "expired"], "操作が続いていても12時間で切れる");

  const last = service(start(ANN));
  service(`SELECT end_base_session('${last}','${ORG}','${BEN}','signed_out')`);
  assert.equal(reason(last), "open", "他人のログインは終了できない");
  service(`SELECT end_base_session('${last}','${ORG}','${ANN}','signed_out')`);
  service(`SELECT end_base_session('${last}','${ORG}','${ANN}','switched')`);
  assert.equal(reason(last), "signed_out", "終了の再送で理由を書き換えない");
  fails(`SELECT end_base_session('${last}','${ORG}','${ANN}','expired')`, /invalid reason/);
  for (const query of [start(OUT), start(ANN, { version: 9 }), start(ANN, { org: ORG2 })]) fails(query, /membership mismatch/);

  const clients = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    promisify(execFile)("docker", ["exec", container, "psql", "-U", "postgres", "-Atq", "-v", "ON_ERROR_STOP=1", "-c", start(i % 2 ? ANN : BEN)])));
  assert.equal(clients.length, 8);
  assert.equal(sql(`SELECT count(*) FROM base_sessions WHERE device_id='${DEV}' AND ended_at IS NULL`), "1", "同時に入っても担当者は1人");

  for (const role of ["anon", "authenticated"]) {
    fails(`SET ROLE ${role}; SELECT * FROM base_sessions`, /permission denied/);
    fails(`SET ROLE ${role}; ${start(ANN)}`, /permission denied/);
  }
  fails("SET ROLE service_role; DELETE FROM base_sessions", /permission denied/);
  sql(`DELETE FROM drivers WHERE id='${BEN}'`);
  assert.notEqual(sql("SELECT count(*) FROM base_sessions WHERE driver_id IS NULL"), "0", "メンバー削除後も記録は残る");
  console.log("Base ログイン記録: 管理者だけの初期付与、再開・交代・操作なし・上限時間・終了、他社/他人/退職者の拒否、同時ログイン、直接アクセスの拒否を確認");
} finally {
  try { run(["rm", "-f", container]); } catch { /* 起動失敗時も他のコンテナへ触れない */ }
}
