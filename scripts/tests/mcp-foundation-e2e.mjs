// 外部AI連携の通し試験。使い捨てのPostgres / PostgREST と、ビルド済みのWebだけを使う。
// 本番の環境変数は読まない。先に `npm run build` が必要。実行: node scripts/tests/mcp-foundation-e2e.mjs
// --live-clients を付けると、Claude / ChatGPT が公開しているクライアント情報を実際に取得して許可画面まで確認する。
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { SignJWT } from 'jose';

const tag = `hakotora-mcp-${process.pid}`;
const docker = (args, input) => execFileSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const sql = input => docker(['exec', '-i', `${tag}-db`, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'], input);
const freePort = () => new Promise(resolve => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(label, probe) {
  for (let i = 0; i < 120; i++) { try { if (await probe()) return; } catch { /* 起動待ち */ } await sleep(250); }
  throw new Error(`${label} did not start`);
}
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const day = offset => new Date(Date.now() + 9 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);
const [orgA, orgB] = [id(1), id(2)];
const people = { admin: id(20), viewer: id(21), driver: id(22), other: id(23) };
const identity = { admin: id(10), viewer: id(11), driver: id(12), other: id(13) };
const jwtSecret = randomBytes(32).toString('hex');
let checks = 0;
const check = (condition, message) => { assert.ok(condition, message); checks++; };
const equal = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks++; };

const adminJwt = (who, { org = orgA, version = 0, purpose = 'admin', strongAgo = 0 } = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ role: 'ADMIN', companyCode: 'A', identity_id: identity[who], current_org_id: org, token_version: version, purpose,
    strong_auth_at: now - strongAgo, strong_auth_method: 'passkey', session_expires_at: now + 600 })
    .setProtectedHeader({ alg: 'HS256' }).setSubject(people[who]).setAudience(`hakotora-${purpose}`).setJti(randomUUID()).setIssuedAt().setExpirationTime(now + 600)
    .sign(new TextEncoder().encode(jwtSecret));
};

let web; let gateway; let webLog = '';
try {
  // ---- 隔離した環境 ----
  const [restPort, gatewayPort, webPort] = [await freePort(), await freePort(), await freePort()];
  docker(['network', 'create', tag]);
  docker(['run', '--rm', '-d', '--network', tag, '--name', `${tag}-db`, '-e', 'POSTGRES_PASSWORD=fixture-only', 'postgres:17']);
  await until('postgres', () => docker(['exec', `${tag}-db`, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']));
  sql(readFileSync('scripts/tests/fixtures/mcp-business-schema.sql', 'utf8'));
  // 画面と同じ割当関数と、過去日を守るトリガーも本番のSQLをそのまま使う。
  for (const file of ['172_assign_shift_driver', '20261205123933_correct_shift_vehicle_with_history', '20261206224631_shift_external_vehicle_details', '20261216090000_mcp_foundation', '20261217070000_mcp_write_tools', '20261217090000_mcp_company_rules', '20261217110000_course_groups']) sql(readFileSync(`supabase/migrations/${file}.sql`, 'utf8'));
  sql('CREATE TRIGGER guard_finalized_shift BEFORE INSERT OR UPDATE OR DELETE ON shifts FOR EACH ROW EXECUTE FUNCTION guard_finalized_shift()');
  sql(`INSERT INTO organizations VALUES('${orgA}','架空運送A','active'),('${orgB}','架空運送B','active');
    INSERT INTO identities(id,name) VALUES('${identity.admin}','a'),('${identity.viewer}','v'),('${identity.driver}','d'),('${identity.other}','o');
    INSERT INTO roles VALUES('${id(30)}','${orgA}','ADMIN'),('${id(31)}','${orgA}','SHIFT_ONLY'),('${id(32)}','${orgB}','ADMIN');
    INSERT INTO role_capabilities SELECT r, c FROM unnest(ARRAY['${id(30)}','${id(32)}']::uuid[]) r, unnest(ARRAY['can_view_shifts','can_view_vehicles','can_manage_org_settings','can_manage_shifts','can_dispatch']) c;
    INSERT INTO role_capabilities VALUES('${id(31)}','can_view_shifts');
    INSERT INTO drivers(id,org_id,identity_id,name,role,role_id) VALUES('${people.admin}','${orgA}','${identity.admin}','架空 管理','ADMIN','${id(30)}'),
      ('${people.viewer}','${orgA}','${identity.viewer}','架空 閲覧','SHIFT_ONLY','${id(31)}'),('${people.driver}','${orgA}','${identity.driver}','佐藤 花子','DRIVER',NULL),
      ('${people.other}','${orgB}','${identity.other}','他社 太郎','ADMIN','${id(32)}');
    INSERT INTO courses(id,org_id,name) VALUES('${id(40)}','${orgA}','中央コース'),('${id(41)}','${orgB}','他社コース');
    INSERT INTO driver_identities(id,driver_id) VALUES('${id(50)}','${people.driver}');
    INSERT INTO driver_courses(driver_identity_id,course_id) VALUES('${id(50)}','${id(40)}');
    INSERT INTO vehicles(id,owner_org_id,number_prefix,number_class,number_hiragana,number_numeric) VALUES('${id(60)}','${orgA}','大阪','480','り','1201'),
      ('${id(61)}','${orgA}','大阪','480','り','2792'),('${id(62)}','${orgB}','神戸','480','れ','9999');
    INSERT INTO vehicle_loans(vehicle_id,loan_date) VALUES('${id(61)}','${day(1)}');
    INSERT INTO shifts(shift_date,course_id,driver_id,vehicle_id) VALUES('${day(1)}','${id(40)}','${people.driver}','${id(60)}'),('${day(1)}','${id(41)}','${people.other}','${id(62)}');
    INSERT INTO shifts(shift_date,course_id,slot,driver_id) VALUES('${day(1)}','${id(40)}',2,'${people.other}');
    INSERT INTO shift_requests(driver_id,request_date,note) VALUES('${people.driver}','${day(2)}','私的な理由'),('${people.other}','${day(2)}','他社');
    INSERT INTO shift_staffing_requirements(org_id,shift_date,course_id,cycle_no,state,required_count) VALUES('${orgA}','${day(1)}','${id(40)}',0,'working',3);`);
  docker(['run', '--rm', '-d', '--network', tag, '--name', `${tag}-rest`, '-p', `127.0.0.1:${restPort}:3000`,
    '-e', `PGRST_DB_URI=postgres://postgres:fixture-only@${tag}-db:5432/postgres`, '-e', 'PGRST_DB_SCHEMAS=public', '-e', 'PGRST_DB_ANON_ROLE=service_role', 'public.ecr.aws/supabase/postgrest:v16.1']);
  // supabase-js は /rest/v1 を付けて呼ぶ。接頭辞と、fixtureでは使わない認証ヘッダーを外して渡す。
  gateway = http.createServer((req, res) => {
    // 写真の署名だけは保存先の代わりに答える。
    if (req.url.startsWith('/storage/v1/object/sign/')) { req.resume(); res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ signedURL: `${req.url.replace('/storage/v1', '')}?token=fixture` })); }
    const { authorization: _a, apikey: _k, ...headers } = req.headers;
    const upstream = http.request({ host: '127.0.0.1', port: restPort, path: req.url.replace(/^\/rest\/v1/, ''), method: req.method, headers }, reply => { res.writeHead(reply.statusCode, reply.headers); reply.pipe(res); });
    upstream.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(upstream);
  }).listen(gatewayPort, '127.0.0.1');
  await until('postgrest', async () => (await fetch(`http://127.0.0.1:${gatewayPort}/rest/v1/organizations?select=id`)).ok);

  const origin = `http://localhost:${webPort}`;
  const redirectUri = 'http://localhost:9/callback';
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', VERCEL: '1',
    SUPABASE_URL: `http://127.0.0.1:${gatewayPort}`, SUPABASE_SERVICE_ROLE_KEY: 'fixture', JWT_SECRET: jwtSecret,
    MCP_ENABLED: '1', MCP_PUBLIC_ORIGIN: origin, MCP_OAUTH_SECRET: randomBytes(32).toString('hex'),
    MCP_OAUTH_CLIENTS: JSON.stringify(['e2e-client', 'other-client'].map(client_id => ({ client_id, client_name: '試験用アプリ', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'] }))) };
  const startWeb = async extra => {
    web = spawn(process.execPath, ['../../node_modules/next/dist/bin/next', 'start', '-p', String(webPort), '-H', '127.0.0.1'], { cwd: 'apps/web', env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const stream of [web.stdout, web.stderr]) stream.on('data', chunk => { webLog += chunk; });
    await until('web', async () => (await fetch(`${origin}/api/mcp`)).status > 0);
  };
  const stopWeb = () => new Promise(resolve => { web.once('close', resolve); web.kill(); });

  // ---- 無効のままなら入口が無い ----
  await startWeb({ MCP_ENABLED: '' });
  for (const path of ['/api/mcp', '/api/oauth/auth', '/.well-known/oauth-protected-resource/api/mcp', '/.well-known/oauth-authorization-server/api/oauth', '/mcp-connect']) {
    equal((await fetch(origin + path)).status, 404, `disabled: ${path}`);
  }
  await stopWeb();
  await startWeb();

  // ---- 車の使えない期間（実際のPostgRESTと過去日の保護を通す） ----
  {
    const car = id(60), [from, mid, to] = [day(10), day(11), day(12)];
    const call = async (who, body, options) => {
      const res = await fetch(`${origin}/api/admin/vehicles/unavailability`, { method: body ? 'POST' : 'GET', ...(body ? { body: JSON.stringify(body) } : {}),
        headers: { authorization: `Bearer ${await adminJwt(who, options)}`, 'content-type': 'application/json' } });
      return { status: res.status, body: await res.json() };
    };
    const rows = () => sql(`SELECT loan_date||':'||coalesce(note,'') FROM vehicle_loans WHERE vehicle_id='${car}' ORDER BY loan_date`);
    sql(`INSERT INTO shifts(shift_date,course_id,driver_id,vehicle_id) VALUES('${mid}','${id(40)}','${people.driver}','${car}')`);
    const body = { vehicleId: car, period: { start: from, end: to }, reason: '故障' };
    equal((await call('viewer', body)).status, 403, 'viewer cannot save');
    equal((await call('other', body, { org: orgB })).status, 404, 'other company cannot save');
    equal((await call('admin', body)).body, { ok: false, canDetach: true, conflicts: [{ date: mid, driverName: '佐藤 花子' }] });
    equal(rows(), '', 'conflict saves nothing');
    equal(await call('admin', { ...body, detach: true }), { status: 200, body: { ok: true } });
    equal(rows(), [from, mid, to].map(d => `${d}:故障`).join('\n'));
    equal(sql(`SELECT count(*) FROM shifts WHERE shift_date='${mid}' AND vehicle_id IS NULL`), '1', 'shift is detached');
    equal((await call('viewer')).body.periods.filter(p => p.vehicleId === car), [{ vehicleId: car, reason: '故障', start: from, end: to }]);
    equal((await call('admin', { vehicleId: car, replace: body.period, period: { start: mid, end: mid }, reason: '整備' })).body, { ok: true });
    equal(rows(), `${mid}:整備`, 'shortening removes the other days');
    // 終わり未定。今日以降の配車（翌日の1件）も重なりに出る
    const open = { vehicleId: car, replace: { start: mid, end: mid }, period: { start: null, end: null }, reason: '事故修理' };
    equal((await call('admin', open)).body.conflicts, [{ date: day(1), driverName: '佐藤 花子' }]);
    equal((await call('admin', { ...open, detach: true })).body, { ok: true });
    equal(sql(`SELECT is_unavailable||':'||unavailable_reason FROM vehicles WHERE id='${car}'`), 'true:事故修理');
    equal(rows(), '');
    equal((await call('admin', { vehicleId: car, replace: { start: null, end: null }, period: null })).body, { ok: true });
    equal(sql(`SELECT is_unavailable||':'||coalesce(unavailable_reason,'') FROM vehicles WHERE id='${car}'`), 'false:');
    // 単発案件の車も重なりに出し、他社の案件は混ぜない
    sql(`INSERT INTO spot_jobs(id,org_id,title,job_date) VALUES('${id(970)}','${orgA}','応援','${to}'),('${id(971)}','${orgB}','他社の応援','${to}');
      INSERT INTO spot_job_members(job_id,display_name,vehicle_id) VALUES('${id(970)}','応援 太郎','${car}'),('${id(971)}','他社の人','${car}');`);
    const last = { vehicleId: car, period: { start: to, end: to }, reason: '故障' };
    equal((await call('admin', last)).body, { ok: false, canDetach: true, conflicts: [{ date: to, driverName: '応援 太郎' }] });
    equal((await call('admin', { ...last, detach: true })).body, { ok: true });
    equal(sql(`SELECT count(*) FROM spot_job_members WHERE vehicle_id IS NULL`), '1', 'only the own spot job is detached');
    sql(`DELETE FROM spot_jobs; DELETE FROM vehicle_loans WHERE vehicle_id='${car}'`);
    // 以降の試験のために元へ戻す
    sql(`DELETE FROM shifts WHERE shift_date='${mid}'; UPDATE shifts SET vehicle_id='${car}' WHERE shift_date='${day(1)}' AND course_id='${id(40)}' AND slot=1; DELETE FROM shift_change_logs;`);
  }

  // ---- 発見 ----
  const unauthorized = await fetch(`${origin}/api/mcp`, { method: 'POST', body: '{}' });
  equal(unauthorized.status, 401);
  const challenge = unauthorized.headers.get('www-authenticate');
  const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)[1];
  equal(metadataUrl, `${origin}/.well-known/oauth-protected-resource/api/mcp`);
  const resource = await (await fetch(metadataUrl)).json();
  const [issuer] = resource.authorization_servers;
  const discovery = await (await fetch(`${origin}/.well-known/oauth-authorization-server/api/oauth`)).json();
  equal(discovery.issuer, issuer);
  equal(await (await fetch(`${issuer}/.well-known/openid-configuration`)).json(), discovery);
  equal(discovery.code_challenge_methods_supported, ['S256']);
  equal(discovery.client_id_metadata_document_supported, true);
  equal(discovery.authorization_response_iss_parameter_supported, true);
  check(discovery.token_endpoint_auth_methods_supported.includes('none'));
  check(!('registration_endpoint' in discovery), 'dynamic registration stays closed');
  check(Object.values(discovery).filter(v => typeof v === 'string' && v.startsWith('http')).every(v => v.startsWith(`${origin}/api/oauth`)), 'all endpoints use the configured origin');
  check(!('pushed_authorization_request_endpoint' in discovery) && !('dpop_signing_alg_values_supported' in discovery), 'unused modes are off');
  for (const [method, path] of [['POST', 'request'], ['GET', 'AUTH'], ['POST', 'auth'], ['GET', 'token'], ['GET', 'session/end'], ['GET', 'me']]) {
    equal((await fetch(`${issuer}/${path}`, { method, redirect: 'manual' })).status, 404, `closed: ${method} ${path}`);
  }
  equal((await fetch(`${issuer}/auth?client_id=e2e-client&state=${'x'.repeat(5000)}`)).status, 414, 'long query');
  equal(sql('SELECT count(*) FROM mcp_oauth_records'), '0', 'nothing stored before a valid start');
  const spoofed = await fetch(`${issuer}/.well-known/openid-configuration`, { headers: { 'X-Forwarded-Host': 'evil.example' } });
  equal((await spoofed.json()).token_endpoint, discovery.token_endpoint, 'host header cannot change endpoints');

  // ---- 許可の流れ ----
  const browser = () => {
    const jar = new Map();
    return async (url, init = {}) => {
      const { pathname } = new URL(url, origin);
      const cookie = [...jar.values()].filter(c => pathname.startsWith(c.path)).map(c => `${c.name}=${c.value}`).join('; ');
      const res = await fetch(new URL(url, origin), { redirect: 'manual', ...init, headers: { ...init.headers, ...(cookie ? { cookie } : {}) } });
      for (const line of res.headers.getSetCookie()) {
        const [pair, ...attributes] = line.split(/;\s*/); const at = pair.indexOf('=');
        const name = pair.slice(0, at), value = pair.slice(at + 1), path = attributes.find(a => /^path=/i.test(a))?.slice(5) ?? '/';
        check(attributes.some(a => /^httponly$/i.test(a)), 'cookie is HttpOnly');
        if (value) jar.set(`${name}|${path}`, { name, value, path }); else jar.delete(`${name}|${path}`);
      }
      return res;
    };
  };
  const begin = async (go, overrides = {}) => {
    const verifier = randomBytes(32).toString('base64url');
    const params = { client_id: 'e2e-client', response_type: 'code', redirect_uri: redirectUri, resource: resource.resource, scope: 'shifts:read vehicles:read', state: 'xyz',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', ...overrides };
    const res = await go(`${discovery.authorization_endpoint}?${new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined))}`);
    const uid = /\/interaction\/([\w-]+)$/.exec(res.headers.get('location') ?? '')?.[1];
    return { res, uid, verifier };
  };
  const interact = async (go, uid, action, token, body, headers = {}) => {
    const res = await go(`/api/oauth/interaction/${uid}/${action}`, { method: body ? 'POST' : 'GET', headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json() };
  };
  const exchange = params => fetch(discovery.token_endpoint, { method: 'POST', body: new URLSearchParams({ client_id: 'e2e-client', ...params }) }).then(async res => ({ status: res.status, body: await res.json() }));
  const connect = async (who, { scopes = ['shifts:read', 'vehicles:read'], org, version, go = browser(), overrides } = {}) => {
    const { uid, verifier } = await begin(go, overrides);
    const approved = await interact(go, uid, 'approve', await adminJwt(who, { org, version }), { scopes });
    equal(approved.status, 200, JSON.stringify(approved.body));
    const back = await go(approved.body.location);
    const callback = new URL(back.headers.get('location'));
    equal(callback.origin + callback.pathname, redirectUri);
    equal(callback.searchParams.get('iss'), issuer);
    equal(callback.searchParams.get('state'), 'xyz');
    return { code: callback.searchParams.get('code'), verifier };
  };
  const tokenFor = async (who, options) => {
    const { code, verifier } = await connect(who, options);
    const result = await exchange({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri });
    equal(result.status, 200, JSON.stringify(result.body));
    return { ...result.body, code, verifier };
  };

  sql("INSERT INTO mcp_oauth_records(model,id_hash,payload,expires_at) VALUES('Interaction',repeat('a',64),'x',now()-interval '2 hours')");
  const statuses = [];
  for (let i = 0; i < 21; i++) statuses.push((await fetch(`${issuer}/auth?client_id=e2e-client`, { redirect: 'manual', headers: { 'x-vercel-forwarded-for': '203.0.113.9' } })).status);
  check(statuses.slice(0, 20).every(s => s !== 429) && statuses[20] === 429, 'per-source limit before login');
  equal(sql("SELECT count(*) FROM mcp_oauth_records WHERE id_hash=repeat('a',64)"), '0', 'expired records are removed');
  check(!sql('SELECT string_agg(bucket, chr(10)) FROM auth_request_budgets').includes('203.0.113.9'), 'source address is not stored');
  const go = browser();
  const noPkce = await begin(go, { code_challenge: undefined, code_challenge_method: undefined });
  check(noPkce.res.headers.get('location')?.includes('error=invalid_request'), 'PKCE required');
  check((await begin(go, { resource: 'https://evil.example/mcp' })).res.headers.get('location')?.includes('error=invalid_target'), 'other resource rejected');
  equal((await begin(go, { redirect_uri: 'https://evil.example/cb' })).res.status, 400, 'unknown redirect URI is never followed');
  equal((await begin(go, { client_id: 'https://evil.example/client.json' })).res.status, 400, 'client host outside the allowlist rejected');

  const first = await begin(go);
  const page = await go(first.res.headers.get('location'));
  equal(new URL(page.headers.get('location'), origin).pathname, '/mcp-connect');
  const connectPage = await fetch(`${origin}/mcp-connect?uid=${first.uid}`);
  equal(connectPage.status, 200);
  check(connectPage.headers.get('content-security-policy').includes("frame-ancestors 'self'"), 'consent page cannot be framed');
  const admin = await adminJwt('admin');
  equal((await interact(go, first.uid, 'details')).status, 401, 'anonymous');
  equal((await interact(go, first.uid, 'details', await adminJwt('admin', { purpose: 'work' }))).status, 401, 'work session');
  equal((await interact(browser(), first.uid, 'details', admin)).status, 410, 'another browser cannot use the approval link');
  const details = await interact(go, first.uid, 'details', admin);
  equal([details.body.organizationName, details.body.enabled, details.body.clientHost], ['架空運送A', false, 'localhost']);
  equal((await interact(go, first.uid, 'approve', admin, { scopes: ['shifts:read'] })).status, 403, 'disabled organization');

  const settings = (token, enabled) => fetch(`${origin}/api/admin/mcp/connections`, { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ enabled }) });
  equal((await settings(await adminJwt('viewer'), true)).status, 403, 'viewer cannot enable');
  equal((await settings(await adminJwt('admin', { strongAgo: 3600 }), true)).status, 403, 'enabling needs recent auth');
  equal((await settings(admin, true)).status, 200);
  equal((await interact(go, first.uid, 'approve', await adminJwt('admin', { strongAgo: 3600 }), { scopes: ['shifts:read'] })).body.code, 'RECENT_AUTH_REQUIRED');
  equal((await interact(go, first.uid, 'approve', admin, { scopes: ['shifts:read', 'bank:read'] })).status, 400, 'unknown scope');
  equal((await interact(go, first.uid, 'approve', admin, { scopes: [] })).status, 400, 'empty scope');

  const viewerGo = browser(); const viewerStart = await begin(viewerGo); const viewer = await adminJwt('viewer');
  equal((await interact(viewerGo, viewerStart.uid, 'details', viewer)).body.scopes.map(s => s.available), [true, false], 'only held permissions are offered');
  equal((await interact(viewerGo, viewerStart.uid, 'approve', viewer, { scopes: ['shifts:read', 'vehicles:read'] })).status, 400, 'cannot delegate a missing permission');

  const denyGo = browser(); const denied = await begin(denyGo);
  const denial = await interact(denyGo, denied.uid, 'deny', admin, {});
  check((await denyGo(denial.body.location)).headers.get('location').includes('error=access_denied'), 'denial returns to the client');
  const allScopes = browser(); const unscoped = await begin(allScopes, { scope: undefined });
  equal((await interact(allScopes, unscoped.uid, 'details', admin)).body.scopes.length, 5, 'missing scope shows every choice');

  // ---- トークン ----
  const { code, verifier } = await connect('admin', { go });
  equal((await exchange({ grant_type: 'authorization_code', code, code_verifier: randomBytes(32).toString('base64url'), redirect_uri: redirectUri })).status, 400, 'wrong verifier');
  const tokens = await tokenFor('admin', { go });
  equal(tokens.scope, 'shifts:read vehicles:read');
  equal(tokens.expires_in, 600);
  check(tokens.refresh_token && !tokens.id_token, 'no identity token');
  const stored = sql('SELECT coalesce(string_agg(r::text, chr(10)), \'\') FROM mcp_oauth_records r');
  check(![tokens.access_token, tokens.refresh_token, tokens.code, '架空'].some(secret => stored.includes(secret)), 'no usable token at rest');

  const mcp = async (token, run) => {
    const client = new Client({ name: 'e2e', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(resource.resource), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    try { return await run(client); } finally { await client.close(); }
  };
  const call = (token, name, args = {}) => mcp(token, client => client.callTool({ name, arguments: args })).then(r => ({ isError: !!r.isError, data: JSON.parse(r.content[0].text) }));
  const rawStatus = token => fetch(resource.resource, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }).then(r => r.status);

  // ---- ツール ----
  const names = await mcp(tokens.access_token, async client => {
    const { tools } = await client.listTools();
    check(tools.every(tool => tool.annotations.readOnlyHint === true), 'read-only tools');
    return tools.map(tool => tool.name).sort();
  });
  equal(names, ['get_business_schema', 'get_context', 'get_operation_summary', 'get_shift_context', 'get_vehicle_availability', 'resolve_entities']);
  equal((await call(tokens.access_token, 'get_context')).data.organization, { id: orgA, name: '架空運送A' });
  const shifts = await call(tokens.access_token, 'get_shift_context', { from: day(1), to: day(2) });
  equal(shifts.data.assignments, [{ date: day(1), courseId: id(40), cycleNo: 0, slot: 1, driverId: people.driver, vehicleId: id(60), usesExternalVehicle: false }], 'cross-tenant rows are dropped');
  equal(shifts.data.requirements.map(r => [r.state, r.requiredCount]), [['working', 3], ['unset', null]], 'unset is not zero');
  equal(shifts.data.dayOffRequests, [{ date: day(2), driverId: people.driver, allDay: true, slotName: null }]);
  equal(shifts.data.drivers.find(d => d.id === people.driver).eligibleCourses, [{ courseId: id(40), cycleNo: 0 }]);
  check(!/他社|私的/.test(JSON.stringify(shifts.data)), 'no other tenant or private note');
  equal((await call(tokens.access_token, 'get_shift_context', { from: day(1), to: day(1), courseIds: [id(41)] })).data.error.code, 'VALIDATION_ERROR', 'other tenant course');
  equal((await call(tokens.access_token, 'get_shift_context', { from: day(0), to: day(31) })).data.error.code, 'VALIDATION_ERROR', '32 days');
  equal((await call(tokens.access_token, 'get_shift_context', { from: day(0), to: day(30) })).isError, false, '31 days');
  sql(`UPDATE shifts SET vehicle_id='${id(62)}' WHERE course_id='${id(40)}' AND slot=1`);
  equal((await call(tokens.access_token, 'get_shift_context', { from: day(1), to: day(1) })).data.assignments[0].vehicleId, null, 'other tenant vehicle ID is hidden');
  sql(`UPDATE shifts SET vehicle_id='${id(60)}' WHERE course_id='${id(40)}' AND slot=1`);
  const post = body => fetch(resource.resource, { method: 'POST', headers: { Authorization: `Bearer ${tokens.access_token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body }).then(r => r.status);
  equal(await post(JSON.stringify([1, 2].map(n => ({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name: 'get_context', arguments: {} } })))), 400, 'batches cannot bypass the limit');
  equal([await post('{'), await post(JSON.stringify('x'.repeat(300 * 1024)))], [400, 413], 'malformed and oversized bodies');
  const injected = await mcp(tokens.access_token, client => client.callTool({ name: 'get_context', arguments: { orgId: orgB } })).then(r => !!r.isError, () => true);
  check(injected, 'organization cannot be supplied as an argument');
  equal((await call(tokens.access_token, 'get_vehicle_availability', { date: day(1) })).data.vehicles.map(v => [v.plate, v.status]), [['大阪 480 り 1201', 'assigned'], ['大阪 480 り 2792', 'loaned']]);
  sql(`INSERT INTO spot_jobs(id,org_id,title,job_date) VALUES('${id(972)}','${orgA}','応援','${day(20)}'); INSERT INTO spot_job_members(job_id,display_name,vehicle_id) VALUES('${id(972)}','応援','${id(60)}')`);
  equal((await call(tokens.access_token, 'get_vehicle_availability', { date: day(20) })).data.vehicles.find(v => v.id === id(60)).status, 'assigned', 'a spot job uses the vehicle');
  sql('DELETE FROM spot_jobs');
  const summary = await call(tokens.access_token, 'get_operation_summary', { from: day(1), to: day(1) });
  check(summary.data.counts.shortage === 1, JSON.stringify(summary.data));
  const resolved = await call(tokens.access_token, 'resolve_entities', { type: 'driver', queries: ['佐藤花子', '佐藤', '他社太郎'] });
  equal(resolved.data.results.map(r => r.status), ['matched', 'ambiguous', 'not_found']);

  let limited = await tokenFor('viewer', { scopes: ['shifts:read'] });
  equal(limited.scope, 'shifts:read');
  equal(await mcp(limited.access_token, async client => (await client.listTools()).tools.some(t => t.name === 'get_vehicle_availability')), false);
  equal((await call(limited.access_token, 'resolve_entities', { type: 'vehicle', queries: ['1201'] })).data.error.code, 'FORBIDDEN');
  check(!('vehicleId' in (await call(limited.access_token, 'get_shift_context', { from: day(1), to: day(1) })).data.assignments[0]), 'vehicle IDs need the vehicle scope');

  // ---- 変更 ----
  const writeScopes = ['shifts:read', 'vehicles:read', 'shifts:write', 'dispatch:write'];
  const wantAll = { scope: writeScopes.join(' ') };
  const halfGo = browser(); const half = await begin(halfGo, wantAll);
  equal((await interact(halfGo, half.uid, 'approve', admin, { scopes: ['shifts:write'] })).status, 400, 'writing needs the matching read scope');
  const viewerWrite = browser(); const viewerWriteStart = await begin(viewerWrite, wantAll);
  equal((await interact(viewerWrite, viewerWriteStart.uid, 'details', viewer)).body.scopes.filter(s => s.available).map(s => s.scope), ['shifts:read'], 'viewer is not offered write scopes');
  equal((await interact(viewerWrite, viewerWriteStart.uid, 'approve', viewer, { scopes: ['shifts:read', 'shifts:write'] })).status, 400, 'viewer cannot delegate writing');

  const writer = await tokenFor('admin', { scopes: writeScopes, overrides: wantAll });
  const write = async (name, changes, token = writer.access_token) => {
    sql('UPDATE mcp_connections SET window_calls=0');
    return call(token, name, { changes });
  };
  const toolList = token => mcp(token, async client => (await client.listTools()).tools);
  const writeTools = (await toolList(writer.access_token)).filter(tool => !tool.annotations.readOnlyHint);
  equal(writeTools.map(tool => tool.name).sort(), ['assign_vehicles', 'set_staffing_requirements', 'update_shifts']);
  check(writeTools.every(tool => tool.annotations.destructiveHint === true), 'apps are told these tools change data');
  equal((await call(writer.access_token, 'get_context')).data.readOnly, false);
  const hidden = await mcp(tokens.access_token, client => client.callTool({ name: 'update_shifts', arguments: { changes: [] } })).then(r => !!r.isError, () => true);
  check(hidden, 'a read-only connection has no write tool');

  const at = (slot, extra = {}) => ({ date: day(3), courseId: id(40), cycleNo: 0, slot, ...extra });
  const seat = (slot, date = day(3)) => sql(`SELECT coalesce(driver_id::text,'-')||' '||coalesce(vehicle_id::text,'-') FROM shifts WHERE shift_date='${date}' AND course_id='${id(40)}' AND slot=${slot}`);
  const created = await write('update_shifts', [at(1, { driverId: people.driver, expectedDriverId: null })]);
  equal([created.isError, created.data.changedCount, created.data.warnings], [false, 1, []], JSON.stringify(created.data));
  equal(created.data.items[0].after.driverId, people.driver);
  equal(seat(1), `${people.driver} -`);
  const again = await write('update_shifts', [at(1, { driverId: people.driver, expectedDriverId: null })]);
  equal([again.isError, again.data.changedCount], [false, 0], 'a resent request has no further effect');

  const stale = await write('update_shifts', [at(2, { driverId: people.admin, expectedDriverId: null }), at(1, { driverId: people.viewer, expectedDriverId: people.admin })]);
  equal([stale.data.error.code, stale.data.error.changeIndex], ['CONFLICT', 1], 'someone else changed it');
  equal([seat(1), seat(2)], [`${people.driver} -`, ''], 'nothing is saved when one change fails');

  for (const [change, label] of [
    [at(1, { date: day(-1), driverId: people.driver, expectedDriverId: null }), 'past date'],
    [at(1, { date: day(400), driverId: people.driver, expectedDriverId: null }), 'far future'],
    [at(1, { courseId: id(41), driverId: people.driver, expectedDriverId: null }), 'other tenant course'],
    [at(1, { driverId: people.other, expectedDriverId: people.driver }), 'other tenant driver'],
    [at(1, { cycleNo: 2, driverId: people.driver, expectedDriverId: null }), 'unknown cycle'],
    [at(9, { driverId: people.driver, expectedDriverId: null }), 'slot gap'],
    [at(1, { date: '2027-02-30', driverId: people.driver, expectedDriverId: null }), 'impossible date'],
  ]) {
    const refused = await write('update_shifts', [change]);
    equal(refused.data.error?.code, 'VALIDATION_ERROR', `${label}: ${JSON.stringify(refused.data)}`);
  }
  equal((await write('update_shifts', [at(1, { driverId: null, expectedDriverId: people.driver }), at(1, { driverId: null, expectedDriverId: null })])).data.error.code, 'VALIDATION_ERROR', 'duplicate seat');
  const tooMany = await mcp(writer.access_token, client => client.callTool({ name: 'update_shifts', arguments: { changes: Array.from({ length: 51 }, (_, i) => at(i + 1, { driverId: null, expectedDriverId: null })) } })).then(r => !!r.isError, () => true);
  check(tooMany, '50 changes at most');

  const warned = await write('update_shifts', [{ date: day(2), courseId: id(40), cycleNo: 0, slot: 1, driverId: people.driver, expectedDriverId: null },
    { date: day(2), courseId: id(40), cycleNo: 0, slot: 2, driverId: people.admin, expectedDriverId: null }]);
  equal(warned.data.warnings.map(w => [w.kind, w.driverId]).sort(), [['day_off', people.driver], ['not_eligible', people.admin]].sort(), 'saved, with points to review');

  const car = (slot, vehicleId, extra = {}) => at(slot, { vehicleId, expectedDriverId: people.driver, expectedVehicleId: null, ...extra });
  equal((await write('assign_vehicles', [car(1, id(60))])).data.items[0].after.vehicleId, id(60));
  equal((await write('assign_vehicles', [car(1, id(61))])).data.error.code, 'CONFLICT', 'vehicle changed since it was read');
  equal((await write('assign_vehicles', [car(1, id(61), { expectedDriverId: people.viewer, expectedVehicleId: id(60) })])).data.error.code, 'CONFLICT', 'driver changed since it was read');
  equal((await write('assign_vehicles', [car(1, id(62), { expectedVehicleId: id(60) })])).data.error.code, 'VALIDATION_ERROR', 'other tenant vehicle');
  check((await write('assign_vehicles', [{ date: day(1), courseId: id(40), cycleNo: 0, slot: 1, vehicleId: id(61), expectedDriverId: people.driver, expectedVehicleId: id(60) }])).data.error.message.includes('貸出中'), 'vehicle on loan');
  equal((await write('assign_vehicles', [car(5, id(60))])).data.error.code, 'VALIDATION_ERROR', 'empty seat');
  equal((await write('assign_vehicles', [car(1, null, { usesExternalVehicle: true, expectedVehicleId: id(60) })])).data.items[0].after, { driverId: people.driver, vehicleId: null, usesExternalVehicle: true });
  equal((await write('assign_vehicles', [car(1, id(60))])).data.error.code, 'CONFLICT', 'an external vehicle is not overwritten unseen');
  equal((await write('assign_vehicles', [car(1, id(60), { expectedUsesExternalVehicle: true })])).isError, false);
  const cleared = await write('update_shifts', [at(1, { driverId: null, expectedDriverId: people.driver })]);
  equal([cleared.data.items[0].before.vehicleId, seat(1)], [id(60), '- -'], 'clearing returns what is needed to undo');

  const need = extra => [{ date: day(3), courseId: id(40), cycleNo: 0, ...extra }];
  equal((await write('set_staffing_requirements', need({ state: 'working', requiredCount: 2, expectedState: null }))).data.items[0].after, { state: 'working', requiredCount: 2 });
  equal((await write('set_staffing_requirements', need({ state: 'working', expectedState: 'working', expectedRequiredCount: 2 }))).data.error.code, 'VALIDATION_ERROR', 'count is never guessed');
  const planned = (await call(writer.access_token, 'get_shift_context', { from: day(3), to: day(4) })).data.requirements;
  equal(planned.map(r => [r.state, r.source]), [['working', 'date'], ['unset', 'none']]);
  sql(`UPDATE shift_staffing_requirements SET required_count=5 WHERE shift_date='${day(3)}'`);
  for (const state of ['closed', null]) equal((await write('set_staffing_requirements', need({ state, expectedState: 'working', expectedRequiredCount: 2 }))).data.error.code, 'CONFLICT', 'requirement changed since it was read');
  equal((await write('set_staffing_requirements', need({ state: 'closed', expectedState: null }))).data.error.code, 'CONFLICT', 'requirement added since it was read');
  sql(`UPDATE shift_staffing_requirements SET required_count=2 WHERE shift_date='${day(3)}'`);
  equal((await write('set_staffing_requirements', need({ state: null, expectedState: 'working', expectedRequiredCount: 2 }))).data.items[0].before, { state: 'working', requiredCount: 2 });
  equal(sql(`SELECT count(*) FROM shift_staffing_requirements WHERE shift_date='${day(3)}'`), '0');

  // 日報がある人は外せない。同じコースの中で枠を入れ替えるだけなら止めない。
  const today = (slot, driverId, expectedDriverId) => ({ date: day(0), courseId: id(40), cycleNo: 0, slot, driverId, expectedDriverId });
  await write('update_shifts', [today(1, people.driver, null), today(2, people.admin, null)]);
  sql(`INSERT INTO daily_reports_v2(org_id,driver_id,report_date,course_id) VALUES('${orgA}','${people.driver}','${day(0)}','${id(40)}')`);
  for (const next of [null, people.viewer]) {
    const kept = await write('update_shifts', [today(2, null, people.admin), today(1, next, people.driver)]);
    equal([kept.data.error?.code, kept.data.error?.changeIndex, kept.data.error?.message.includes('日報')], ['VALIDATION_ERROR', 1, true], JSON.stringify(kept.data));
  }
  equal([seat(1, day(0)), seat(2, day(0))], [`${people.driver} -`, `${people.admin} -`], 'nothing moved');
  equal((await write('update_shifts', [today(1, people.admin, people.driver), today(2, people.driver, people.admin)])).isError, false, 'swapping seats keeps the report');

  // 外すと消える配車と、手入力の他社車両を履歴に残す。
  sql(`UPDATE shifts SET uses_external_vehicle=true, external_vehicle_company='架空物流', external_vehicle_number='大阪 480 り 5555' WHERE shift_date='${day(0)}' AND slot=1`);
  const lost = await write('update_shifts', [today(1, null, people.admin)]);
  equal(lost.data.items[0].vehicleCleared, true);
  check(!JSON.stringify(lost.data).includes('架空物流'), 'the outside company is kept out of the response');
  equal(sql(`SELECT before->>'externalCompany' FROM shift_change_logs WHERE shift_date='${day(0)}' AND action='assign_vehicle'`), '架空物流');
  const mixedCase = extra => ({ date: day(3), courseId: 'ABCDEFAB-0000-4000-8000-000000000001', cycleNo: 0, slot: 1, driverId: null, expectedDriverId: null, ...extra });
  check((await write('update_shifts', [mixedCase(), mixedCase({ courseId: 'abcdefab-0000-4000-8000-000000000001' })])).data.error.message.includes('重複'), 'UUID case does not hide a duplicate');

  const race2 = await Promise.all([people.viewer, people.admin].map(driverId => call(writer.access_token, 'update_shifts', { changes: [at(1, { driverId, expectedDriverId: null })] })));
  equal(race2.map(r => r.data.error?.code ?? 'ok').sort(), ['CONFLICT', 'ok'], 'only one of two simultaneous changes wins');

  // 変更の範囲が1つだけの接続は、もう片方を変更できない。
  const onlyShifts = await tokenFor('admin', { scopes: ['shifts:read', 'shifts:write'], overrides: wantAll });
  equal((await toolList(onlyShifts.access_token)).filter(t => !t.annotations.readOnlyHint).map(t => t.name).sort(), ['set_staffing_requirements', 'update_shifts']);
  const noVehicle = await write('update_shifts', [{ date: day(1), courseId: id(40), cycleNo: 0, slot: 1, driverId: people.driver, expectedDriverId: people.driver }], onlyShifts.access_token);
  check(!JSON.stringify(noVehicle.data).includes(id(60)), 'vehicle IDs need a vehicle scope');
  const onlyDispatch = await tokenFor('admin', { scopes: ['shifts:read', 'dispatch:write'], overrides: wantAll });
  equal((await toolList(onlyDispatch.access_token)).map(t => t.name).filter(n => ['get_vehicle_availability', 'assign_vehicles', 'update_shifts'].includes(n)).sort(), ['assign_vehicles', 'get_vehicle_availability']);

  // ---- コースの区分 ----
  const [yamato, amazon] = [id(70), id(71)];
  sql(`INSERT INTO carriers VALUES('${yamato}','ヤマト'),('${amazon}','アマゾン'); INSERT INTO company_carriers VALUES('${orgA}','${yamato}'),('${orgA}','${amazon}'),('${orgB}','${yamato}');
    UPDATE courses SET carrier_id='${yamato}'; INSERT INTO courses(id,org_id,carrier_id,name) VALUES('${id(42)}','${orgA}','${yamato}','東コース'),('${id(43)}','${orgA}','${amazon}','南コース');
    INSERT INTO role_capabilities SELECT r, c FROM unnest(ARRAY['${id(30)}','${id(32)}']::uuid[]) r, unnest(ARRAY['can_view_org_settings','can_manage_courses','can_manage_carriers']) c;
    INSERT INTO role_capabilities VALUES('${id(31)}','can_view_org_settings')`);
  const [courseAdmin, courseViewer, courseOther] = [await adminJwt('admin'), await adminJwt('viewer'), await adminJwt('other', { org: orgB })];
  const api = async (token, method, path, body) => {
    const response = await fetch(`${origin}/api/admin/${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  const saveGroup = (body, token = courseAdmin) => api(token, 'POST', 'course-groups', body);
  const ec = await saveGroup({ carrierId: yamato, name: ' EC ', addCourseIds: [id(40)] });
  equal(ec.status, 200, JSON.stringify(ec.data));
  const retail = await saveGroup({ carrierId: yamato, name: 'リテール' });
  const groupOf = course => sql(`SELECT coalesce(group_id::text,'') FROM courses WHERE id='${course}'`);
  const listed = await api(courseViewer, 'GET', 'courses');
  equal([listed.status, listed.data.groups.map(g => g.name), listed.data.courses.filter(c => c.group_name).map(c => [c.name, c.carrier_name, c.group_name])], [200, ['EC', 'リテール'], [['中央コース', 'ヤマト', 'EC']]], 'PostgREST embeds stay unambiguous');
  equal((await api(courseOther, 'GET', 'courses')).data.groups, [], 'groups are private to the company');
  equal((await saveGroup({ carrierId: yamato, name: 'EC' })).status, 409, 'same name');
  equal((await saveGroup({ carrierId: yamato, name: 'EC' }, courseOther)).status, 200, 'another company may use the same name');
  equal([(await saveGroup({ carrierId: yamato, name: ' ' })).status, (await saveGroup({ carrierId: yamato, name: 'あ'.repeat(31) })).status, (await saveGroup({ carrierId: id(99), name: 'X' })).status, (await saveGroup({ carrierId: yamato, name: 'X' }, courseViewer)).status], [400, 400, 400, 403]);
  for (const [course, label] of [[id(41), 'other company'], [id(43), 'other carrier']]) equal((await saveGroup({ carrierId: yamato, name: '入れられない', addCourseIds: [course] })).status, 409, label);
  equal(sql("SELECT count(*) FROM course_groups WHERE name='入れられない'"), '0', 'a refused save leaves nothing');
  equal([(await saveGroup({ id: ec.data.id, name: 'X' }, courseOther)).status, (await api(courseOther, 'DELETE', `course-groups?id=${ec.data.id}`)).status, (await api(courseViewer, 'DELETE', `course-groups?id=${ec.data.id}`)).status], [404, 404, 403]);
  equal((await api(courseAdmin, 'PUT', `courses/${id(42)}`, { group_id: retail.data.id })).status, 200);
  equal((await api(courseAdmin, 'PUT', `courses/${id(43)}`, { group_id: retail.data.id })).status, 400, 'a group belongs to one carrier');
  equal((await api(courseOther, 'PUT', `courses/${id(41)}`, { group_id: ec.data.id })).status, 400, 'a group belongs to one company');
  equal((await saveGroup({ id: ec.data.id, name: 'EC便', addCourseIds: [id(42)], removeCourseIds: [id(40)] })).status, 200);
  equal([groupOf(id(40)), groupOf(id(42))], ['', ec.data.id], 'moving a course between groups');
  equal((await api(courseAdmin, 'PUT', `courses/${id(42)}`, { carrier_id: amazon })).status, 200);
  equal(groupOf(id(42)), '', 'changing the carrier leaves the group');
  await api(courseAdmin, 'PUT', `courses/${id(42)}`, { carrier_id: yamato });
  equal((await saveGroup({ id: ec.data.id, name: 'EC', addCourseIds: [id(40)] })).status, 200);
  equal((await api(courseAdmin, 'DELETE', `course-groups?id=${retail.data.id}`)).status, 200);
  // 自社だけが使うキャリアでも、区分が残っている間は消せない。
  const spare = id(72);
  sql(`INSERT INTO carriers VALUES('${spare}','予備'); INSERT INTO company_carriers VALUES('${orgA}','${spare}')`);
  const spareGroup = (await saveGroup({ carrierId: spare, name: 'EC' })).data.id;
  equal((await api(courseAdmin, 'DELETE', `carriers/${spare}`)).status, 409, 'a carrier with groups is kept');
  await api(courseAdmin, 'DELETE', `course-groups?id=${spareGroup}`);
  equal((await api(courseAdmin, 'DELETE', `carriers/${spare}`)).status, 200);
  sql(`BEGIN; DELETE FROM carriers WHERE id='${yamato}'; DO $$ BEGIN ASSERT (SELECT count(*) FROM courses WHERE group_id IS NOT NULL) = 0; END $$; ROLLBACK`);
  checks++;

  // ---- 会社のルール ----
  const ruleScopes = ['shifts:read', 'shifts:write', 'dispatch:write', 'rules:write'];
  const keeper = await tokenFor('admin', { scopes: ruleScopes, overrides: { scope: ruleScopes.join(' ') } });
  const nextMinute = () => sql('UPDATE mcp_connections SET window_calls=0');
  const saveRule = (args, token = keeper.access_token) => { nextMinute(); return call(token, 'save_company_rule', args); };
  const rulesOf = async token => (await call(token, 'get_context')).data.companyRules;
  equal(await rulesOf(keeper.access_token), []);
  const ban = { body: '佐藤 花子は中央コースに入れない', strength: 'must', check: { kind: 'driver_not_on_course', driverIds: [people.driver], courseIds: [id(40)] } };
  const banned = (await saveRule(ban)).data.saved;
  equal([banned.version, banned.enforced], [1, true]);
  equal((await saveRule(ban)).data.saved.ruleId, banned.ruleId, 'sending it twice keeps one rule');
  check((await saveRule({ ...ban, strength: 'prefer' })).data.error.message.includes('同じ文'), 'the same words are not silently replaced');
  const only = (await saveRule({ body: `[1201](vehicle:${id(60)})は[管理](driver:${people.admin})だけが使う`, strength: 'must', check: { kind: 'vehicle_only_for', vehicleIds: [id(60)], driverIds: [people.admin] } })).data.saved;
  const soft = (await saveRule({ body: '土曜は2人で回す', strength: 'prefer', validUntil: day(30) })).data.saved;
  for (const bad of [{ kind: 'driver_not_on_course', driverIds: [people.other], courseIds: [id(40)] }, { kind: 'driver_not_on_course', driverIds: [people.driver], courseIds: [id(41)] }, { kind: 'vehicle_only_for', vehicleIds: [id(62)], driverIds: [people.driver] }]) {
    equal((await saveRule({ body: '他社の対象', strength: 'must', check: bad })).data.error.code, 'VALIDATION_ERROR', 'other tenant target');
  }
  for (const [kind, target] of [['driver', people.other], ['course', id(41)], ['vehicle', id(62)]]) {
    equal((await saveRule({ body: `[他社](${kind}:${target})の話`, strength: 'must' })).data.error.code, 'VALIDATION_ERROR', `other tenant mention: ${kind}`);
  }
  equal((await saveRule({ body: 'あ'.repeat(201), strength: 'must' })).data.error.code, 'VALIDATION_ERROR', 'one short sentence');
  equal((await saveRule({ body: '期限切れ', strength: 'must', validUntil: day(-1) })).data.error.code, 'VALIDATION_ERROR');

  // 別の人の別の接続にも同じルールが渡る。保存する権限が無い人には、できない理由も渡る。
  const reader = await tokenFor('viewer', { scopes: ['shifts:read'] });
  const readerContext = (await call(reader.access_token, 'get_context')).data;
  equal(readerContext.companyRules.map(r => r.body), [ban.body, `[1201](vehicle:${id(60)})は[管理](driver:${people.admin})だけが使う`, '土曜は2人で回す'], 'everyone in the company shares the rules');
  equal(readerContext.cannotDo.find(d => d.scope === 'rules:write').reason, 'no_permission');
  equal((await call(onlyShifts.access_token, 'get_context')).data.cannotDo.find(d => d.scope === 'rules:write').reason, 'not_allowed_in_connection');
  check(!(await toolList(reader.access_token)).some(t => t.name.includes('company_rule')), 'saving is not offered without permission');

  // 反する変更は1件も保存しない。例外は、反したルールすべてを認めたときだけ通る。
  const on = (slot, driverId, expectedDriverId = null) => ({ date: day(5), courseId: id(40), cycleNo: 0, slot, driverId, expectedDriverId });
  const attempt = (name, changes, allowedRuleIds) => { nextMinute(); return call(keeper.access_token, name, { changes, ...(allowedRuleIds ? { allowedRuleIds } : {}) }); };
  const refusedRule = await attempt('update_shifts', [on(1, people.viewer), on(2, people.driver)]);
  equal([refusedRule.data.error.code, refusedRule.data.error.rules.map(r => [r.ruleId, r.slot])], ['RULE_VIOLATION', [[banned.ruleId, 2]]], JSON.stringify(refusedRule.data));
  equal(sql(`SELECT count(*) FROM shifts WHERE shift_date='${day(5)}'`), '0', 'nothing is saved when a rule is broken');
  equal((await attempt('update_shifts', [on(1, people.driver)], [only.ruleId])).data.error.code, 'RULE_VIOLATION', 'allowing another rule is not enough');
  const excepted = await attempt('update_shifts', [on(1, people.driver)], [banned.ruleId]);
  equal([excepted.isError, excepted.data.ruleNotices.map(r => r.ruleId)], [false, [banned.ruleId]]);
  equal(sql("SELECT count(*) FROM mcp_audit_logs WHERE action='tool.company_rule_exception'"), '1', 'exceptions are recorded');
  const carOn = (vehicleId, expectedDriverId) => ({ date: day(5), courseId: id(40), cycleNo: 0, slot: 1, vehicleId, expectedDriverId, expectedVehicleId: null });
  equal((await attempt('assign_vehicles', [carOn(id(60), people.driver)])).data.error.rules[0].ruleId, only.ruleId, 'reserved vehicle');
  equal((await attempt('assign_vehicles', [carOn(id(61), people.driver)])).isError, false, 'other vehicles are free');
  sql(`UPDATE shifts SET driver_id='${people.admin}', vehicle_id='${id(60)}' WHERE shift_date='${day(5)}' AND slot=1`);
  equal((await attempt('update_shifts', [on(1, people.viewer, people.admin)])).data.error.rules[0].ruleId, only.ruleId, 'changing the driver keeps the vehicle, so it is checked too');
  equal((await attempt('update_shifts', [on(1, null, people.admin)])).isError, false, 'clearing a seat never breaks a rule');

  // 区分のルールは、後からその区分に足したコースにも効く。
  equal((await call(keeper.access_token, 'resolve_entities', { type: 'course_group', queries: ['ＥＣ', 'ヤマトEC', 'リテール'] })).data.results.map(r => r.status), ['matched', 'matched', 'not_found']);
  const shiftGroups = (await call(keeper.access_token, 'get_shift_context', { from: day(5), to: day(5) })).data;
  equal([shiftGroups.courseGroups, shiftGroups.courses.find(c => c.id === id(40)).groupId], [[{ id: ec.data.id, name: 'EC', carrier: 'ヤマト' }], ec.data.id]);
  const otherGroup = sql(`SELECT id FROM course_groups WHERE org_id='${orgB}'`);
  const groupRule = { body: `[管理](driver:${people.admin})は[EC](group:${ec.data.id})に入れない`, strength: 'must', check: { kind: 'driver_not_on_course', driverIds: [people.admin], groupIds: [ec.data.id] } };
  equal((await saveRule({ ...groupRule, check: { ...groupRule.check, groupIds: [otherGroup] } })).data.error.code, 'VALIDATION_ERROR', 'other tenant group');
  equal((await saveRule({ body: `[他社](group:${otherGroup})の話`, strength: 'must' })).data.error.code, 'VALIDATION_ERROR', 'other tenant group mention');
  equal((await saveRule({ ...groupRule, check: { kind: 'driver_not_on_course', driverIds: [people.admin] } })).data.error.code, 'VALIDATION_ERROR', 'a course or a group is required');
  const grouped = (await saveRule(groupRule)).data.saved;
  equal((await rulesOf(keeper.access_token)).find(r => r.ruleId === grouped.ruleId).check.groupIds, [ec.data.id]);
  const onEast = { ...on(1, people.admin), courseId: id(42) };
  equal((await attempt('update_shifts', [on(2, people.admin)])).data.error.rules[0].ruleId, grouped.ruleId, 'a course in the group');
  equal((await attempt('update_shifts', [onEast])).isError, false, 'a course outside the group');
  equal((await attempt('update_shifts', [{ ...onEast, driverId: null, expectedDriverId: people.admin }])).isError, false);
  equal((await api(courseAdmin, 'PUT', `courses/${id(42)}`, { group_id: ec.data.id })).status, 200);
  equal((await attempt('update_shifts', [onEast])).data.error.rules[0].ruleId, grouped.ruleId, 'a course added to the group later');
  const groupScreen = await (await fetch(`${origin}/api/admin/mcp/connections`, { headers: { Authorization: `Bearer ${viewer}` } })).json();
  equal(groupScreen.rules.find(r => r.id === grouped.ruleId).body.map(e => [e.type, e.name ?? e.text]), [['driver', '架空 管理'], ['text', 'は'], ['group', 'EC'], ['text', 'に入れない']]);
  equal((await api(courseAdmin, 'DELETE', `course-groups?id=${ec.data.id}`)).status, 409, 'a group used by a rule is kept');
  sql(`DELETE FROM org_operating_rules WHERE id='${grouped.ruleId}'; DELETE FROM shift_change_logs WHERE course_id='${id(42)}'`);
  equal([(await api(courseAdmin, 'DELETE', `course-groups?id=${ec.data.id}`)).status, groupOf(id(42))], [200, ''], 'courses stay when the group is deleted');

  // 直す・期限・消す。
  equal((await saveRule({ ...ban, ruleId: banned.ruleId, version: 9 })).data.error.code, 'CONFLICT', 'someone else edited the rule');
  equal((await saveRule({ ...ban, ruleId: banned.ruleId })).data.error.code, 'VALIDATION_ERROR');
  equal((await saveRule({ ...ban, strength: 'prefer', ruleId: banned.ruleId, version: 1 })).data.saved.version, 2);
  equal((await attempt('update_shifts', [on(1, people.driver)])).data.ruleNotices.map(r => r.strength), ['prefer'], 'a preference is saved and reported');
  sql(`UPDATE org_operating_rules SET strength='must', valid_until='${day(4)}' WHERE id='${banned.ruleId}'`);
  equal((await attempt('update_shifts', [on(2, people.driver)])).data.ruleNotices, [], 'a rule does not apply after its last day');
  equal((await call(keeper.access_token, 'delete_company_rule', { ruleId: soft.ruleId, version: 7 })).data.error.code, 'CONFLICT');
  equal((await call(keeper.access_token, 'delete_company_rule', { ruleId: soft.ruleId, version: 1 })).isError, false);
  equal((await rulesOf(reader.access_token)).length, 2);
  const ruleScreen = async token => (await fetch(`${origin}/api/admin/mcp/connections`, { headers: { Authorization: `Bearer ${token}` } })).json();
  const removeRule = async (token, rule, version = 1) => (await fetch(`${origin}/api/admin/mcp/rules?id=${rule}&version=${version}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } })).status;
  const onScreen = await ruleScreen(viewer);
  const words = list => list.map(e => e.name ?? e.text ?? e.plate.number_numeric);
  equal([onScreen.canManageRules, onScreen.rules.length, 'changes' in onScreen], [false, 2, false]);
  equal(words(onScreen.rules[1].body), ['1201', 'は', '架空 管理', 'だけが使う'], 'mentions follow the registered names');
  check(onScreen.rules.every(r => r.memberName === '架空 管理' && r.updatedAt), 'the screen shows only the last update');
  const ruleHistory = async (token, input = {}) => (await call(token, 'get_rule_history', input)).data.items;
  equal((await ruleHistory(keeper.access_token)).map(h => [h.action, h.by]), ['deleted', 'updated', 'created', 'created', 'created'].map(action => [action, '架空 管理']), 'the AI can tell who did what');
  const edited = (await ruleHistory(keeper.access_token, { ruleId: banned.ruleId }))[0];
  equal([edited.before.strength, edited.after.strength], ['must', 'prefer']);
  check(await mcp(reader.access_token, async client => !(await client.listTools()).tools.some(t => t.name === 'get_rule_history' || t.name === 'get_shift_change_history')), 'readers have no history tools');
  equal(await mcp(reader.access_token, client => client.callTool({ name: 'get_rule_history', arguments: {} })).then(r => !!r.isError, () => true), true);
  // 顔写真は名簿を見られる人の画面だけ。AIにも渡さない。
  sql(`UPDATE identities SET face_photo_path='${identity.admin}/face.jpg' WHERE id='${identity.admin}'`);
  const photoOf = async token => (await ruleScreen(token)).rules.flatMap(r => r.body).find(e => e.type === 'driver')?.photoUrl;
  equal(await photoOf(admin), null, 'no photo without permission to view members');
  sql(`INSERT INTO role_capabilities VALUES('${id(30)}','can_view_members')`);
  check((await photoOf(await adminJwt('admin'))).includes(`${identity.admin}/face.jpg?token=`), 'members who can see the roster get the photo');
  equal(await photoOf(viewer), null);
  check(!JSON.stringify((await call(keeper.access_token, 'get_context')).data).includes('face.jpg'), 'photos never reach the AI');
  equal((await ruleScreen(await adminJwt('other', { org: orgB }))).rules, []);
  equal([await removeRule(admin, banned.ruleId, 1), await removeRule(admin, banned.ruleId, '')], [409, 404], 'a rule edited since it was shown is not deleted');
  equal([await removeRule(viewer, only.ruleId), await removeRule(await adminJwt('other', { org: orgB }), only.ruleId), await removeRule(admin, only.ruleId), await removeRule(admin, only.ruleId)], [403, 404, 200, 404]);
  equal(sql('SELECT count(*) FROM org_operating_rule_logs'), '6', 'three saves, one edit, two deletions');
  // 後の検査に影響しないよう片付ける。
  sql(`DELETE FROM shifts WHERE shift_date='${day(5)}'; UPDATE org_operating_rules SET deleted_at=now();
    UPDATE mcp_connections SET revoked_at=now() WHERE id=(SELECT id FROM mcp_connections WHERE driver_id='${people.viewer}' ORDER BY created_at DESC LIMIT 1)`);

  // 履歴。AIからの変更だけに接続が残り、画面からの変更と見分けられる。
  check(Number(sql('SELECT count(*) FROM shift_change_logs WHERE mcp_connection_id IS NOT NULL')) >= 8, 'every change is logged');
  equal(sql('SELECT count(*) FROM shift_change_logs WHERE mcp_connection_id IS NULL'), '0');
  sql(`SELECT assign_shift_driver('${orgA}','${people.admin}','${day(4)}','${id(40)}',0,1,'${people.driver}',NULL,true)`);
  equal(sql('SELECT count(*) FROM shift_change_logs WHERE mcp_connection_id IS NULL'), '1', 'changes on screen are not marked as AI');
  check(Number(sql("SELECT count(*) FROM mcp_audit_logs WHERE action='tool.update_shifts' AND result='ok' AND request_id IS NOT NULL")) >= 4);
  check(Number(sql("SELECT count(*) FROM mcp_audit_logs WHERE action='tool.update_shifts' AND error_code='CONFLICT'")) >= 2);
nextMinute();
  const changes = async (token, input = {}) => (await call(token, 'get_shift_change_history', input)).data.items;
  const spoken = await changes(writer.access_token);
  check(spoken.length >= 9 && spoken.every(row => row.by === '架空 管理' && row.course === '中央コース'), JSON.stringify(spoken));
  check(spoken.some(row => row.what === '車両' && row.before === '車両なし' && row.after === '大阪 480 り 1201') && spoken.some(row => row.before === '2人' && row.after === '指定なし'), JSON.stringify(spoken));
  check((await changes(writer.access_token, { from: day(4), to: day(4) })).some(row => row.after === '佐藤 花子'), 'changes made on screen are included');
  check(!(await changes(onlyShifts.access_token)).some(row => row.what === '車両'), 'vehicles stay hidden without vehicle access');
  equal([await changes(writer.access_token, { from: day(300) }), await changes(writer.access_token, { courseId: id(41) })], [[], []]);

  // 権限を外した瞬間から変更できない。DB側も、解除した接続と範囲外の操作を拒否する。
  sql(`DELETE FROM role_capabilities WHERE role_id='${id(30)}' AND capability IN ('can_manage_shifts','can_dispatch')`);
  equal((await toolList(writer.access_token)).filter(t => !t.annotations.readOnlyHint), [], 'losing the permission removes the tools');
  sql(`INSERT INTO role_capabilities VALUES('${id(30)}','can_manage_shifts'),('${id(30)}','can_dispatch')`);
  const direct = (connection, action) => { try { sql(`SET ROLE service_role; SELECT mcp_apply_changes('${orgA}','${people.admin}','${connection}',gen_random_uuid(),'${action}','[{"date":"${day(3)}","courseId":"${id(40)}","cycleNo":0,"slot":1,"driverId":null}]')`); return 'saved'; } catch (error) { return /Invalid connection/.test(String(error.stderr)) ? 'refused' : String(error.stderr); } };
  const connectionOf = scopes => sql(`SELECT id FROM mcp_connections WHERE revoked_at IS NULL AND driver_id='${people.admin}' AND scopes='{${scopes}}' ORDER BY created_at DESC LIMIT 1`);
  equal(direct(connectionOf('shifts:read,shifts:write'), 'assign_vehicles'), 'refused', 'scope is checked in the database too');
  const gone = connectionOf('shifts:read,shifts:write');
  sql(`UPDATE mcp_connections SET revoked_at=now() WHERE id='${gone}'`);
  equal(direct(gone, 'update_shifts'), 'refused', 'a revoked connection cannot finish a write');

  // ---- トークンの用途分離 ----
  equal(await rawStatus(admin), 401, 'admin JWT is not an MCP token');
  equal(await rawStatus(tokens.refresh_token), 401, 'refresh token is not an access token');
  equal((await fetch(`${origin}/api/admin/shifts?start=${day(0)}&end=${day(1)}`, { headers: { Authorization: `Bearer ${tokens.access_token}` } })).status, 401, 'MCP token is not an admin session');
  equal((await fetch(resource.resource, { method: 'POST', headers: { Authorization: `Bearer ${tokens.access_token}`, Origin: 'https://evil.example' }, body: '{}' })).status, 403, 'foreign origin');

  // ---- 更新・再利用・失効 ----
  const refresh = token => exchange({ grant_type: 'refresh_token', refresh_token: token });
  const rotated = await refresh(tokens.refresh_token);
  equal(rotated.status, 200, JSON.stringify(rotated.body));
  check(rotated.body.refresh_token !== tokens.refresh_token, 'refresh token rotates');
  equal((await exchange({ grant_type: 'refresh_token', refresh_token: rotated.body.refresh_token, client_id: 'other-client' })).status, 400, 'other client');
  equal((await refresh(tokens.refresh_token)).status, 400, 'reuse detected');
  equal([await rawStatus(rotated.body.access_token), (await refresh(rotated.body.refresh_token)).status], [401, 400], 'reuse revokes the whole connection');

  const racing = await tokenFor('admin');
  const race = await Promise.all(Array.from({ length: 5 }, () => refresh(racing.refresh_token)));
  check(race.filter(r => r.status === 200).length <= 1, 'parallel refresh succeeds at most once');

  const replay = await tokenFor('admin');
  equal((await exchange({ grant_type: 'authorization_code', code: replay.code, code_verifier: replay.verifier, redirect_uri: redirectUri })).status, 400, 'code is single use');
  equal(await rawStatus(replay.access_token), 401, 'code replay revokes the connection');

  const list = async token => (await fetch(`${origin}/api/admin/mcp/connections`, { headers: { Authorization: `Bearer ${token}` } })).json();
  const remove = async (token, target) => (await fetch(`${origin}/api/admin/mcp/connections?id=${target}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } })).status;
  const managed = await tokenFor('admin');
  const viewerList = await list(viewer);
  equal(viewerList.connections.map(c => c.own), [true], 'members see only their own connection');
  const adminRow = (await list(admin)).connections.find(c => c.own);
  equal(await remove(viewer, adminRow.id), 404, 'members cannot revoke others');
  equal(await remove(await adminJwt('other', { org: orgB }), adminRow.id), 404, 'other tenant cannot revoke');
  equal((await list(await adminJwt('other', { org: orgB }))).connections, [], 'other tenant sees nothing');
  for (const row of (await list(admin)).connections.filter(c => c.own)) equal(await remove(admin, row.id), 200);
  equal([await rawStatus(managed.access_token), (await refresh(managed.refresh_token)).status], [401, 400], 'revoked immediately');

  const byClient = await tokenFor('admin');
  await fetch(discovery.revocation_endpoint, { method: 'POST', body: new URLSearchParams({ client_id: 'e2e-client', token: byClient.refresh_token }) });
  equal([await rawStatus(byClient.access_token), (await refresh(byClient.refresh_token)).status], [401, 400], 'client-side disconnect');

  // ---- 権限・所属・会社の変更は次の呼び出しから効く ----
  sql(`DELETE FROM role_capabilities WHERE role_id='${id(31)}'`);
  equal((await call(limited.access_token, 'get_context')).data.scopes, [], 'removed permission disappears');
  sql(`INSERT INTO role_capabilities VALUES('${id(31)}','can_view_shifts')`);
  for (const [change, undo, label] of [
    [`UPDATE mcp_org_settings SET enabled=false WHERE org_id='${orgA}'`, `UPDATE mcp_org_settings SET enabled=true WHERE org_id='${orgA}'`, 'organization disabled'],
    [`UPDATE organizations SET status='suspended' WHERE id='${orgA}'`, `UPDATE organizations SET status='active' WHERE id='${orgA}'`, 'organization suspended'],
    [`UPDATE drivers SET status='inactive' WHERE id='${people.viewer}'`, `UPDATE drivers SET status='active' WHERE id='${people.viewer}'`, 'member left'],
    [`UPDATE drivers SET org_id='${orgB}' WHERE id='${people.viewer}'`, `UPDATE drivers SET org_id='${orgA}' WHERE id='${people.viewer}'`, 'member moved'],
    [`UPDATE drivers SET token_version=1 WHERE id='${people.viewer}'`, `UPDATE drivers SET token_version=0 WHERE id='${people.viewer}'`, 'membership generation changed'],
  ]) {
    sql(change); equal([await rawStatus(limited.access_token), (await refresh(limited.refresh_token)).status], [401, 400], label); sql(undo);
  }
  equal(await rawStatus(limited.access_token), 200, 'fixture restored');
  sql(`UPDATE mcp_connections SET window_started_at=now(), window_calls=60 WHERE revoked_at IS NULL AND driver_id='${people.viewer}'`);
  equal(await rawStatus(limited.access_token), 429, 'rate limited');
  sql(`UPDATE mcp_connections SET window_started_at=now()-interval '2 minutes' WHERE driver_id='${people.viewer}'`);
  equal(await rawStatus(limited.access_token), 200, 'limit resets');

  for (let i = 0; i < 11; i++) sql(`SELECT mcp_create_connection('${orgA}','${people.admin}','${identity.admin}',0,'capacity-fixture-grant-identifier-${i}','c','c',ARRAY['shifts:read'],now()+interval '1 day')`);
  equal(sql(`SELECT count(*) FROM mcp_connections WHERE driver_id='${people.admin}' AND revoked_at IS NULL`), '10', 'ten live connections per member');
  equal((await settings(admin, false)).status, 200);
  equal((await settings(admin, true)).status, 200);
  equal([await rawStatus(limited.access_token), (await refresh(limited.refresh_token)).status], [401, 400], 'stopping the organization revokes for good');
  equal(sql(`SELECT count(*) FROM mcp_connections WHERE org_id='${orgA}' AND revoked_at IS NULL`), '0');
  limited = await tokenFor('viewer', { scopes: ['shifts:read'] });

  // ---- 記録とDB権限 ----
  equal(sql(`SELECT count(*) FROM mcp_audit_logs WHERE org_id='${orgB}'`), '0');
  check(Number(sql("SELECT count(*) FROM mcp_audit_logs WHERE action='tool.get_shift_context' AND result='ok' AND item_count IS NOT NULL")) >= 2);
  check(Number(sql("SELECT count(*) FROM mcp_audit_logs WHERE error_code='FORBIDDEN'")) >= 1);
  for (const role of ['anon', 'authenticated']) {
    for (const table of ['mcp_org_settings', 'mcp_connections', 'mcp_oauth_records', 'mcp_audit_logs']) equal(sql(`SELECT has_table_privilege('${role}','${table}','SELECT,INSERT,UPDATE,DELETE')`), 'f');
    equal(sql(`SELECT count(*) FROM pg_proc p WHERE p.proname LIKE 'mcp\\_%' AND has_function_privilege('${role}', p.oid, 'EXECUTE')`), '0');
  }
  equal(sql("SELECT has_table_privilege('service_role','mcp_audit_logs','UPDATE,DELETE')"), 'f', 'audit log is append only');
  docker(['stop', '-t', '1', `${tag}-rest`]);
  equal(await rawStatus(limited.access_token), 503, 'database outage fails closed');
  check(!webLog.includes(tokens.access_token) && !webLog.includes(tokens.refresh_token), 'no token in server logs');

  if (process.argv.includes('--live-clients')) {
    docker(['run', '--rm', '-d', '--network', tag, '--name', `${tag}-rest2`, '-p', `127.0.0.1:${restPort}:3000`,
      '-e', `PGRST_DB_URI=postgres://postgres:fixture-only@${tag}-db:5432/postgres`, '-e', 'PGRST_DB_SCHEMAS=public', '-e', 'PGRST_DB_ANON_ROLE=service_role', 'public.ecr.aws/supabase/postgrest:v16.1']);
    await until('postgrest', async () => (await fetch(`http://127.0.0.1:${gatewayPort}/rest/v1/organizations?select=id`)).ok);
    for (const [client_id, redirect_uri, name] of [
      ['https://claude.ai/oauth/mcp-oauth-client-metadata', 'https://claude.ai/api/mcp/auth_callback', 'Claude'],
      ['https://claude.ai/oauth/claude-code-client-metadata', 'http://localhost:54321/callback', 'Claude Code'],
      ['https://chatgpt.com/oauth/client.json', 'https://chatgpt.com/connector_platform_oauth_redirect', 'ChatGPT'],
    ]) {
      const liveGo = browser(); const live = await begin(liveGo, { client_id, redirect_uri });
      check(live.uid, `${name}: ${live.res.status} ${await live.res.text()}`);
      equal((await interact(liveGo, live.uid, 'details', admin)).body.clientName, name);
      const ok = await interact(liveGo, live.uid, 'approve', admin, { scopes: ['shifts:read'] });
      const back = new URL((await liveGo(ok.body.location)).headers.get('location'));
      check(back.href.startsWith(redirect_uri) && back.searchParams.get('code'), `${name} receives a code`);
      console.log(`live client OK: ${name}`);
    }
  }
  console.log(`PASS: ${checks} MCP foundation checks (OAuth, tools, tenant, revocation, outage).`);
} catch (error) {
  console.error(webLog.split('\n').slice(-40).join('\n'));
  throw error;
} finally {
  web?.kill();
  gateway?.close();
  for (const name of ['rest', 'rest2', 'db']) try { docker(['rm', '-f', `${tag}-${name}`]); } catch { /* 未起動 */ }
  try { docker(['network', 'rm', tag]); } catch { /* 未作成 */ }
}
