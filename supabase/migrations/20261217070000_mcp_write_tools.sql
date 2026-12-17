-- 外部AI連携（MCP）からの書き込み。設計: docs/development/mcp-foundation.md
-- 既存の業務データは変更しない。シフトの割当は画面と同じ assign_shift_driver を通す。
BEGIN;
SET LOCAL lock_timeout = '3s';

-- どの接続からの変更かを残す。画面からの変更では設定が無いので NULL のまま。
ALTER TABLE public.shift_change_logs
  ADD COLUMN mcp_connection_id uuid DEFAULT nullif(current_setting('hakotora.mcp_connection', true), '')::uuid;
COMMENT ON COLUMN public.shift_change_logs.mcp_connection_id IS '外部AI連携からの変更のときだけ、その接続（mcp_connections.id）';
CREATE INDEX idx_shift_change_logs_mcp ON public.shift_change_logs (org_id, created_at DESC) WHERE mcp_connection_id IS NOT NULL;

-- まとめて渡された変更を、全部保存するか1件も保存しないかのどちらかにする。
-- 呼び出し側が見ていた値と違えば 40001。利用者へそのまま見せられる理由は MCP01。失敗した位置は DETAIL に入れる。
CREATE FUNCTION public.mcp_apply_changes(
  p_org uuid, p_actor uuid, p_connection uuid, p_request uuid, p_action text, p_changes jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
SET lock_timeout = '5s' SET statement_timeout = '20s' AS $$
DECLARE
  item record; c jsonb; results jsonb := '[]'; v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date;
  v_date date; v_course uuid; v_cycle integer; v_slot integer; v_next uuid; v_external boolean; v_state text; v_count integer;
  s public.shifts; r public.shift_staffing_requirements; v public.vehicles; v_found boolean; v_before jsonb; v_after jsonb; v_expected jsonb; v_vehicle_lost boolean; v_lost integer;
  v_scope text := CASE p_action WHEN 'update_shifts' THEN 'shifts:write' WHEN 'assign_vehicles' THEN 'dispatch:write' WHEN 'set_staffing_requirements' THEN 'shifts:write' END;
BEGIN
  IF v_scope IS NULL OR p_request IS NULL OR jsonb_typeof(p_changes) IS DISTINCT FROM 'array' OR jsonb_array_length(p_changes) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Invalid input' USING ERRCODE = '22023';
  END IF;
  -- 照合した後に解除・停止された接続では保存しない。
  PERFORM 1 FROM public.mcp_connections k
    JOIN public.mcp_org_settings o ON o.org_id = k.org_id AND o.enabled
    JOIN public.drivers d ON d.id = k.driver_id AND d.org_id = k.org_id AND d.status = 'active' AND d.token_version = k.token_version
    WHERE k.id = p_connection AND k.org_id = p_org AND k.driver_id = p_actor
      AND k.revoked_at IS NULL AND k.expires_at > now() AND v_scope = ANY (k.scopes)
    FOR SHARE OF k;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid connection' USING ERRCODE = 'P0001'; END IF;
  PERFORM set_config('hakotora.mcp_connection', p_connection::text, true);

  -- 行を押さえる順番をそろえ、同時の一括変更どうしが待ち合わないようにする。
  FOR item IN SELECT e.value, e.ordinality - 1 AS pos FROM jsonb_array_elements(p_changes) WITH ORDINALITY e
    ORDER BY (e.value->>'date')::date, (e.value->>'courseId')::uuid, (e.value->>'cycleNo')::integer, (e.value->>'slot')::integer, e.ordinality
  LOOP BEGIN
    c := item.value;
    v_date := (c->>'date')::date; v_course := (c->>'courseId')::uuid; v_cycle := (c->>'cycleNo')::integer; v_slot := (c->>'slot')::integer;
    IF v_date < v_today THEN RAISE EXCEPTION '過去の日付は変更できません' USING ERRCODE = 'MCP01'; END IF;
    IF v_date > v_today + 366 THEN RAISE EXCEPTION '1年より先の日付は変更できません' USING ERRCODE = 'MCP01'; END IF;
    IF v_cycle IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.courses k WHERE k.id = v_course AND k.org_id = p_org AND k.archived_at IS NULL
        AND ((NOT coalesce(k.uses_cycles, false) AND v_cycle = 0) OR (k.uses_cycles AND EXISTS (
          SELECT 1 FROM public.course_cycles y WHERE y.course_id = k.id AND y.cycle_no = v_cycle AND y.active IS DISTINCT FROM false)))
    ) THEN RAISE EXCEPTION '対象のコース・便が見つかりません' USING ERRCODE = 'MCP01'; END IF;

    IF p_action = 'set_staffing_requirements' THEN
      v_state := c->>'state'; v_count := (c->>'requiredCount')::integer;
      SELECT * INTO r FROM public.shift_staffing_requirements q
        WHERE q.org_id = p_org AND q.shift_date = v_date AND q.course_id = v_course AND q.cycle_no = v_cycle FOR UPDATE;
      v_found := FOUND;
      v_before := CASE WHEN v_found THEN jsonb_build_object('state', r.state, 'requiredCount', r.required_count) ELSE jsonb_build_object('state', NULL, 'requiredCount', NULL) END;
      v_after := jsonb_build_object('state', v_state, 'requiredCount', v_count);
      IF v_before <> v_after THEN
        v_expected := jsonb_build_object('state', c->>'expectedState', 'requiredCount', (c->>'expectedRequiredCount')::integer);
        IF v_before <> v_expected THEN RAISE EXCEPTION 'Requirement changed' USING ERRCODE = '40001'; END IF;
        IF v_state IS NULL THEN DELETE FROM public.shift_staffing_requirements q WHERE q.id = r.id AND q.org_id = p_org;
        ELSIF v_found THEN
          UPDATE public.shift_staffing_requirements q SET state = v_state, required_count = v_count, updated_by = p_actor, updated_at = now()
            WHERE q.id = r.id AND q.org_id = p_org;
        ELSE
          INSERT INTO public.shift_staffing_requirements(org_id, shift_date, course_id, cycle_no, state, required_count, updated_by, updated_at)
            VALUES (p_org, v_date, v_course, v_cycle, v_state, v_count, p_actor, now())
            ON CONFLICT (org_id, shift_date, course_id, cycle_no) DO NOTHING;
          -- 読んだ直後に別の人が登録した。
          IF NOT FOUND THEN RAISE EXCEPTION 'Requirement changed' USING ERRCODE = '40001'; END IF;
        END IF;
        INSERT INTO public.shift_change_logs(org_id, actor_driver_id, action, shift_date, course_id, cycle_no, before, after)
          VALUES (p_org, p_actor, 'set_requirement', v_date, v_course, v_cycle, v_before, v_after);
      END IF;
    ELSE
      IF v_slot IS NULL OR v_slot < 1 THEN RAISE EXCEPTION 'Invalid input' USING ERRCODE = '22023'; END IF;
      SELECT * INTO s FROM public.shifts h
        WHERE h.shift_date = v_date AND h.course_id = v_course AND h.cycle_no = v_cycle AND h.slot = v_slot FOR UPDATE;
      v_found := FOUND;
      v_before := jsonb_build_object('driverId', s.driver_id, 'vehicleId',
        (SELECT k.id FROM public.vehicles k WHERE k.id = s.vehicle_id AND k.owner_org_id = p_org), 'usesExternalVehicle', coalesce(s.uses_external_vehicle, false));

      IF p_action = 'update_shifts' THEN
        v_next := (c->>'driverId')::uuid;
        IF NOT v_found AND v_next IS NOT NULL AND v_slot > 1 + greatest(
          (SELECT coalesce(max(h.slot), 0) FROM public.shifts h WHERE h.shift_date = v_date AND h.course_id = v_course AND h.cycle_no = v_cycle),
          (SELECT coalesce(y.max_drivers, k.max_drivers, 1) FROM public.courses k LEFT JOIN public.course_cycles y ON y.course_id = k.id AND y.cycle_no = v_cycle WHERE k.id = v_course LIMIT 1)
        ) THEN RAISE EXCEPTION '枠番号は続きの番号を指定してください' USING ERRCODE = 'MCP01'; END IF;
        -- すでにその状態なら保存し直さない（応答を受け取れずに再送された場合も同じ結果になる）。
        IF s.driver_id IS DISTINCT FROM v_next THEN
          IF v_next IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.drivers d WHERE d.id = v_next AND d.org_id = p_org AND d.status = 'active' AND d.works_as_driver
          ) THEN RAISE EXCEPTION '対象のドライバーが見つかりません' USING ERRCODE = 'MCP01'; END IF;
          PERFORM public.assign_shift_driver(p_org, p_actor, v_date, v_course, v_cycle, v_slot, v_next, (c->>'expectedDriverId')::uuid, true);
          -- 担当者を外すと配車も消える。割当関数の履歴には残らないので、ここで残す。
          IF v_next IS NULL AND (s.vehicle_id IS NOT NULL OR s.uses_external_vehicle) THEN
            INSERT INTO public.shift_change_logs(org_id, actor_driver_id, action, shift_date, course_id, cycle_no, slot, before, after)
              VALUES (p_org, p_actor, 'assign_vehicle', v_date, v_course, v_cycle, v_slot,
                v_before - 'driverId' || jsonb_build_object('externalCompany', s.external_vehicle_company, 'externalNumber', s.external_vehicle_number),
                jsonb_build_object('vehicleId', NULL, 'usesExternalVehicle', false, 'externalCompany', NULL, 'externalNumber', NULL));
          END IF;
        END IF;
      ELSE
        v_next := (c->>'vehicleId')::uuid; v_external := coalesce((c->>'usesExternalVehicle')::boolean, false);
        IF v_external AND v_next IS NOT NULL THEN RAISE EXCEPTION 'Invalid input' USING ERRCODE = '22023'; END IF;
        IF NOT v_found OR s.driver_id IS NULL THEN RAISE EXCEPTION '担当者がいない枠には配車できません' USING ERRCODE = 'MCP01'; END IF;
        -- 担当者が替わっていたら、別の人に車を付けることになるので止める。
        IF s.driver_id IS DISTINCT FROM (c->>'expectedDriverId')::uuid THEN RAISE EXCEPTION 'Shift changed' USING ERRCODE = '40001'; END IF;
        IF s.vehicle_id IS DISTINCT FROM v_next OR coalesce(s.uses_external_vehicle, false) <> v_external THEN
          IF s.vehicle_id IS DISTINCT FROM (c->>'expectedVehicleId')::uuid
            OR coalesce(s.uses_external_vehicle, false) <> coalesce((c->>'expectedUsesExternalVehicle')::boolean, false) THEN
            RAISE EXCEPTION 'Shift changed' USING ERRCODE = '40001';
          END IF;
          IF v_next IS NOT NULL THEN
            SELECT * INTO v FROM public.vehicles k WHERE k.id = v_next AND k.owner_org_id = p_org AND k.is_disposed IS NOT TRUE FOR SHARE;
            IF NOT FOUND THEN RAISE EXCEPTION '対象の車両が見つかりません' USING ERRCODE = 'MCP01'; END IF;
            IF v.is_unavailable THEN RAISE EXCEPTION 'この車両は使用停止中です' USING ERRCODE = 'MCP01'; END IF;
            IF EXISTS (SELECT 1 FROM public.vehicle_loans l WHERE l.vehicle_id = v_next AND l.loan_date = v_date) THEN
              RAISE EXCEPTION 'この車両は貸出中です' USING ERRCODE = 'MCP01';
            END IF;
          END IF;
          UPDATE public.shifts h SET vehicle_id = v_next, uses_external_vehicle = v_external, updated_at = now() WHERE h.id = s.id;
          INSERT INTO public.shift_change_logs(org_id, actor_driver_id, action, shift_date, course_id, cycle_no, slot, before, after)
            VALUES (p_org, p_actor, 'assign_vehicle', v_date, v_course, v_cycle, v_slot,
              v_before - 'driverId' || jsonb_build_object('externalCompany', s.external_vehicle_company, 'externalNumber', s.external_vehicle_number),
              jsonb_build_object('vehicleId', v_next, 'usesExternalVehicle', v_external, 'externalCompany', NULL, 'externalNumber', NULL));
        END IF;
      END IF;
      v_vehicle_lost := p_action = 'update_shifts' AND (s.vehicle_id IS NOT NULL OR coalesce(s.uses_external_vehicle, false));
      SELECT * INTO s FROM public.shifts h
        WHERE h.shift_date = v_date AND h.course_id = v_course AND h.cycle_no = v_cycle AND h.slot = v_slot;
      v_vehicle_lost := v_vehicle_lost AND s.vehicle_id IS NULL AND NOT coalesce(s.uses_external_vehicle, false);
      v_after := jsonb_build_object('driverId', s.driver_id, 'vehicleId',
        (SELECT k.id FROM public.vehicles k WHERE k.id = s.vehicle_id AND k.owner_org_id = p_org), 'usesExternalVehicle', coalesce(s.uses_external_vehicle, false));
    END IF;

    results := results || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('date', v_date, 'courseId', v_course, 'cycleNo', v_cycle, 'slot', v_slot))
      || jsonb_build_object('changed', v_before <> v_after, 'before', v_before, 'after', v_after, 'position', item.pos)
      || CASE WHEN p_action = 'update_shifts' THEN jsonb_build_object('vehicleCleared', v_vehicle_lost) ELSE '{}' END);
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION USING ERRCODE = SQLSTATE, MESSAGE = SQLERRM, DETAIL = 'change:' || item.pos;
  END; END LOOP;

  -- 外れた人の日報は自動で対象外になり、割当を戻しても未承認の日報は戻らない。画面で人が判断する。
  -- 同じ一括変更の中で別の枠へ移しただけなら対象外にならないので、最後の状態で判定する。
  IF p_action = 'update_shifts' THEN
    SELECT (e->>'position')::integer INTO v_lost FROM jsonb_array_elements(results) e
      JOIN public.daily_reports_v2 d ON d.org_id = p_org AND d.driver_id = (e->'before'->>'driverId')::uuid
        AND d.report_date = (e->>'date')::date AND d.course_id = (e->>'courseId')::uuid AND d.rejected_at IS NULL
        AND (coalesce(d.cycle_no, 0) = 0 OR d.cycle_no = (e->>'cycleNo')::integer)
      WHERE e->'before'->>'driverId' IS DISTINCT FROM e->'after'->>'driverId'
        AND NOT EXISTS (SELECT 1 FROM public.shifts h WHERE h.driver_id = d.driver_id AND h.shift_date = d.report_date
          AND h.course_id = d.course_id AND coalesce(h.cycle_no, 0) = (e->>'cycleNo')::integer)
      ORDER BY 1 LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION '日報がある担当者は外せません。ハコ虎の画面で変更してください' USING ERRCODE = 'MCP01', DETAIL = 'change:' || v_lost; END IF;
  END IF;

  -- 記録も同じトランザクション。記録の無い変更は残さない。
  INSERT INTO public.mcp_audit_logs(org_id, actor_driver_id, connection_id, request_id, action, result, item_count)
    VALUES (p_org, p_actor, p_connection, p_request, 'tool.' || p_action, 'ok', jsonb_array_length(p_changes));
  PERFORM set_config('hakotora.mcp_connection', '', true);
  RETURN (SELECT jsonb_agg(e - 'position') FROM jsonb_array_elements(results) e);
END $$;

REVOKE ALL ON FUNCTION public.mcp_apply_changes(uuid, uuid, uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_apply_changes(uuid, uuid, uuid, uuid, text, jsonb) TO service_role;

COMMIT;
