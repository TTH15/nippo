// 本番設定を読まず、外部接続なしのPostgresで権限移行を検証する。
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const container = `hakotora-memo-permission-${process.pid}`;
const run = (args, input) => execFileSync("docker", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
const sql = input => run(["exec", "-i", container, "psql", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1"], input).trim();
const migration = readFileSync("supabase/migrations/20261215154830_separate_shared_shift_memo_permission.sql", "utf8");
try {
  run(["run", "--rm", "-d", "--network", "none", "--name", container, "-e", "POSTGRES_PASSWORD=fixture-only", "postgres:17"]);
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    try { run(["exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]); ready = true; break; }
    catch { await new Promise(resolve => setTimeout(resolve, 250)); }
  }
  assert.ok(ready, "Postgres did not become ready");
  sql(`CREATE TABLE role_capabilities(role_id text, capability text, PRIMARY KEY(role_id,capability));
    CREATE TABLE drivers(id text PRIMARY KEY, org_id text);
    CREATE TABLE member_capability_grants(driver_id text, capability text, granted_by text, PRIMARY KEY(driver_id,capability));
    CREATE TABLE member_capability_grant_history(org_id text,target_driver_id text,actor_driver_id text,capability text,enabled boolean);
    INSERT INTO role_capabilities VALUES ('manager','can_manage_shifts'),('viewer','can_view_shifts'),('dispatcher','can_dispatch');
    INSERT INTO drivers VALUES ('individual-manager','own'),('individual-viewer','other');
    INSERT INTO member_capability_grants VALUES ('individual-manager','can_manage_shifts',NULL),('individual-viewer','can_view_shifts',NULL);`);
  sql(migration);
  assert.equal(sql("SELECT string_agg(role_id,',') FROM role_capabilities WHERE capability='can_edit_shift_memos'"), "manager");
  assert.equal(sql("SELECT string_agg(driver_id,',') FROM member_capability_grants WHERE capability='can_edit_shift_memos'"), "individual-manager");
  assert.equal(sql("SELECT org_id||':'||target_driver_id FROM member_capability_grant_history"), "own:individual-manager");
  assert.equal(sql("SELECT count(*) FROM role_capabilities WHERE capability='can_manage_shifts' AND role_id IN ('viewer','dispatcher')"), "0");
  assert.equal(sql("SELECT count(*) FROM member_capability_grant_history WHERE actor_driver_id IS NOT NULL"), "0");
  sql(migration);
  assert.equal(sql("SELECT count(*) FROM member_capability_grant_history"), "1");
  assert.equal(sql("SELECT count(*) FROM role_capabilities"), "4");
  assert.equal(sql("SELECT count(*) FROM member_capability_grants"), "3");
  console.log("共有メモ権限移行: 既存編集者・個人権限の維持、閲覧/配車への無断付与なし、監査履歴・冪等性を確認");
} finally {
  try { run(["rm", "-f", container]); } catch { /* 起動失敗時も他のコンテナへ触れない */ }
}
