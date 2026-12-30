-- ハコ虎 Base の利用権限と、担当者のログイン記録。
-- 先に Web 側の「権限が1つでもあれば運営画面へ入れる」判定の修正を公開してから適用する。
BEGIN;
SET LOCAL lock_timeout = '3s';

-- 管理者だけに初期付与する。ほかの人は「ロール・権限」画面で付ける。
INSERT INTO public.role_capabilities(role_id, capability)
SELECT id, 'can_operate_base' FROM public.roles WHERE key = 'ADMIN' AND is_system
ON CONFLICT DO NOTHING;

CREATE TABLE public.base_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id),
  driver_id uuid REFERENCES public.drivers(id) ON DELETE SET NULL,
  device_id uuid NOT NULL,
  device_name text CHECK (length(device_name) BETWEEN 1 AND 60),
  started_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  end_reason text CHECK (end_reason IN ('switched', 'resumed', 'signed_out', 'expired')),
  CHECK ((ended_at IS NULL) = (end_reason IS NULL))
);
-- 1台の端末で同時にログインできる担当者は1人。
CREATE UNIQUE INDEX base_sessions_open_device ON public.base_sessions(org_id, device_id) WHERE ended_at IS NULL;
CREATE INDEX base_sessions_driver ON public.base_sessions(driver_id, started_at DESC);
ALTER TABLE public.base_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.base_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.base_sessions TO service_role;

-- 操作がないまま30分、または開始から12時間で失効する。
CREATE FUNCTION public.base_session_is_live(p_started timestamptz, p_last_seen timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT p_last_seen > now() - interval '30 minutes' AND p_started > now() - interval '12 hours';
$$;

CREATE FUNCTION public.start_base_session(p_org uuid, p_driver uuid, p_identity uuid, p_version integer, p_device uuid, p_device_name text)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_id uuid;
BEGIN
  IF p_org IS NULL OR p_driver IS NULL OR p_identity IS NULL OR p_version IS NULL OR p_device IS NULL THEN
    RAISE EXCEPTION 'invalid base session' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('base-device:' || p_org::text || ':' || p_device::text, 0));
  -- パスキーの確認後に退職・全端末ログアウトが入った場合は開始しない。
  PERFORM 1 FROM public.drivers WHERE id = p_driver AND org_id = p_org AND identity_id = p_identity
    AND token_version = p_version AND status = 'active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'membership mismatch' USING ERRCODE = '42501'; END IF;
  UPDATE public.base_sessions SET ended_at = now(), end_reason = CASE
      WHEN NOT public.base_session_is_live(started_at, last_seen_at) THEN 'expired'
      WHEN driver_id = p_driver THEN 'resumed' ELSE 'switched' END
    WHERE org_id = p_org AND device_id = p_device AND ended_at IS NULL;
  INSERT INTO public.base_sessions(org_id, driver_id, device_id, device_name)
    VALUES (p_org, p_driver, p_device, p_device_name) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- 使えるログインなら最終操作の時刻を進めて true。期限切れはここで終了を記録する。
CREATE FUNCTION public.touch_base_session(p_session uuid, p_org uuid, p_driver uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_live boolean;
BEGIN
  SELECT public.base_session_is_live(started_at, last_seen_at) INTO v_live FROM public.base_sessions
    WHERE id = p_session AND org_id = p_org AND driver_id = p_driver AND ended_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_live THEN
    UPDATE public.base_sessions SET last_seen_at = now() WHERE id = p_session;
  ELSE
    UPDATE public.base_sessions SET ended_at = now(), end_reason = 'expired' WHERE id = p_session;
  END IF;
  RETURN v_live;
END $$;

CREATE FUNCTION public.end_base_session(p_session uuid, p_org uuid, p_driver uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF p_reason IS NULL OR p_reason NOT IN ('switched', 'signed_out') THEN RAISE EXCEPTION 'invalid reason' USING ERRCODE = '22023'; END IF;
  UPDATE public.base_sessions SET ended_at = now(), end_reason = p_reason
    WHERE id = p_session AND org_id = p_org AND driver_id = p_driver AND ended_at IS NULL;
END $$;

REVOKE ALL ON FUNCTION public.base_session_is_live(timestamptz, timestamptz),
  public.start_base_session(uuid, uuid, uuid, integer, uuid, text),
  public.touch_base_session(uuid, uuid, uuid), public.end_base_session(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.base_session_is_live(timestamptz, timestamptz),
  public.start_base_session(uuid, uuid, uuid, integer, uuid, text),
  public.touch_base_session(uuid, uuid, uuid), public.end_base_session(uuid, uuid, uuid, text) TO service_role;
COMMIT;
