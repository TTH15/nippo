-- コースの区分。キャリアとコースの間に、会社が自由に作るまとまり（例: ヤマトの EC / リテール）。
-- 請求・集計・日報項目はキャリアのまま変えない。20261217090000_mcp_company_rules.sql の後に適用する。
BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE TABLE public.course_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  carrier_id uuid NOT NULL REFERENCES public.carriers(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 30),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, carrier_id, name),
  UNIQUE (id, org_id, carrier_id)
);
ALTER TABLE public.course_groups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.course_groups FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.course_groups TO service_role;

-- 他社や別のキャリアの区分には入れられない。
-- courses から course_groups への外部キーはこの1本だけにする（2本あると PostgREST の埋め込みが曖昧になり 500 になる。migration 180）。
ALTER TABLE public.courses ADD COLUMN group_id uuid;
ALTER TABLE public.courses ADD CONSTRAINT courses_group_fk FOREIGN KEY (group_id, org_id, carrier_id)
  REFERENCES public.course_groups (id, org_id, carrier_id) ON DELETE SET NULL (group_id);
ALTER TABLE public.courses ADD CONSTRAINT courses_group_needs_carrier CHECK (group_id IS NULL OR carrier_id IS NOT NULL);
-- キャリアを変えたコースは、新しい区分を選んでいなければ区分なしに戻す。
CREATE FUNCTION public.clear_course_group_on_carrier_change() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.carrier_id IS NULL OR (NEW.carrier_id IS DISTINCT FROM OLD.carrier_id AND NEW.group_id IS NOT DISTINCT FROM OLD.group_id) THEN NEW.group_id := NULL; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.clear_course_group_on_carrier_change() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_clear_course_group BEFORE UPDATE OF carrier_id ON public.courses
  FOR EACH ROW EXECUTE FUNCTION public.clear_course_group_on_carrier_change();
CREATE INDEX idx_courses_group ON public.courses (group_id) WHERE group_id IS NOT NULL;

-- 名前と、入れるコース・外すコースをまとめて保存する。画面に出ていないコースは触らない。
CREATE FUNCTION public.save_course_group(p_org uuid, p_group uuid, p_carrier uuid, p_name text, p_add uuid[], p_remove uuid[])
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE g public.course_groups; v_count integer;
BEGIN
  IF p_group IS NULL THEN
    INSERT INTO public.course_groups(org_id, carrier_id, name) VALUES (p_org, p_carrier, btrim(p_name)) RETURNING * INTO g;
  ELSE
    UPDATE public.course_groups o SET name = btrim(p_name) WHERE o.id = p_group AND o.org_id = p_org RETURNING * INTO g;
    IF NOT FOUND THEN RAISE EXCEPTION 'Group not found' USING ERRCODE = 'CGR01'; END IF;
  END IF;
  UPDATE public.courses c SET group_id = NULL WHERE c.org_id = p_org AND c.group_id = g.id AND c.id = ANY (p_remove);
  UPDATE public.courses c SET group_id = g.id WHERE c.org_id = p_org AND c.carrier_id = g.carrier_id AND c.id = ANY (p_add);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> (SELECT count(DISTINCT x) FROM unnest(p_add) x) THEN RAISE EXCEPTION 'Course not found' USING ERRCODE = 'CGR02'; END IF;
  RETURN g.id;
END $$;
REVOKE ALL ON FUNCTION public.save_course_group(uuid, uuid, uuid, text, uuid[], uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_course_group(uuid, uuid, uuid, text, uuid[], uuid[]) TO service_role;

-- 会社のルールで区分を指せるようにする。保存するときに区分の中身を見るので、後から足したコースにも効く。
ALTER TABLE public.org_operating_rules ADD COLUMN group_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE public.org_operating_rules DROP CONSTRAINT org_operating_rules_check;
ALTER TABLE public.org_operating_rules ADD CONSTRAINT org_operating_rules_check CHECK (CASE check_kind
  WHEN 'driver_not_on_course' THEN cardinality(driver_ids) BETWEEN 1 AND 50 AND cardinality(course_ids) + cardinality(group_ids) BETWEEN 1 AND 50 AND cardinality(vehicle_ids) = 0
  WHEN 'vehicle_only_for' THEN cardinality(driver_ids) BETWEEN 1 AND 50 AND cardinality(vehicle_ids) BETWEEN 1 AND 50 AND cardinality(course_ids) + cardinality(group_ids) = 0
  ELSE cardinality(driver_ids) + cardinality(course_ids) + cardinality(group_ids) + cardinality(vehicle_ids) = 0 END);

-- 以下の2つは 20261217090000 の関数に区分を足したもの。
CREATE OR REPLACE FUNCTION public.mcp_save_rule(p_org uuid, p_actor uuid, p_connection uuid, p_request uuid, p_rule uuid, p_version integer, p_value jsonb)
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
  n.group_ids := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p_value->'groupIds', '[]')) x ORDER BY 1);
  n.vehicle_ids := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p_value->'vehicleIds', '[]')) x ORDER BY 1);
  IF n.valid_until < v_today THEN RAISE EXCEPTION '期限は今日以降にしてください' USING ERRCODE = 'MCP01'; END IF;
  IF (SELECT count(*) FROM public.drivers d WHERE d.org_id = p_org AND d.id = ANY (n.driver_ids)) <> cardinality(n.driver_ids)
    OR (SELECT count(*) FROM public.courses c WHERE c.org_id = p_org AND c.id = ANY (n.course_ids)) <> cardinality(n.course_ids)
    OR (SELECT count(*) FROM public.course_groups g WHERE g.org_id = p_org AND g.id = ANY (n.group_ids)) <> cardinality(n.group_ids)
    OR (SELECT count(*) FROM public.vehicles v WHERE v.owner_org_id = p_org AND v.id = ANY (n.vehicle_ids)) <> cardinality(n.vehicle_ids)
    OR EXISTS (SELECT 1 FROM regexp_matches(n.body, '\]\((driver|course|group|vehicle):([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\)', 'gi') m WHERE CASE lower(m[1])
      WHEN 'driver' THEN NOT EXISTS (SELECT 1 FROM public.drivers d WHERE d.org_id = p_org AND d.id = m[2]::uuid)
      WHEN 'course' THEN NOT EXISTS (SELECT 1 FROM public.courses c WHERE c.org_id = p_org AND c.id = m[2]::uuid)
      WHEN 'group' THEN NOT EXISTS (SELECT 1 FROM public.course_groups g WHERE g.org_id = p_org AND g.id = m[2]::uuid)
      ELSE NOT EXISTS (SELECT 1 FROM public.vehicles v WHERE v.owner_org_id = p_org AND v.id = m[2]::uuid) END) THEN
    RAISE EXCEPTION '対象の人・コース・区分・車両が見つかりません' USING ERRCODE = 'MCP01';
  END IF;

  IF p_rule IS NULL THEN
    -- 応答が届かずに送り直されても、同じルールを増やさない。
    SELECT * INTO r FROM public.org_operating_rules o WHERE o.org_id = p_org AND o.deleted_at IS NULL AND o.body = n.body
      AND (o.valid_until IS NULL OR o.valid_until >= v_today) LIMIT 1;
    IF FOUND AND (r.strength, r.check_kind, r.driver_ids, r.course_ids, r.group_ids, r.vehicle_ids, r.valid_until)
      IS DISTINCT FROM (n.strength, n.check_kind, n.driver_ids, n.course_ids, n.group_ids, n.vehicle_ids, n.valid_until) THEN
      RAISE EXCEPTION '同じ文のルールがあります。ruleId を指定して直してください' USING ERRCODE = 'MCP01';
    END IF;
    IF r.id IS NULL THEN
      IF (SELECT count(*) FROM public.org_operating_rules o WHERE o.org_id = p_org AND o.deleted_at IS NULL AND (o.valid_until IS NULL OR o.valid_until >= v_today)) >= 100 THEN
        RAISE EXCEPTION 'ルールは100件までです。使わないルールを消してください' USING ERRCODE = 'MCP01';
      END IF;
      INSERT INTO public.org_operating_rules(org_id, body, strength, check_kind, driver_ids, course_ids, group_ids, vehicle_ids, valid_until, updated_by)
        VALUES (p_org, n.body, n.strength, n.check_kind, n.driver_ids, n.course_ids, n.group_ids, n.vehicle_ids, n.valid_until, p_actor) RETURNING * INTO r;
      INSERT INTO public.org_operating_rule_logs(org_id, rule_id, actor_driver_id, connection_id, after) VALUES (p_org, r.id, p_actor, p_connection, to_jsonb(r));
    END IF;
  ELSE
    SELECT * INTO r FROM public.org_operating_rules o WHERE o.id = p_rule AND o.org_id = p_org AND o.deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION '対象のルールが見つかりません' USING ERRCODE = 'MCP01'; END IF;
    IF r.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'Rule changed' USING ERRCODE = '40001'; END IF;
    v_before := to_jsonb(r);
    UPDATE public.org_operating_rules o SET body = n.body, strength = n.strength, check_kind = n.check_kind, driver_ids = n.driver_ids,
      course_ids = n.course_ids, group_ids = n.group_ids, vehicle_ids = n.vehicle_ids, valid_until = n.valid_until, version = o.version + 1, updated_by = p_actor, updated_at = now()
      WHERE o.id = r.id AND o.org_id = p_org RETURNING * INTO r;
    INSERT INTO public.org_operating_rule_logs(org_id, rule_id, actor_driver_id, connection_id, before, after) VALUES (p_org, r.id, p_actor, p_connection, v_before, to_jsonb(r));
  END IF;
  INSERT INTO public.mcp_audit_logs(org_id, actor_driver_id, connection_id, request_id, action, result, item_count)
    VALUES (p_org, p_actor, p_connection, p_request, 'tool.save_company_rule', 'ok', 1);
  RETURN jsonb_build_object('id', r.id, 'version', r.version);
END $$;

CREATE OR REPLACE FUNCTION public.mcp_apply_changes_with_rules(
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
      WHEN 'driver_not_on_course' THEN p_action = 'update_shifts' AND (e->'after'->>'driverId')::uuid = ANY (r.driver_ids) AND ((e->>'courseId')::uuid = ANY (r.course_ids)
        OR EXISTS (SELECT 1 FROM public.courses c WHERE c.org_id = p_org AND c.id = (e->>'courseId')::uuid AND c.group_id = ANY (r.group_ids)))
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

COMMIT;
