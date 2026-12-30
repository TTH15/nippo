-- 業務の終わり（点検写真 → 駐車の記録）を、途中で切れても食い違わない1回の保存にする。
-- 位置の受け取りも同じ行をロックし、業務が終わったあとの位置を残さない。
-- 追加のみ。表は変えない。Base の migration とは独立しているので先に適用してよい。
-- /api/work/check-out・parking・location がこの関数を呼ぶため、Web の公開より前に適用する。
--   設計: docs/design/mobile-parking-auto-detect.md「2026/12/30 業務の終わりを1回の保存にする」
BEGIN;

-- 点検写真と確認方法を一緒に残す。送り直しは同じ点検を書き換え、2件目を作らない。
-- close は、車を人へ引き渡したときと車両移動だけ。すでに終わった業務は変えずに返す。
CREATE FUNCTION public.record_work_end_inspection(p_org uuid, p_driver uuid, p_session uuid, p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' SET lock_timeout = '5s' SET statement_timeout = '15s' AS $$
DECLARE s public.vehicle_sessions; i record; v_inspection uuid;
BEGIN
  SELECT * INTO i FROM jsonb_to_record(p_input) AS x(method text, fallback_reason text, plate_photo_path text, odometer integer,
    odometer_photo_path text, photos jsonb, close boolean, confirmed_at timestamptz, lat double precision, lng double precision, gps_status text);
  IF i.method IS NULL OR i.close IS NULL OR jsonb_typeof(i.photos) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid inspection' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM public.vehicle_sessions WHERE id = p_session AND org_id = p_org AND recorded_by = p_driver FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'session not found' USING ERRCODE = 'WSE04'; END IF;
  IF s.status <> 'open' THEN RETURN to_jsonb(s); END IF;

  IF jsonb_array_length(i.photos) > 0 OR i.odometer_photo_path IS NOT NULL THEN
    SELECT id INTO v_inspection FROM public.vehicle_inspections
      WHERE session_id = p_session AND org_id = p_org AND recorded_by = p_driver AND phase = 'post' ORDER BY created_at DESC, id LIMIT 1;
    IF FOUND THEN
      UPDATE public.vehicle_inspections SET odometer_reading = coalesce(i.odometer, odometer_reading),
        odometer_photo_path = coalesce(i.odometer_photo_path, odometer_photo_path) WHERE id = v_inspection;
      DELETE FROM public.vehicle_inspection_photos p WHERE p.inspection_id = v_inspection
        AND p.angle IN (SELECT x->>'angle' FROM jsonb_array_elements(i.photos) x);
    ELSE
      INSERT INTO public.vehicle_inspections(session_id, vehicle_id, org_id, recorded_by, phase, odometer_reading, odometer_photo_path)
        VALUES (p_session, s.vehicle_id, p_org, p_driver, 'post', i.odometer, i.odometer_photo_path) RETURNING id INTO v_inspection;
    END IF;
    INSERT INTO public.vehicle_inspection_photos(inspection_id, angle, photo_path)
      SELECT v_inspection, x->>'angle', x->>'path' FROM jsonb_array_elements(i.photos) x;
  END IF;

  UPDATE public.vehicle_sessions SET end_odometer = i.odometer, end_method = i.method,
      fallback_reason = CASE WHEN i.method = 'qr' THEN fallback_reason ELSE i.fallback_reason END,
      plate_photo_path = CASE WHEN i.method = 'plate_ocr' THEN i.plate_photo_path ELSE plate_photo_path END,
      -- QR以外で確認したときは、運営の承認を待つ
      approval_status = CASE WHEN i.method = 'qr' THEN approval_status ELSE 'pending' END,
      status = CASE WHEN i.close THEN 'closed' ELSE status END,
      ended_at = CASE WHEN i.close THEN least(now(), greatest(coalesce(i.confirmed_at, now()), started_at)) END,
      end_lat = CASE WHEN i.close THEN i.lat END, end_lng = CASE WHEN i.close THEN i.lng END,
      end_gps_status = CASE WHEN i.close THEN i.gps_status END
    WHERE id = p_session RETURNING * INTO s;
  RETURN to_jsonb(s);
END $$;

-- 駐車を記録して業務を終える。写真・駐車・終了のどれかを保存できなければ、何も残さない。
-- 送り直しには、最初に保存した駐車を返す（場所も時刻も書き換えない）。
--   WSE04=本人の業務がない WSE09=駐車の記録がないまま終わっている
CREATE FUNCTION public.finish_work_session(p_org uuid, p_driver uuid, p_session uuid, p_inspection uuid, p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' SET lock_timeout = '5s' SET statement_timeout = '15s' AS $$
DECLARE s public.vehicle_sessions; i record; v_place text; v_at timestamptz;
BEGIN
  SELECT * INTO i FROM jsonb_to_record(p_input) AS x(confirmed_at timestamptz, meter_path text, photos jsonb, gps_status text,
    lat double precision, lng double precision, accuracy_m numeric, detected_by text, place_id uuid, slot_id uuid, place_name text,
    end_lat double precision, end_lng double precision);
  IF i.meter_path IS NULL OR jsonb_typeof(i.photos) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid parking' USING ERRCODE = '22023'; END IF;
  SELECT * INTO s FROM public.vehicle_sessions WHERE id = p_session AND org_id = p_org AND recorded_by = p_driver AND purpose = 'work' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'session not found' USING ERRCODE = 'WSE04'; END IF;
  SELECT place_name INTO v_place FROM public.vehicle_positions
    WHERE org_id = p_org AND vehicle_id = s.vehicle_id AND client_key = p_session || ':parking' AND kind = 'parked';
  IF FOUND AND s.status <> 'open' THEN RETURN jsonb_build_object('place_name', v_place); END IF;
  -- 点検写真だけで業務が終わる旧いアプリ・サーバーで終えた直後は、残っている駐車だけを受ける
  IF s.status <> 'open' AND coalesce(s.ended_at < now() - interval '24 hours', true) THEN
    RAISE EXCEPTION 'session closed' USING ERRCODE = 'WSE09';
  END IF;
  v_at := CASE WHEN s.status = 'open' THEN least(now(), greatest(coalesce(i.confirmed_at, now()), s.started_at)) ELSE now() END;

  UPDATE public.vehicle_inspections SET odometer_photo_path = i.meter_path
    WHERE id = p_inspection AND session_id = p_session AND org_id = p_org AND recorded_by = p_driver AND phase = 'post';
  IF NOT FOUND THEN RAISE EXCEPTION 'inspection not found' USING ERRCODE = '22023'; END IF;
  DELETE FROM public.vehicle_inspection_photos p WHERE p.inspection_id = p_inspection
    AND p.angle IN (SELECT x->>'angle' FROM jsonb_array_elements(i.photos) x);
  INSERT INTO public.vehicle_inspection_photos(inspection_id, angle, photo_path)
    SELECT p_inspection, x->>'angle', x->>'path' FROM jsonb_array_elements(i.photos) x;

  INSERT INTO public.vehicle_positions(org_id, vehicle_id, at, lat, lng, accuracy_m, detected_by, source, kind, recorded_by, driver_id,
      report_date, place_id, slot_id, place_name, client_key)
    VALUES (p_org, s.vehicle_id, v_at, i.lat, i.lng, i.accuracy_m, i.detected_by, 'report', 'parked', p_driver, p_driver,
      (v_at AT TIME ZONE 'Asia/Tokyo')::date, i.place_id, i.slot_id, i.place_name, p_session || ':parking')
    ON CONFLICT (org_id, vehicle_id, client_key) DO NOTHING;
  IF s.status = 'open' THEN
    UPDATE public.vehicle_sessions SET status = 'closed', ended_at = v_at, end_lat = i.end_lat, end_lng = i.end_lng, end_gps_status = i.gps_status
      WHERE id = p_session;
  END IF;
  RETURN jsonb_build_object('place_name', (SELECT place_name FROM public.vehicle_positions
    WHERE org_id = p_org AND vehicle_id = s.vehicle_id AND client_key = p_session || ':parking'));
END $$;

-- 業務中の位置を受ける。業務を終える処理と同じ行をロックするので、終わったあとの位置は混ざらない。
-- 戻り値は、まだ業務中か。本人の業務がなければ NULL。圏外でたまった業務中の分は、終わったあとでも受ける。
CREATE FUNCTION public.record_work_locations(p_org uuid, p_driver uuid, p_session uuid, p_points jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' SET lock_timeout = '5s' SET statement_timeout = '15s' AS $$
DECLARE s public.vehicle_sessions;
BEGIN
  SELECT * INTO s FROM public.vehicle_sessions WHERE id = p_session AND org_id = p_org AND recorded_by = p_driver AND purpose = 'work' FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.vehicle_positions(org_id, vehicle_id, at, lat, lng, accuracy_m, source, kind, recorded_by, client_key)
    SELECT p_org, s.vehicle_id, x.at, x.lat, x.lng, x."accuracyM", 'gps', 'observation', p_driver,
      p_session || ':gps:' || (extract(epoch FROM x.at) * 1000)::bigint
    FROM jsonb_to_recordset(p_points) AS x(at timestamptz, lat double precision, lng double precision, "accuracyM" numeric)
    WHERE x.at >= s.started_at AND (s.status = 'open' OR x.at <= s.ended_at)
    ON CONFLICT (org_id, vehicle_id, client_key) DO NOTHING;
  RETURN s.status = 'open';
END $$;

REVOKE ALL ON FUNCTION public.record_work_end_inspection(uuid, uuid, uuid, jsonb), public.finish_work_session(uuid, uuid, uuid, uuid, jsonb),
  public.record_work_locations(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_work_end_inspection(uuid, uuid, uuid, jsonb), public.finish_work_session(uuid, uuid, uuid, uuid, jsonb),
  public.record_work_locations(uuid, uuid, uuid, jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
