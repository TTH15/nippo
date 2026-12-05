CREATE OR REPLACE FUNCTION public.guard_finalized_shift() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE item record; v_org uuid; locked boolean;
BEGIN
  IF TG_OP = 'UPDATE' AND (to_jsonb(OLD) - 'updated_at') IS NOT DISTINCT FROM (to_jsonb(NEW) - 'updated_at') THEN RETURN NEW; END IF;
  FOR item IN
    SELECT x.driver_id, x.shift_date, x.course_id FROM (
      SELECT CASE WHEN TG_OP <> 'INSERT' THEN OLD.driver_id END AS driver_id,
             CASE WHEN TG_OP <> 'INSERT' THEN OLD.shift_date END AS shift_date,
             CASE WHEN TG_OP <> 'INSERT' THEN OLD.course_id END AS course_id
      UNION
      SELECT CASE WHEN TG_OP <> 'DELETE' THEN NEW.driver_id END,
             CASE WHEN TG_OP <> 'DELETE' THEN NEW.shift_date END,
             CASE WHEN TG_OP <> 'DELETE' THEN NEW.course_id END
    ) x WHERE x.driver_id IS NOT NULL
  LOOP
    SELECT org_id INTO v_org FROM public.courses WHERE id=item.course_id;
    IF v_org IS NULL THEN RAISE EXCEPTION 'シフトの所属を確認できません' USING ERRCODE='23514'; END IF;
    IF NOT pg_try_advisory_xact_lock(hashtextextended(v_org::text || ':' || item.driver_id::text || ':' || item.shift_date::text || ':correction',0)) THEN
      RAISE EXCEPTION 'シフトを確認し直してください' USING ERRCODE='40001';
    END IF;
    SELECT item.shift_date < (clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date INTO locked;
    IF locked AND (TG_OP='INSERT' OR (TG_OP='UPDATE' AND OLD.driver_id IS NULL)) AND EXISTS(
      SELECT FROM public.report_course_requests q WHERE q.id::text=nullif(current_setting('hakotora.approving_request',true),'')
        AND q.status='pending' AND q.org_id=v_org AND q.driver_id=item.driver_id AND q.report_date=item.shift_date
        AND q.course_id=item.course_id AND q.cycle_no=coalesce(NEW.cycle_no,0)) THEN CONTINUE; END IF;
    -- Only the audited service-role correction may change these fields on a locked row.
    IF TG_OP='UPDATE' AND current_user='service_role'
      AND OLD.id::text=current_setting('hakotora.correct_vehicle_shift',true)
      AND (to_jsonb(OLD)-ARRAY['vehicle_id','uses_external_vehicle','updated_at'])
        = (to_jsonb(NEW)-ARRAY['vehicle_id','uses_external_vehicle','updated_at']) THEN CONTINUE; END IF;
    IF locked AND NOT EXISTS (SELECT 1 FROM public.shift_correction_sessions s WHERE s.org_id=v_org
      AND s.driver_id=item.driver_id AND s.shift_date=item.shift_date AND s.closed_at IS NULL) THEN
      RAISE EXCEPTION '過去のシフトです。管理者が修正を開始してください' USING ERRCODE='23514', CONSTRAINT='finalized_shift';
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.correct_shift_vehicle(p_org uuid,p_actor uuid,p_driver uuid,p_date date,p_shift uuid,
  p_expected uuid,p_expected_external boolean,p_vehicle uuid,p_external boolean)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog
SET lock_timeout='3s' SET statement_timeout='10s' AS $$
DECLARE s public.shifts%ROWTYPE; old_plate text; new_plate text; course_name text;
BEGIN
  IF p_external IS NULL OR p_expected_external IS NULL OR (p_external AND p_vehicle IS NOT NULL)
    OR NOT EXISTS(SELECT FROM public.drivers WHERE id=p_actor AND org_id=p_org AND status='active')
    OR NOT EXISTS(SELECT FROM public.drivers WHERE id=p_driver AND org_id=p_org) THEN
    RAISE EXCEPTION '対象を確認してください' USING ERRCODE='22023';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended(p_org::text||':'||p_driver::text||':'||p_date::text||':correction',0)) THEN
    RAISE EXCEPTION 'シフトを読み直してください' USING ERRCODE='40001';
  END IF;
  SELECT sh.* INTO s FROM public.shifts sh JOIN public.courses c ON c.id=sh.course_id
    WHERE sh.id=p_shift AND sh.driver_id=p_driver AND sh.shift_date=p_date AND c.org_id=p_org FOR UPDATE OF sh;
  IF NOT FOUND OR s.vehicle_id IS DISTINCT FROM p_expected OR coalesce(s.uses_external_vehicle,false)<>p_expected_external THEN
    RAISE EXCEPTION '配車が変わりました。最新の状態を確認してください' USING ERRCODE='40001';
  END IF;
  IF s.vehicle_id IS NOT DISTINCT FROM p_vehicle AND coalesce(s.uses_external_vehicle,false)=p_external THEN RETURN; END IF;
  IF p_vehicle IS NOT NULL THEN
    SELECT concat_ws(' ',number_prefix,number_class,number_hiragana,number_numeric) INTO new_plate
      FROM public.vehicles WHERE id=p_vehicle AND owner_org_id=p_org AND NOT is_disposed AND NOT is_unavailable FOR SHARE;
    IF NOT FOUND OR EXISTS(SELECT FROM public.vehicle_loans WHERE vehicle_id=p_vehicle AND loan_date=p_date) THEN
      RAISE EXCEPTION 'この車両は対象日に割り当てできません' USING ERRCODE='23514';
    END IF;
  END IF;
  SELECT concat_ws(' ',number_prefix,number_class,number_hiragana,number_numeric) INTO old_plate
    FROM public.vehicles WHERE id=s.vehicle_id AND owner_org_id=p_org;
  SELECT name INTO course_name FROM public.courses WHERE id=s.course_id AND org_id=p_org;
  PERFORM set_config('hakotora.correct_vehicle_shift',s.id::text,true);
  UPDATE public.shifts SET vehicle_id=p_vehicle,uses_external_vehicle=p_external,updated_at=clock_timestamp() WHERE id=s.id;
  PERFORM set_config('hakotora.correct_vehicle_shift','',true);
  INSERT INTO public.shift_change_logs(org_id,actor_driver_id,action,shift_date,course_id,slot,cycle_no,before,after)
    VALUES(p_org,p_actor,'correct_vehicle',p_date,s.course_id,s.slot,s.cycle_no,
      jsonb_build_object('vehicleId',s.vehicle_id,'label',CASE WHEN s.uses_external_vehicle THEN '他社車両' WHEN s.vehicle_id IS NULL THEN '車両なし' ELSE coalesce(nullif(old_plate,''),'登録車両') END),
      jsonb_build_object('driverId',p_driver,'shiftId',s.id,'course',course_name,'vehicleId',p_vehicle,
        'label',CASE WHEN p_external THEN '他社車両' WHEN p_vehicle IS NULL THEN '車両なし' ELSE coalesce(nullif(new_plate,''),'登録車両') END));
END $$;
REVOKE ALL ON FUNCTION public.correct_shift_vehicle(uuid,uuid,uuid,date,uuid,uuid,boolean,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.correct_shift_vehicle(uuid,uuid,uuid,date,uuid,uuid,boolean,uuid,boolean) TO service_role;
