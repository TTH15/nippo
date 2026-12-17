-- 外部AI連携（MCP）の接続基盤。設計: docs/development/mcp-foundation.md
-- 業務データの表は変更しない。追加した表はすべてサーバー（service_role）専用。
BEGIN;

-- 会社ごとの連携可否。行が無い会社は無効。
CREATE TABLE public.mcp_org_settings (
  org_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES public.drivers(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 本人が許可した接続。所属・世代に固定し、どちらかが変われば使えなくなる。
CREATE TABLE public.mcp_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES public.drivers(id) ON DELETE CASCADE,
  identity_id uuid NOT NULL REFERENCES public.identities(id) ON DELETE CASCADE,
  token_version integer NOT NULL CHECK (token_version >= 0),
  grant_id text NOT NULL UNIQUE CHECK (length(grant_id) BETWEEN 20 AND 128),
  client_id text NOT NULL CHECK (length(client_id) BETWEEN 1 AND 500),
  client_name text NOT NULL CHECK (length(client_name) BETWEEN 1 AND 120),
  scopes text[] NOT NULL CHECK (cardinality(scopes) BETWEEN 1 AND 30),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  activated_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES public.drivers(id) ON DELETE SET NULL,
  window_started_at timestamptz,
  window_calls integer NOT NULL DEFAULT 0
);
CREATE INDEX idx_mcp_connections_org ON public.mcp_connections (org_id, created_at DESC);
CREATE INDEX idx_mcp_connections_driver ON public.mcp_connections (driver_id);

-- OAuthライブラリの保存領域。IDはハッシュ、本文はアプリ側で暗号化済み。
CREATE TABLE public.mcp_oauth_records (
  model text NOT NULL CHECK (length(model) BETWEEN 1 AND 60),
  id_hash text NOT NULL CHECK (id_hash ~ '^[0-9a-f]{64}$'),
  uid_hash text CHECK (uid_hash ~ '^[0-9a-f]{64}$'),
  grant_id text,
  payload text NOT NULL,
  consumed_at timestamptz,
  expires_at timestamptz,
  PRIMARY KEY (model, id_hash)
);
CREATE INDEX idx_mcp_oauth_records_grant ON public.mcp_oauth_records (grant_id) WHERE grant_id IS NOT NULL;
CREATE INDEX idx_mcp_oauth_records_uid ON public.mcp_oauth_records (model, uid_hash) WHERE uid_hash IS NOT NULL;
CREATE INDEX idx_mcp_oauth_records_expiry ON public.mcp_oauth_records (expires_at);

-- 操作の記録。引数・応答の本文・トークンは保存しない。
CREATE TABLE public.mcp_audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_driver_id uuid REFERENCES public.drivers(id) ON DELETE SET NULL,
  connection_id uuid REFERENCES public.mcp_connections(id) ON DELETE SET NULL,
  request_id uuid,
  action text NOT NULL CHECK (length(action) BETWEEN 1 AND 80),
  result text NOT NULL CHECK (result IN ('ok', 'error')),
  error_code text CHECK (length(error_code) <= 40),
  item_count integer,
  duration_ms integer
);
CREATE INDEX idx_mcp_audit_logs_org ON public.mcp_audit_logs (org_id, created_at DESC);

ALTER TABLE public.mcp_org_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_oauth_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mcp_org_settings, public.mcp_connections, public.mcp_oauth_records, public.mcp_audit_logs FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.mcp_audit_logs_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.mcp_org_settings, public.mcp_connections TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mcp_oauth_records TO service_role;
GRANT SELECT, INSERT ON TABLE public.mcp_audit_logs TO service_role;
GRANT USAGE ON SEQUENCE public.mcp_audit_logs_id_seq TO service_role;

CREATE FUNCTION public.mcp_set_org_enabled(p_org uuid, p_actor uuid, p_enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF p_enabled IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.drivers WHERE id = p_actor AND org_id = p_org AND status = 'active'
  ) THEN RAISE EXCEPTION 'Invalid actor' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO public.mcp_org_settings(org_id, enabled, updated_by) VALUES (p_org, p_enabled, p_actor)
    ON CONFLICT (org_id) DO UPDATE SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now();
  -- 停止したら全員の接続を失効させる。再開しても、漏れたかもしれないトークンは戻らない。
  IF NOT p_enabled THEN
    WITH stopped AS (
      UPDATE public.mcp_connections SET revoked_at = now(), revoked_by = p_actor
        WHERE org_id = p_org AND revoked_at IS NULL RETURNING grant_id
    ) DELETE FROM public.mcp_oauth_records r USING stopped WHERE r.grant_id = stopped.grant_id;
  END IF;
  INSERT INTO public.mcp_audit_logs(org_id, actor_driver_id, action, result)
    VALUES (p_org, p_actor, CASE WHEN p_enabled THEN 'settings.enable' ELSE 'settings.disable' END, 'ok');
END $$;

-- 許可した瞬間の所属・世代・会社の許可を同じトランザクションで確認する。
CREATE FUNCTION public.mcp_create_connection(
  p_org uuid, p_driver uuid, p_identity uuid, p_version integer,
  p_grant_id text, p_client_id text, p_client_name text, p_scopes text[], p_expires_at timestamptz
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE created uuid; old_connection uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('mcp-member:' || p_driver::text, 0));
  PERFORM 1 FROM public.drivers d JOIN public.organizations o ON o.id = d.org_id
    WHERE d.id = p_driver AND d.org_id = p_org AND d.identity_id = p_identity
      AND d.token_version = p_version AND d.status = 'active' AND o.status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid member' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM public.mcp_org_settings WHERE org_id = p_org AND enabled FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Integration disabled' USING ERRCODE = 'P0001'; END IF;
  IF p_expires_at IS NULL OR p_expires_at <= now() OR p_expires_at > now() + interval '91 days' THEN
    RAISE EXCEPTION 'Invalid expiry' USING ERRCODE = '22023';
  END IF;
  -- 1人の有効な接続は10件まで。超える分は、長く使っていない順に解除する。
  FOR old_connection IN SELECT id FROM public.mcp_connections
    WHERE org_id = p_org AND driver_id = p_driver AND revoked_at IS NULL AND expires_at > now()
    ORDER BY coalesce(last_used_at, activated_at, created_at) DESC, id OFFSET 9
  LOOP PERFORM public.mcp_revoke_connection(p_org, p_driver, old_connection, true); END LOOP;
  INSERT INTO public.mcp_connections(org_id, driver_id, identity_id, token_version, grant_id, client_id, client_name, scopes, expires_at)
    VALUES (p_org, p_driver, p_identity, p_version, p_grant_id, p_client_id, p_client_name, p_scopes, p_expires_at)
    RETURNING id INTO created;
  INSERT INTO public.mcp_audit_logs(org_id, actor_driver_id, connection_id, action, result)
    VALUES (p_org, p_driver, created, 'connection.approve', 'ok');
  RETURN created;
END $$;

-- 呼び出しごとの照合。失効・退職・権限世代の変更・会社の停止は次の呼び出しから効く。
-- p_limit が NULL のときはトークン発行時の照合で、回数を数えない。
CREATE FUNCTION public.mcp_use_connection(p_grant_id text, p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE c public.mcp_connections; org_name text; calls integer; started timestamptz;
BEGIN
  SELECT * INTO c FROM public.mcp_connections WHERE grant_id = p_grant_id FOR UPDATE;
  IF NOT FOUND OR c.revoked_at IS NOT NULL OR c.expires_at <= now() THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;
  SELECT o.name INTO org_name FROM public.drivers d
    JOIN public.organizations o ON o.id = d.org_id
    JOIN public.mcp_org_settings s ON s.org_id = o.id AND s.enabled
    WHERE d.id = c.driver_id AND d.org_id = c.org_id AND d.identity_id = c.identity_id
      AND d.token_version = c.token_version AND d.status = 'active' AND o.status = 'active';
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'invalid'); END IF;
  IF p_limit IS NULL THEN
    UPDATE public.mcp_connections SET activated_at = coalesce(activated_at, now()) WHERE id = c.id;
  ELSE
    IF c.window_started_at IS NULL OR c.window_started_at <= now() - interval '1 minute' THEN
      started := now(); calls := 1;
    ELSE
      started := c.window_started_at; calls := c.window_calls + 1;
    END IF;
    IF calls > p_limit THEN RETURN jsonb_build_object('status', 'rate_limited'); END IF;
    UPDATE public.mcp_connections SET window_started_at = started, window_calls = calls, last_used_at = now() WHERE id = c.id;
  END IF;
  RETURN jsonb_build_object('status', 'ok', 'connectionId', c.id, 'orgId', c.org_id, 'orgName', org_name,
    'driverId', c.driver_id, 'identityId', c.identity_id, 'clientId', c.client_id, 'scopes', to_jsonb(c.scopes));
END $$;

-- 接続の解除とトークンの削除を同時に確定する。p_org / p_driver は呼び出し元が持つ範囲。
CREATE FUNCTION public.mcp_revoke_connection(p_org uuid, p_actor uuid, p_connection uuid, p_own_only boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE target text;
BEGIN
  UPDATE public.mcp_connections SET revoked_at = now(), revoked_by = p_actor
    WHERE id = p_connection AND org_id = p_org AND revoked_at IS NULL
      AND (p_own_only IS FALSE OR driver_id = p_actor)
    RETURNING grant_id INTO target;
  IF target IS NULL THEN RETURN false; END IF;
  DELETE FROM public.mcp_oauth_records WHERE grant_id = target;
  INSERT INTO public.mcp_audit_logs(org_id, actor_driver_id, connection_id, action, result)
    VALUES (p_org, p_actor, p_connection, 'connection.revoke', 'ok');
  RETURN true;
END $$;

-- 連携先からの解除、または更新用トークンの再利用を検出したとき。
CREATE FUNCTION public.mcp_revoke_grant(p_grant_id text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE c public.mcp_connections;
BEGIN
  UPDATE public.mcp_connections SET revoked_at = now() WHERE grant_id = p_grant_id AND revoked_at IS NULL RETURNING * INTO c;
  DELETE FROM public.mcp_oauth_records WHERE grant_id = p_grant_id;
  IF c.id IS NOT NULL THEN
    INSERT INTO public.mcp_audit_logs(org_id, actor_driver_id, connection_id, action, result)
      VALUES (c.org_id, NULL, c.id, 'connection.client_revoke', 'ok');
  END IF;
END $$;

-- ログイン前に呼べるOAuth入口の回数制限と、期限切れの片付け。p_bucket はハッシュ済みの送信元。
CREATE FUNCTION public.mcp_take_request(p_bucket text, p_limit integer)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE used integer;
BEGIN
  DELETE FROM public.mcp_oauth_records WHERE (model, id_hash) IN (
    SELECT model, id_hash FROM public.mcp_oauth_records WHERE expires_at < now() - interval '1 hour' LIMIT 200 FOR UPDATE SKIP LOCKED);
  IF p_bucket IS NULL THEN RETURN true; END IF;
  INSERT INTO public.auth_request_budgets AS b(bucket, hits, expires_at) VALUES ('mcp:' || p_bucket, 1, now() + interval '1 minute')
    ON CONFLICT (bucket) DO UPDATE SET hits = CASE WHEN b.expires_at <= now() THEN 1 ELSE b.hits + 1 END,
      expires_at = CASE WHEN b.expires_at <= now() THEN excluded.expires_at ELSE b.expires_at END
    RETURNING hits INTO used;
  RETURN used <= p_limit;
END $$;

REVOKE ALL ON FUNCTION public.mcp_set_org_enabled(uuid, uuid, boolean),
  public.mcp_take_request(text, integer),
  public.mcp_create_connection(uuid, uuid, uuid, integer, text, text, text, text[], timestamptz),
  public.mcp_use_connection(text, integer),
  public.mcp_revoke_connection(uuid, uuid, uuid, boolean),
  public.mcp_revoke_grant(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_set_org_enabled(uuid, uuid, boolean),
  public.mcp_take_request(text, integer),
  public.mcp_create_connection(uuid, uuid, uuid, integer, text, text, text, text[], timestamptz),
  public.mcp_use_connection(text, integer),
  public.mcp_revoke_connection(uuid, uuid, uuid, boolean),
  public.mcp_revoke_grant(text) TO service_role;

COMMIT;
