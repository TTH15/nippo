-- 会社のルール。運営者の誰がAIを使っても同じ前提で動くよう、会社ごとに1件ずつ持つ。
-- 設計: docs/development/mcp-foundation.md。20261217070000_mcp_write_tools.sql の後に適用する。
BEGIN;
SET LOCAL lock_timeout = '3s';

-- body は人とAIが読む文。人・コース・車両は [名前](driver:ID) の形で入り、画面でチップやナンバープレートになる。
-- check_kind があるものだけ、保存時にDBが機械的に確かめる。
CREATE TABLE public.org_operating_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  strength text NOT NULL CHECK (strength IN ('must', 'prefer')),
  check_kind text CHECK (check_kind IN ('driver_not_on_course', 'vehicle_only_for')),
  driver_ids uuid[] NOT NULL DEFAULT '{}',
  course_ids uuid[] NOT NULL DEFAULT '{}',
  vehicle_ids uuid[] NOT NULL DEFAULT '{}',
  valid_until date,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.drivers(id) ON DELETE SET NULL,
  deleted_at timestamptz,
  CHECK (CASE check_kind
    WHEN 'driver_not_on_course' THEN cardinality(driver_ids) BETWEEN 1 AND 50 AND cardinality(course_ids) BETWEEN 1 AND 50 AND cardinality(vehicle_ids) = 0
    WHEN 'vehicle_only_for' THEN cardinality(driver_ids) BETWEEN 1 AND 50 AND cardinality(vehicle_ids) BETWEEN 1 AND 50 AND cardinality(course_ids) = 0
    ELSE cardinality(driver_ids) + cardinality(course_ids) + cardinality(vehicle_ids) = 0 END)
);
CREATE INDEX idx_org_operating_rules_org ON public.org_operating_rules (org_id, created_at) WHERE deleted_at IS NULL;

CREATE TABLE public.org_operating_rule_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  rule_id uuid NOT NULL REFERENCES public.org_operating_rules(id) ON DELETE CASCADE,
  actor_driver_id uuid REFERENCES public.drivers(id) ON DELETE SET NULL,
  connection_id uuid REFERENCES public.mcp_connections(id) ON DELETE SET NULL,
  before jsonb,
  after jsonb
);
CREATE INDEX idx_org_operating_rule_logs_rule ON public.org_operating_rule_logs (rule_id, id DESC);

ALTER TABLE public.org_operating_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_operating_rule_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.org_operating_rules, public.org_operating_rule_logs FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.org_operating_rule_logs_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.org_operating_rules TO service_role;
GRANT SELECT, INSERT ON TABLE public.org_operating_rule_logs TO service_role;
GRANT USAGE ON SEQUENCE public.org_operating_rule_logs_id_seq TO service_role;

-- 照合した後に解除・停止された接続では保存しない。
CREATE FUNCTION public.mcp_require_connection(p_org uuid, p_actor uuid, p_connection uuid, p_scope text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.mcp_connections k
    JOIN public.mcp_org_settings o ON o.org_id = k.org_id AND o.enabled
    JOIN public.drivers d ON d.id = k.driver_id AND d.org_id = k.org_id AND d.status = 'active' AND d.token_version = k.token_version
    WHERE k.id = p_connection AND k.org_id = p_org AND k.driver_id = p_actor
      AND k.revoked_at IS NULL AND k.expires_at > now() AND p_scope = ANY (k.scopes)
    FOR SHARE OF k;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid connection' USING ERRCODE = 'P0001'; END IF;
END $$;

-- p_rule が NULL なら新規。直すときは読み取った版（p_version）が今の版と同じときだけ保存する。
CREATE FUNCTION public.mcp_save_rule(p_org uuid, p_actor uuid, p_connection uuid, p_request uuid, p_rule uuid, p_version integer, p_value jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  r public.org_operating_rules; n public.org_operating_rules; v_before jsonb;
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date;
BEGIN
  PERFORM public.mcp_require_connection(p_org, p_actor, p_connection, 'rules:write');
  PERFORM pg_advisory_xact_lock(hashtextextended('org_operating_rules:' || p_org::text, 0));
  n.body := btrim(p_value->>'body'); n.strength := p_value->>'strength'; n.check_kind := p_value->>'checkKind'; n.valid_until := (p_value->>'validUntil')::date;
  n.driver_ids := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p_value->'driverIds', '[]')) x ORDER BY 1);
  n.course_ids := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p_value->'courseIds', '[]')) x ORDER BY 1);
  n.vehicle_ids := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p_value->'vehicleIds', '[]')) x ORDER BY 1);
  IF n.valid_until < v_today THEN RAISE EXCEPTION '期限は今日以降にしてください' USING ERRCODE = 'MCP01'; END IF;
  IF (SELECT count(*) FROM public.drivers d WHERE d.org_id = p_org AND d.id = ANY (n.driver_ids)) <> cardinality(n.driver_ids)
    OR (SELECT count(*) FROM public.courses c WHERE c.org_id = p_org AND c.id = ANY (n.course_ids)) <> cardinality(n.course_ids)
    OR (SELECT count(*) FROM public.vehicles v WHERE v.owner_org_id = p_org AND v.id = ANY (n.vehicle_ids)) <> cardinality(n.vehicle_ids)
    OR EXISTS (SELECT 1 FROM regexp_matches(n.body, '\]\((driver|course|vehicle):([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\)', 'gi') m WHERE CASE lower(m[1])
      WHEN 'driver' THEN NOT EXISTS (SELECT 1 FROM public.drivers d WHERE d.org_id = p_org AND d.id = m[2]::uuid)
      WHEN 'course' THEN NOT EXISTS (SELECT 1 FROM public.courses c WHERE c.org_id = p_org AND c.id = m[2]::uuid)
      ELSE NOT EXISTS (SELECT 1 FROM public.vehicles v WHERE v.owner_org_id = p_org AND v.id = m[2]::uuid) END) THEN
    RAISE EXCEPTION '対象の人・コース・車両が見つかりません' USING ERRCODE = 'MCP01';
  END IF;

  IF p_rule IS NULL THEN
    -- 応答が届かずに送り直されても、同じルールを増やさない。
    SELECT * INTO r FROM public.org_operating_rules o WHERE o.org_id = p_org AND o.deleted_at IS NULL AND o.body = n.body
      AND (o.valid_until IS NULL OR o.valid_until >= v_today) LIMIT 1;
    IF FOUND AND (r.strength, r.check_kind, r.driver_ids, r.course_ids, r.vehicle_ids, r.valid_until)
      IS DISTINCT FROM (n.strength, n.check_kind, n.driver_ids, n.course_ids, n.vehicle_ids, n.valid_until) THEN
      RAISE EXCEPTION '同じ文のルールがあります。ruleId を指定して直してください' USING ERRCODE = 'MCP01';
    END IF;
    IF r.id IS NULL THEN
      IF (SELECT count(*) FROM public.org_operating_rules o WHERE o.org_id = p_org AND o.deleted_at IS NULL AND (o.valid_until IS NULL OR o.valid_until >= v_today)) >= 100 THEN
        RAISE EXCEPTION 'ルールは100件までです。使わないルールを消してください' USING ERRCODE = 'MCP01';
      END IF;
      INSERT INTO public.org_operating_rules(org_id, body, strength, check_kind, driver_ids, course_ids, vehicle_ids, valid_until, updated_by)
        VALUES (p_org, n.body, n.strength, n.check_kind, n.driver_ids, n.course_ids, n.vehicle_ids, n.valid_until, p_actor) RETURNING * INTO r;
      INSERT INTO public.org_operating_rule_logs(org_id, rule_id, actor_driver_id, connection_id, after) VALUES (p_org, r.id, p_actor, p_connection, to_jsonb(r));
    END IF;
  ELSE
    SELECT * INTO r FROM public.org_operating_rules o WHERE o.id = p_rule AND o.org_id = p_org AND o.deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION '対象のルールが見つかりません' USING ERRCODE = 'MCP01'; END IF;
    IF r.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'Rule changed' USING ERRCODE = '40001'; END IF;
    v_before := to_jsonb(r);
    UPDATE public.org_operating_rules o SET body = n.body, strength = n.strength, check_kind = n.check_kind, driver_ids = n.driver_ids,
      course_ids = n.course_ids, vehicle_ids = n.vehicle_ids, valid_until = n.valid_until, version = o.version + 1, updated_by = p_actor, updated_at = now()
      WHERE o.id = r.id AND o.org_id = p_org RETURNING * INTO r;
    INSERT INTO public.org_operating_rule_logs(org_id, rule_id, actor_driver_id, connection_id, before, after) VALUES (p_org, r.id, p_actor, p_connection, v_before, to_jsonb(r));
  END IF;
  INSERT INTO public.mcp_audit_logs(org_id, actor_driver_id, connection_id, request_id, action, result, item_count)
    VALUES (p_org, p_actor, p_connection, p_request, 'tool.save_company_rule', 'ok', 1);
  RETURN jsonb_build_object('id', r.id, 'version', r.version);
END $$;

-- 画面から消すときは p_connection が NULL。権限は呼び出し側で確かめる。見ていた版と違えば消さない。
CREATE FUNCTION public.mcp_delete_rule(p_org uuid, p_actor uuid, p_connection uuid, p_request uuid, p_rule uuid, p_version integer)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE r public.org_operating_rules;
BEGIN
  IF p_connection IS NOT NULL THEN PERFORM public.mcp_require_connection(p_org, p_actor, p_connection, 'rules:write'); END IF;
  SELECT * INTO r FROM public.org_operating_rules o WHERE o.id = p_rule AND o.org_id = p_org AND o.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '対象のルールが見つかりません' USING ERRCODE = 'MCP01'; END IF;
  IF r.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'Rule changed' USING ERRCODE = '40001'; END IF;
  UPDATE public.org_operating_rules o SET deleted_at = now(), version = o.version + 1, updated_by = p_actor, updated_at = now() WHERE o.id = r.id AND o.org_id = p_org;
  INSERT INTO public.org_operating_rule_logs(org_id, rule_id, actor_driver_id, connection_id, before) VALUES (p_org, r.id, p_actor, p_connection, to_jsonb(r));
  IF p_connection IS NOT NULL THEN
    INSERT INTO public.mcp_audit_logs(org_id, actor_driver_id, connection_id, request_id, action, result, item_count)
      VALUES (p_org, p_actor, p_connection, p_request, 'tool.delete_company_rule', 'ok', 1);
  END IF;
END $$;

-- 変更を保存し、その結果を会社のルールと照らす。「必ず」に反すれば、全件を取り消して MCP02 を返す。
-- 利用者が例外として認めたルールは p_allowed に入る。「できれば」に反するものは保存して知らせる。
CREATE FUNCTION public.mcp_apply_changes_with_rules(
  p_org uuid, p_actor uuid, p_connection uuid, p_request uuid, p_action text, p_changes jsonb, p_allowed uuid[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' SET lock_timeout = '5s' SET statement_timeout = '20s' AS $$
DECLARE v_items jsonb; v_found jsonb; v_blocked jsonb; v_excepted integer;
BEGIN
  v_items := public.mcp_apply_changes(p_org, p_actor, p_connection, p_request, p_action, p_changes);
  SELECT coalesce(jsonb_agg(jsonb_build_object('ruleId', r.id, 'body', r.body, 'strength', r.strength,
      'date', e->>'date', 'courseId', e->>'courseId', 'cycleNo', (e->>'cycleNo')::integer, 'slot', (e->>'slot')::integer) ORDER BY e->>'date', r.id), '[]')
    INTO v_found
    FROM jsonb_array_elements(v_items) e JOIN public.org_operating_rules r ON r.org_id = p_org AND r.deleted_at IS NULL
      AND (r.valid_until IS NULL OR r.valid_until >= (e->>'date')::date)
    WHERE (e->>'changed')::boolean AND e->'after'->>'driverId' IS NOT NULL AND CASE r.check_kind
      WHEN 'driver_not_on_course' THEN p_action = 'update_shifts' AND (e->'after'->>'driverId')::uuid = ANY (r.driver_ids) AND (e->>'courseId')::uuid = ANY (r.course_ids)
      WHEN 'vehicle_only_for' THEN (e->'after'->>'vehicleId')::uuid = ANY (r.vehicle_ids) AND (e->'after'->>'driverId')::uuid <> ALL (r.driver_ids)
      ELSE false END;
  SELECT jsonb_agg(f) INTO v_blocked FROM jsonb_array_elements(v_found) f
    WHERE f->>'strength' = 'must' AND (f->>'ruleId')::uuid <> ALL (coalesce(p_allowed, '{}'));
  IF v_blocked IS NOT NULL THEN RAISE EXCEPTION 'Company rule' USING ERRCODE = 'MCP02', DETAIL = v_blocked::text; END IF;
  SELECT count(*) INTO v_excepted FROM jsonb_array_elements(v_found) f WHERE f->>'strength' = 'must';
  IF v_excepted > 0 THEN
    INSERT INTO public.mcp_audit_logs(org_id, actor_driver_id, connection_id, request_id, action, result, item_count)
      VALUES (p_org, p_actor, p_connection, p_request, 'tool.company_rule_exception', 'ok', v_excepted);
  END IF;
  RETURN jsonb_build_object('items', v_items, 'rules', v_found);
END $$;

REVOKE ALL ON FUNCTION public.mcp_require_connection(uuid, uuid, uuid, text), public.mcp_save_rule(uuid, uuid, uuid, uuid, uuid, integer, jsonb),
  public.mcp_delete_rule(uuid, uuid, uuid, uuid, uuid, integer), public.mcp_apply_changes_with_rules(uuid, uuid, uuid, uuid, text, jsonb, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_require_connection(uuid, uuid, uuid, text), public.mcp_save_rule(uuid, uuid, uuid, uuid, uuid, integer, jsonb),
  public.mcp_delete_rule(uuid, uuid, uuid, uuid, uuid, integer), public.mcp_apply_changes_with_rules(uuid, uuid, uuid, uuid, text, jsonb, uuid[]) TO service_role;

COMMIT;
