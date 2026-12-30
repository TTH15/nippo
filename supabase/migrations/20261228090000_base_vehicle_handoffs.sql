-- ハコ虎 Base の鍵と車両の受渡し記録。20261226150000_base_operator_sessions.sql の後に適用する。
-- 起きた事実を追記し、行の更新・削除はしない。現在の持ち主は、訂正・取り消しで無効になった行を除いた最新の行から求める。
--   設計: docs/design/hakotora-base-design-2026-12.md §7
BEGIN;
SET LOCAL lock_timeout = '3s';

-- 車体写真を必須にするか。返却場所の登録と同じ、ドライバーごとの設定に並べる。
ALTER TABLE public.driver_report_requirements ADD COLUMN handoff_photo_required boolean NOT NULL DEFAULT true;

CREATE TABLE public.vehicle_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id),
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (label = btrim(label) AND length(label) BETWEEN 1 AND 20),
  created_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz
);
CREATE UNIQUE INDEX vehicle_keys_label ON public.vehicle_keys(org_id, vehicle_id, label) WHERE retired_at IS NULL;

CREATE TABLE public.vehicle_handoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 記録の順番。端末の時計がずれていても、持ち主はこの順で決まる。
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  org_id uuid NOT NULL REFERENCES public.organizations(id),
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id),
  -- 名前が空なら会社。メンバーを削除しても「会社が持っている」に変わらないよう、名前を写しておく。
  from_driver_id uuid REFERENCES public.drivers(id) ON DELETE SET NULL,
  from_name text,
  to_driver_id uuid REFERENCES public.drivers(id) ON DELETE SET NULL,
  to_name text,
  vehicle_moved boolean NOT NULL,
  handed_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  -- 車庫や区画を消しても履歴で読めるよう、名前を写しておく。
  place_id uuid REFERENCES public.map_places(id) ON DELETE SET NULL,
  slot_id uuid REFERENCES public.parking_slots(id) ON DELETE SET NULL,
  place_name text,
  due_back_on date,
  acknowledged boolean NOT NULL DEFAULT false,
  condition_note text CHECK (length(condition_note) BETWEEN 1 AND 200),
  operator_id uuid REFERENCES public.drivers(id) ON DELETE SET NULL,
  operator_name text NOT NULL,
  base_session_id uuid NOT NULL REFERENCES public.base_sessions(id),
  client_request_id uuid NOT NULL,
  corrects_id uuid UNIQUE REFERENCES public.vehicle_handoffs(id),
  correction_reason text CHECK (length(correction_reason) BETWEEN 1 AND 200),
  cancelled boolean NOT NULL DEFAULT false,
  UNIQUE (org_id, client_request_id),
  CHECK (from_name IS NOT NULL OR to_name IS NOT NULL),
  CHECK (from_driver_id IS NULL OR from_name IS NOT NULL),
  CHECK (to_driver_id IS NULL OR to_name IS NOT NULL),
  CHECK ((corrects_id IS NULL) = (correction_reason IS NULL)),
  CHECK (NOT cancelled OR (corrects_id IS NOT NULL AND NOT vehicle_moved)),
  -- 駐車場所のない返却は残せない。
  CHECK ((place_name IS NOT NULL) = (vehicle_moved AND to_name IS NULL)),
  CHECK (due_back_on IS NULL OR (vehicle_moved AND to_name IS NOT NULL))
);
CREATE INDEX vehicle_handoffs_vehicle ON public.vehicle_handoffs(org_id, vehicle_id, seq DESC);

CREATE TABLE public.vehicle_handoff_keys (
  org_id uuid NOT NULL REFERENCES public.organizations(id),
  handoff_id uuid NOT NULL REFERENCES public.vehicle_handoffs(id),
  key_id uuid NOT NULL REFERENCES public.vehicle_keys(id),
  PRIMARY KEY (handoff_id, key_id)
);
CREATE INDEX vehicle_handoff_keys_key ON public.vehicle_handoff_keys(key_id);

-- 車体写真は既存の点検写真に載せる。稼働の点検とは、この列とファイル名の handoff- で区別する。
ALTER TABLE public.vehicle_inspections ADD COLUMN handoff_id uuid UNIQUE REFERENCES public.vehicle_handoffs(id);
CREATE INDEX vehicle_inspection_photos_path ON public.vehicle_inspection_photos(photo_path);

-- 車体の傷の台帳。受渡しで見つけた傷を、車体写真の上の位置と接写で残す。つけた人は決めず、見つかった期間だけを示す。
CREATE TABLE public.vehicle_damages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id),
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id),
  handoff_id uuid NOT NULL REFERENCES public.vehicle_handoffs(id),
  angle text NOT NULL CHECK (angle IN ('front', 'right', 'rear', 'left')),
  -- 車体写真の左上を 0,0、右下を 1,1 とした位置。
  x real NOT NULL CHECK (x BETWEEN 0 AND 1),
  y real NOT NULL CHECK (y BETWEEN 0 AND 1),
  view_path text NOT NULL,
  photo_path text NOT NULL UNIQUE,
  -- 前回の写真にはなかった傷。false は、台帳になかっただけで前からあった傷。
  is_new boolean NOT NULL,
  note text CHECK (length(note) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  closed_as text CHECK (closed_as IN ('repaired', 'mistake')),
  closed_by uuid REFERENCES public.drivers(id) ON DELETE SET NULL,
  closed_by_name text,
  CHECK ((closed_at IS NULL) = (closed_as IS NULL) AND (closed_at IS NULL) = (closed_by_name IS NULL))
);
CREATE INDEX vehicle_damages_open ON public.vehicle_damages(org_id, vehicle_id) WHERE closed_at IS NULL;
CREATE INDEX vehicle_damages_handoff ON public.vehicle_damages(handoff_id);

CREATE VIEW public.vehicle_handoffs_effective WITH (security_invoker = true) AS
  SELECT h.* FROM public.vehicle_handoffs h
  WHERE NOT h.cancelled AND NOT EXISTS (SELECT 1 FROM public.vehicle_handoffs c WHERE c.corrects_id = h.id);

ALTER TABLE public.vehicle_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_handoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_handoff_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_damages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehicle_keys, public.vehicle_handoffs, public.vehicle_handoff_keys, public.vehicle_damages, public.vehicle_handoffs_effective
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.vehicle_keys, public.vehicle_handoffs, public.vehicle_handoff_keys, public.vehicle_damages TO service_role;
GRANT UPDATE (retired_at) ON public.vehicle_keys TO service_role;
GRANT UPDATE (closed_at, closed_as, closed_by, closed_by_name) ON public.vehicle_damages TO service_role;
GRANT SELECT ON public.vehicle_handoffs_effective TO service_role;

-- 画面とのやり取りで使う持ち主の表し方。会社は NULL、削除済みの人は「removed:名前」。
CREATE FUNCTION public.handoff_party(p_driver uuid, p_name text) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT CASE WHEN p_name IS NULL THEN NULL ELSE coalesce(p_driver::text, 'removed:' || p_name) END;
$$;

-- 車両（p_key が空のとき）または鍵の、いまの持ち主。記録がなければ unknown、会社は company。
CREATE FUNCTION public.vehicle_holder(p_org uuid, p_vehicle uuid, p_key uuid DEFAULT NULL, p_except uuid DEFAULT NULL) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT coalesce((
    SELECT coalesce(public.handoff_party(h.to_driver_id, h.to_name), 'company')
    FROM public.vehicle_handoffs_effective h
    WHERE h.org_id = p_org AND h.vehicle_id = p_vehicle AND h.id IS DISTINCT FROM p_except
      AND CASE WHEN p_key IS NULL THEN h.vehicle_moved
        ELSE EXISTS (SELECT 1 FROM public.vehicle_handoff_keys k WHERE k.handoff_id = h.id AND k.key_id = p_key) END
    ORDER BY h.seq DESC LIMIT 1), 'unknown');
$$;

-- 扱える車両か。owner=自社、borrower=その日借りている、returning=借りる期間は過ぎたが、まだ人が持っている。
CREATE FUNCTION public.base_vehicle_access(p_org uuid, p_vehicle uuid, p_on date) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT CASE
    WHEN v.is_disposed THEN NULL
    WHEN v.owner_org_id = p_org THEN 'owner'
    WHEN EXISTS (SELECT 1 FROM public.vehicle_loans l WHERE l.vehicle_id = v.id AND l.loan_date = p_on AND l.borrower_org_id = p_org) THEN 'borrower'
    WHEN public.vehicle_holder(p_org, v.id) NOT IN ('unknown', 'company') THEN 'returning'
  END FROM public.vehicles v WHERE v.id = p_vehicle;
$$;

-- 故障・整備などで止めている理由。使える日は NULL。貸出（理由なしを含む）は止めている扱いにしない。
CREATE FUNCTION public.vehicle_stop_reason(p_vehicle uuid, p_on date) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT CASE WHEN v.is_unavailable THEN coalesce(nullif(btrim(v.unavailable_reason), ''), '使用不可')
    ELSE (SELECT btrim(l.note) FROM public.vehicle_loans l WHERE l.vehicle_id = v.id AND l.loan_date = p_on
      AND coalesce(nullif(btrim(l.note), ''), '貸出') <> '貸出') END
  FROM public.vehicles v WHERE v.id = p_vehicle;
$$;

-- 受渡し1回の保存。物・写真・位置まで同時に書き、途中で失敗したら何も残さない。
--   BHO01=ほかの端末が先に記録した BHO02=故障・整備中 BHO03=車体写真が足りない BHO04=対象が見つからない
CREATE FUNCTION public.record_vehicle_handoff(p_org uuid, p_operator uuid, p_session uuid, p_input jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' SET lock_timeout = '5s' SET statement_timeout = '15s' AS $$
DECLARE
  i record; old public.vehicle_handoffs; v_id uuid; v_existing public.vehicle_handoffs; v_latest uuid; v_operator text;
  v_handed timestamptz; v_day date; v_keys uuid[]; v_old_keys uuid[] := '{}'; v_key uuid; v_holder text; v_from_party text;
  v_from uuid; v_from_name text; v_to uuid; v_to_name text; v_place text; v_lat double precision; v_lng double precision;
  v_photos jsonb; v_old_paths text[] := '{}'; v_inspection uuid; v_access text;
BEGIN
  IF p_org IS NULL OR p_operator IS NULL OR p_session IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid handoff' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO i FROM jsonb_to_record(p_input) AS x(request_id uuid, vehicle_id uuid, from_party text, to_driver_id uuid,
    vehicle_moved boolean, key_ids jsonb, handed_at timestamptz, place_id uuid, slot_id uuid, due_back_on date, acknowledged boolean,
    note text, photos jsonb, expected_latest_id uuid, corrects_id uuid, correction_reason text, cancelled boolean);
  IF i.request_id IS NULL OR i.vehicle_id IS NULL THEN RAISE EXCEPTION 'invalid handoff' USING ERRCODE = '22023'; END IF;

  -- 同じ車の記録を1件ずつにする。ここから先は、ほかの端末の記録と混ざらない。
  PERFORM 1 FROM public.vehicles WHERE id = i.vehicle_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'vehicle not found' USING ERRCODE = 'BHO04'; END IF;

  -- 応答だけが届かなかった再送。同じ人の同じ車なら、保存済みの記録を返す。
  SELECT * INTO v_existing FROM public.vehicle_handoffs WHERE org_id = p_org AND client_request_id = i.request_id;
  IF FOUND THEN
    IF v_existing.vehicle_id <> i.vehicle_id OR v_existing.operator_id IS DISTINCT FROM p_operator THEN
      RAISE EXCEPTION 'request id reused' USING ERRCODE = '22023';
    END IF;
    RETURN v_existing.id;
  END IF;

  SELECT d.name INTO v_operator FROM public.drivers d JOIN public.base_sessions s ON s.driver_id = d.id AND s.org_id = d.org_id
    WHERE d.id = p_operator AND d.org_id = p_org AND d.status = 'active' AND s.id = p_session AND s.ended_at IS NULL FOR SHARE OF d, s;
  IF NOT FOUND THEN RAISE EXCEPTION 'operator mismatch' USING ERRCODE = '42501'; END IF;

  SELECT id INTO v_latest FROM public.vehicle_handoffs WHERE org_id = p_org AND vehicle_id = i.vehicle_id ORDER BY seq DESC LIMIT 1;
  IF v_latest IS DISTINCT FROM i.expected_latest_id THEN RAISE EXCEPTION 'handoff changed' USING ERRCODE = 'BHO01'; END IF;

  IF i.corrects_id IS NOT NULL THEN
    -- 直せるのは、いま有効な最新の記録だけ。
    SELECT * INTO old FROM public.vehicle_handoffs_effective WHERE org_id = p_org AND vehicle_id = i.vehicle_id ORDER BY seq DESC LIMIT 1;
    IF old.id IS DISTINCT FROM i.corrects_id THEN RAISE EXCEPTION 'handoff changed' USING ERRCODE = 'BHO01'; END IF;
    IF nullif(btrim(i.correction_reason), '') IS NULL THEN RAISE EXCEPTION 'reason required' USING ERRCODE = '22023'; END IF;
    v_old_keys := ARRAY(SELECT key_id FROM public.vehicle_handoff_keys WHERE handoff_id = old.id);
    v_old_paths := ARRAY(SELECT p.photo_path FROM public.vehicle_inspection_photos p
      JOIN public.vehicle_inspections n ON n.id = p.inspection_id WHERE n.handoff_id = old.id);
  ELSIF coalesce(i.cancelled, false) THEN
    RAISE EXCEPTION 'nothing to cancel' USING ERRCODE = '22023';
  END IF;

  IF coalesce(i.cancelled, false) THEN
    INSERT INTO public.vehicle_handoffs(org_id, vehicle_id, from_driver_id, from_name, to_driver_id, to_name, vehicle_moved, handed_at,
      operator_id, operator_name, base_session_id, client_request_id, corrects_id, correction_reason, cancelled)
    VALUES (p_org, i.vehicle_id, old.from_driver_id, old.from_name, old.to_driver_id, old.to_name, false, old.handed_at,
      p_operator, v_operator, p_session, i.request_id, old.id, btrim(i.correction_reason), true) RETURNING id INTO v_id;
    DELETE FROM public.vehicle_positions WHERE org_id = p_org AND vehicle_id = i.vehicle_id AND client_key = 'handoff:' || old.id;
    -- 記録ごと取り消したら、そこで見つけた傷も台帳から外す（車両を間違えた記録の傷を、別の車に残さない）。
    WITH RECURSIVE chain AS (SELECT old.id AS id, old.corrects_id AS previous
      UNION ALL SELECT h.id, h.corrects_id FROM public.vehicle_handoffs h JOIN chain c ON h.id = c.previous)
    UPDATE public.vehicle_damages d SET closed_at = now(), closed_as = 'mistake', closed_by = p_operator, closed_by_name = v_operator
      FROM chain WHERE d.handoff_id = chain.id AND d.closed_at IS NULL;
    RETURN v_id;
  END IF;

  IF i.vehicle_moved IS NULL OR i.handed_at IS NULL OR jsonb_typeof(coalesce(i.key_ids, '[]')) <> 'array'
    OR jsonb_typeof(coalesce(i.photos, '[]')) <> 'array' OR (i.from_party IS NULL AND i.to_driver_id IS NULL)
    OR i.from_party = i.to_driver_id::text OR length(i.note) > 200 THEN
    RAISE EXCEPTION 'invalid handoff' USING ERRCODE = '22023';
  END IF;
  -- 訂正では、受渡しの向きと起きた時刻は変えない。
  IF old.id IS NOT NULL AND (old.vehicle_moved <> i.vehicle_moved OR (old.from_name IS NULL) <> (i.from_party IS NULL)
    OR (old.to_name IS NULL) <> (i.to_driver_id IS NULL)) THEN
    RAISE EXCEPTION 'direction changed' USING ERRCODE = '22023';
  END IF;
  -- 端末の時計が進んでいても、未来の受渡しは残さない。
  v_handed := coalesce(old.handed_at, least(i.handed_at, now()));
  v_day := (v_handed AT TIME ZONE 'Asia/Tokyo')::date;

  v_access := public.base_vehicle_access(p_org, i.vehicle_id, v_day);
  IF v_access IS NULL OR (v_access = 'returning' AND i.to_driver_id IS NOT NULL AND old.id IS NULL) THEN
    RAISE EXCEPTION 'vehicle not found' USING ERRCODE = 'BHO04';
  END IF;
  IF old.id IS NULL AND i.vehicle_moved AND i.to_driver_id IS NOT NULL AND public.vehicle_stop_reason(i.vehicle_id, v_day) IS NOT NULL THEN
    RAISE EXCEPTION 'vehicle stopped' USING ERRCODE = 'BHO02';
  END IF;

  -- 渡す側。退職した人や削除済みの人からも返してもらえる。
  v_from_party := i.from_party;
  IF v_from_party LIKE 'removed:%' THEN
    v_from_name := substr(v_from_party, 9);
  ELSIF v_from_party IS NOT NULL THEN
    SELECT d.id, d.name INTO v_from, v_from_name FROM public.drivers d WHERE d.id::text = v_from_party AND d.org_id = p_org FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'person not found' USING ERRCODE = 'BHO04'; END IF;
  END IF;
  IF i.to_driver_id IS NOT NULL THEN
    SELECT d.id, d.name INTO v_to, v_to_name FROM public.drivers d WHERE d.id = i.to_driver_id AND d.org_id = p_org
      AND ((d.status = 'active' AND d.works_as_driver) OR d.id = old.to_driver_id) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'person not found' USING ERRCODE = 'BHO04'; END IF;
  END IF;

  -- 持っていない人からは渡せない。人が持っている車を渡すときは、先に受け取る。
  IF i.vehicle_moved AND old.id IS NULL THEN
    v_holder := public.vehicle_holder(p_org, i.vehicle_id);
    IF v_holder <> 'unknown' AND v_holder <> coalesce(v_from_party, 'company') THEN RAISE EXCEPTION 'holder mismatch' USING ERRCODE = '22023'; END IF;
  END IF;
  v_keys := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(i.key_ids, '[]')) x);
  IF NOT i.vehicle_moved AND cardinality(v_keys) = 0 THEN RAISE EXCEPTION 'key required' USING ERRCODE = '22023'; END IF;
  FOREACH v_key IN ARRAY v_keys LOOP
    CONTINUE WHEN v_key = ANY (v_old_keys);
    PERFORM 1 FROM public.vehicle_keys WHERE id = v_key AND org_id = p_org AND vehicle_id = i.vehicle_id AND retired_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'key not found' USING ERRCODE = 'BHO04'; END IF;
    v_holder := public.vehicle_holder(p_org, i.vehicle_id, v_key, old.id);
    IF v_holder <> 'unknown' AND v_holder <> coalesce(v_from_party, 'company') THEN RAISE EXCEPTION 'key holder mismatch' USING ERRCODE = '22023'; END IF;
  END LOOP;
  IF v_from IS NULL AND v_from_name IS NOT NULL AND v_from_party IS DISTINCT FROM public.handoff_party(old.from_driver_id, old.from_name)
    AND v_from_party <> public.vehicle_holder(p_org, i.vehicle_id)
    AND NOT EXISTS (SELECT 1 FROM unnest(v_keys) k WHERE public.vehicle_holder(p_org, i.vehicle_id, k) = v_from_party) THEN
    RAISE EXCEPTION 'person not found' USING ERRCODE = 'BHO04';
  END IF;

  -- 返却には駐車場所が要る。
  IF i.vehicle_moved AND v_to_name IS NULL THEN
    SELECT p.name, p.lat, p.lng INTO v_place, v_lat, v_lng FROM public.map_places p
      WHERE p.id = i.place_id AND p.org_id = p_org AND (p.allow_parking OR p.id = old.place_id) FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'place not found' USING ERRCODE = CASE WHEN i.place_id IS NULL THEN '22023' ELSE 'BHO04' END; END IF;
    IF i.slot_id IS NOT NULL THEN
      SELECT v_place || ' ' || s.label, s.lat, s.lng INTO v_place, v_lat, v_lng FROM public.parking_slots s
        WHERE s.id = i.slot_id AND s.place_id = i.place_id AND s.org_id = p_org FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'slot not found' USING ERRCODE = 'BHO04'; END IF;
    END IF;
    IF i.due_back_on IS NOT NULL THEN RAISE EXCEPTION 'invalid due date' USING ERRCODE = '22023'; END IF;
  ELSIF i.place_id IS NOT NULL OR i.slot_id IS NOT NULL OR (i.due_back_on IS NOT NULL AND (NOT i.vehicle_moved OR i.due_back_on < v_day)) THEN
    RAISE EXCEPTION 'invalid handoff' USING ERRCODE = '22023';
  END IF;

  -- 写真は、この担当者が受渡し用に保存した未使用のものか、訂正元の写真だけを使える。
  v_photos := coalesce(i.photos, '[]');
  IF jsonb_array_length(v_photos) > 10 OR (NOT i.vehicle_moved AND jsonb_array_length(v_photos) > 0)
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_photos) p WHERE coalesce(p->>'angle', '') !~ '^(front|right|rear|left|extra:[0-9]{1,2})$' OR p->>'path' IS NULL)
    OR (SELECT count(DISTINCT p->>'angle') <> count(*) OR count(DISTINCT p->>'path') <> count(*) FROM jsonb_array_elements(v_photos) p) THEN
    RAISE EXCEPTION 'invalid photos' USING ERRCODE = '22023';
  END IF;
  -- 傷の印は接写に付ける。位置を示す向きの車体写真も、同じ受渡しに要る。訂正では増やさない。
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_photos) p WHERE jsonb_typeof(p->'mark') = 'object' AND (
      old.id IS NOT NULL OR p->>'angle' NOT LIKE 'extra:%'
      OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_photos) f WHERE f->>'angle' = p->'mark'->>'angle' AND f->>'angle' NOT LIKE 'extra:%'))) THEN
    RAISE EXCEPTION 'invalid marks' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_photos) p WHERE NOT (p->>'path' = ANY (v_old_paths)) AND (
      NOT starts_with(p->>'path', p_org || '/' || p_operator || '/handoff-')
      OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'vehicle-inspection-photos' AND o.name = p->>'path'
        AND o.created_at > now() - interval '6 days')
      OR EXISTS (SELECT 1 FROM public.vehicle_inspection_photos u WHERE u.photo_path = p->>'path')))
    OR (old.id IS NULL AND i.vehicle_moved
      AND (SELECT count(*) FROM jsonb_array_elements(v_photos) p WHERE p->>'angle' IN ('front', 'right', 'rear', 'left')) < 4
      AND EXISTS (SELECT 1 FROM unnest(ARRAY[v_from, v_to]) d LEFT JOIN public.driver_report_requirements r ON r.driver_id = d
        WHERE d IS NOT NULL AND coalesce(r.handoff_photo_required, true))) THEN
    RAISE EXCEPTION 'photos missing' USING ERRCODE = 'BHO03';
  END IF;

  INSERT INTO public.vehicle_handoffs(org_id, vehicle_id, from_driver_id, from_name, to_driver_id, to_name, vehicle_moved, handed_at,
    place_id, slot_id, place_name, due_back_on, acknowledged, condition_note, operator_id, operator_name, base_session_id,
    client_request_id, corrects_id, correction_reason)
  VALUES (p_org, i.vehicle_id, v_from, v_from_name, v_to, v_to_name, i.vehicle_moved, v_handed,
    i.place_id, i.slot_id, v_place, i.due_back_on, v_to_name IS NOT NULL AND coalesce(i.acknowledged, false), nullif(btrim(i.note), ''),
    p_operator, v_operator, p_session, i.request_id, old.id, CASE WHEN old.id IS NOT NULL THEN btrim(i.correction_reason) END)
  RETURNING id INTO v_id;
  INSERT INTO public.vehicle_handoff_keys(org_id, handoff_id, key_id) SELECT p_org, v_id, k FROM unnest(v_keys) k;
  IF jsonb_array_length(v_photos) > 0 THEN
    INSERT INTO public.vehicle_inspections(vehicle_id, org_id, recorded_by, phase, handoff_id)
      VALUES (i.vehicle_id, p_org, p_operator, CASE WHEN v_to_name IS NULL THEN 'post' ELSE 'pre' END, v_id) RETURNING id INTO v_inspection;
    INSERT INTO public.vehicle_inspection_photos(inspection_id, angle, photo_path)
      SELECT v_inspection, p->>'angle', p->>'path' FROM jsonb_array_elements(v_photos) p;
    INSERT INTO public.vehicle_damages(org_id, vehicle_id, handoff_id, angle, x, y, view_path, photo_path, is_new, note)
      SELECT p_org, i.vehicle_id, v_id, m->>'angle', (m->>'x')::real, (m->>'y')::real, f->>'path', p->>'path', (m->>'is_new')::boolean, nullif(btrim(m->>'note'), '')
      FROM jsonb_array_elements(v_photos) p CROSS JOIN LATERAL (SELECT p->'mark' AS m) k JOIN jsonb_array_elements(v_photos) f ON f->>'angle' = m->>'angle'
      WHERE jsonb_typeof(m) = 'object';
  END IF;
  -- 地図の位置は受渡しからの写し。訂正したら古い写しは残さない（元の場所は受渡しの行に残る）。
  IF old.id IS NOT NULL THEN
    DELETE FROM public.vehicle_positions WHERE org_id = p_org AND vehicle_id = i.vehicle_id AND client_key = 'handoff:' || old.id;
  END IF;
  IF v_place IS NOT NULL THEN
    INSERT INTO public.vehicle_positions(org_id, vehicle_id, at, lat, lng, source, kind, recorded_by, place_id, slot_id, place_name, client_key)
      VALUES (p_org, i.vehicle_id, v_handed, v_lat, v_lng, 'manual', 'parked', p_operator, i.place_id, i.slot_id, left(v_place, 80), 'handoff:' || v_id);
  END IF;
  RETURN v_id;
END $$;

CREATE FUNCTION public.vehicle_handoff_json(h public.vehicle_handoffs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object('id', h.id, 'vehicleId', h.vehicle_id,
    'from', public.handoff_party(h.from_driver_id, h.from_name), 'to', public.handoff_party(h.to_driver_id, h.to_name),
    'vehicleMoved', h.vehicle_moved, 'handedAt', h.handed_at, 'receivedAt', h.received_at,
    'placeId', h.place_id, 'slotId', h.slot_id, 'placeName', h.place_name, 'dueBackOn', h.due_back_on, 'acknowledged', h.acknowledged,
    'note', coalesce(h.condition_note, ''), 'operatorName', h.operator_name,
    'correctsId', h.corrects_id, 'correctionReason', coalesce(h.correction_reason, ''), 'cancelled', h.cancelled,
    'keyIds', coalesce((SELECT jsonb_agg(k.key_id ORDER BY k.key_id) FROM public.vehicle_handoff_keys k WHERE k.handoff_id = h.id), '[]'),
    'photos', coalesce((SELECT jsonb_agg(jsonb_build_object('angle', p.angle, 'path', p.photo_path)
        ORDER BY array_position(ARRAY['front', 'right', 'rear', 'left'], p.angle) NULLS LAST, p.angle)
      FROM public.vehicle_inspections n JOIN public.vehicle_inspection_photos p ON p.inspection_id = n.id WHERE n.handoff_id = h.id), '[]'));
$$;

-- 一覧の画面に必要なものを、同じ時点の内容でまとめて返す。金額・回収・契約の項目は含めない。
CREATE FUNCTION public.base_snapshot(p_org uuid, p_today date) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' SET statement_timeout = '15s' AS $$
DECLARE v_ids uuid[]; v_vehicles jsonb; v_handoffs jsonb; v_parties uuid[]; v_removed text[]; v_assignments jsonb;
BEGIN
  v_ids := ARRAY(
    SELECT id FROM public.vehicles WHERE owner_org_id = p_org AND NOT is_disposed
    UNION SELECT l.vehicle_id FROM public.vehicle_loans l WHERE l.borrower_org_id = p_org AND l.loan_date = p_today
      AND public.base_vehicle_access(p_org, l.vehicle_id, p_today) IS NOT NULL
    UNION SELECT h.vehicle_id FROM (SELECT DISTINCT vehicle_id FROM public.vehicle_handoffs WHERE org_id = p_org) h
      WHERE public.base_vehicle_access(p_org, h.vehicle_id, p_today) IS NOT NULL);
  -- 鍵の登録が一度もない車は、本鍵とスペアの2本から始める。
  INSERT INTO public.vehicle_keys(org_id, vehicle_id, label)
    SELECT p_org, v, l FROM unnest(v_ids) v CROSS JOIN unnest(ARRAY['本鍵', 'スペア']) l
    WHERE NOT EXISTS (SELECT 1 FROM public.vehicle_keys k WHERE k.org_id = p_org AND k.vehicle_id = v)
    ON CONFLICT DO NOTHING;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', v.id, 'model', concat_ws(' ', nullif(btrim(v.manufacturer), ''), nullif(btrim(v.brand), '')),
      'plate', jsonb_build_object('id', v.id, 'number_prefix', v.number_prefix, 'number_class', v.number_class,
        'number_hiragana', v.number_hiragana, 'number_numeric', v.number_numeric, 'plate_color', v.plate_color),
      'condition', CASE WHEN s.reason IS NULL THEN 'ok' WHEN s.reason ~ '整備|点検|車検' THEN 'maintenance' ELSE 'broken' END,
      'conditionReason', s.reason,
      'borrowed', CASE WHEN v.owner_org_id <> p_org THEN jsonb_build_object(
        'company', (SELECT o.name FROM public.organizations o WHERE o.id = v.owner_org_id),
        'until', coalesce((SELECT max(x.loan_date) FROM (SELECT l.loan_date, row_number() OVER (ORDER BY l.loan_date) AS n FROM public.vehicle_loans l
            WHERE l.vehicle_id = v.id AND l.borrower_org_id = p_org AND l.loan_date >= p_today) x WHERE x.loan_date = p_today + x.n::integer - 1),
          (SELECT max(l.loan_date) FROM public.vehicle_loans l WHERE l.vehicle_id = v.id AND l.borrower_org_id = p_org AND l.loan_date < p_today), p_today)) END,
      -- 紐付いている人が全員、月額のリースなら月額の車。
      'monthly', v.owner_org_id = p_org AND coalesce((SELECT bool_and(EXISTS (SELECT 1 FROM public.driver_leases e WHERE e.driver_id = d.id
          AND e.mode = 'MONTHLY' AND e.valid_from <= p_today AND (e.valid_to IS NULL OR e.valid_to >= p_today)))
        FROM public.vehicle_drivers a JOIN public.drivers d ON d.id = a.driver_id
        WHERE a.vehicle_id = v.id AND d.org_id = p_org AND d.status = 'active' AND d.works_as_driver), false),
      'keys', coalesce((SELECT jsonb_agg(jsonb_build_object('id', k.id, 'label', k.label) ORDER BY k.label <> '本鍵', k.created_at, k.label)
        FROM public.vehicle_keys k WHERE k.org_id = p_org AND k.vehicle_id = v.id AND k.retired_at IS NULL), '[]'),
      'workingPersonId', (SELECT w.recorded_by FROM public.vehicle_sessions w WHERE w.org_id = p_org AND w.vehicle_id = v.id
        AND w.status = 'open' ORDER BY w.started_at DESC NULLS LAST LIMIT 1),
      'parked', (SELECT CASE WHEN p.place_id IS NOT NULL THEN jsonb_build_object('placeId', p.place_id, 'slotId', p.slot_id, 'at', p.at) END
        FROM public.vehicle_positions p WHERE p.org_id = p_org AND p.vehicle_id = v.id AND p.kind = 'parked' AND p.source = 'report'
        ORDER BY p.at DESC, p.created_at DESC LIMIT 1)
    ) ORDER BY v.number_numeric, v.id), '[]') INTO v_vehicles
  FROM public.vehicles v CROSS JOIN LATERAL (SELECT public.vehicle_stop_reason(v.id, p_today) AS reason) s WHERE v.id = ANY (v_ids);

  -- 最近の履歴と、車両・鍵それぞれの持ち主を決めている行。古い順。
  WITH wanted AS (
    SELECT r.id FROM unnest(v_ids) v CROSS JOIN LATERAL (SELECT id FROM public.vehicle_handoffs
      WHERE org_id = p_org AND vehicle_id = v ORDER BY seq DESC LIMIT 20) r
    UNION SELECT r.id FROM unnest(v_ids) v CROSS JOIN LATERAL (SELECT id FROM public.vehicle_handoffs_effective
      WHERE org_id = p_org AND vehicle_id = v AND vehicle_moved ORDER BY seq DESC LIMIT 1) r
    UNION SELECT r.id FROM public.vehicle_keys k CROSS JOIN LATERAL (SELECT h.id FROM public.vehicle_handoffs_effective h
      JOIN public.vehicle_handoff_keys m ON m.handoff_id = h.id WHERE m.key_id = k.id ORDER BY h.seq DESC LIMIT 1) r
      WHERE k.org_id = p_org AND k.vehicle_id = ANY (v_ids) AND k.retired_at IS NULL)
  SELECT coalesce(jsonb_agg(public.vehicle_handoff_json(h) ORDER BY h.seq), '[]'),
    array_agg(h.from_driver_id) || array_agg(h.to_driver_id),
    ARRAY(SELECT DISTINCT x FROM unnest(array_agg(CASE WHEN h.from_driver_id IS NULL THEN h.from_name END) || array_agg(CASE WHEN h.to_driver_id IS NULL THEN h.to_name END)) x WHERE x IS NOT NULL)
    INTO v_handoffs, v_parties, v_removed
  FROM public.vehicle_handoffs h JOIN wanted USING (id);

  -- 今日の配車。同じ人が続けて乗る最後の日まで。
  WITH today_rows AS (
    SELECT s.vehicle_id, s.driver_id, coalesce(s.meeting_time, y.meeting_time, c.meeting_time, s.arrival_time, y.arrival_time, c.arrival_time) AS starts
    FROM public.shifts s JOIN public.courses c ON c.id = s.course_id AND c.org_id = p_org
      LEFT JOIN public.course_cycles y ON y.course_id = c.id AND y.cycle_no = s.cycle_no
    WHERE s.shift_date = p_today AND s.driver_id IS NOT NULL AND s.vehicle_id = ANY (v_ids)
    UNION ALL
    SELECT m.vehicle_id, m.driver_id, j.meeting_time FROM public.spot_job_members m JOIN public.spot_jobs j ON j.id = m.job_id
    WHERE j.org_id = p_org AND j.job_date = p_today AND j.status <> 'cancelled' AND m.driver_id IS NOT NULL AND m.vehicle_id = ANY (v_ids)
  ), grouped AS (SELECT vehicle_id, driver_id, min(starts) AS starts FROM today_rows GROUP BY vehicle_id, driver_id)
  SELECT coalesce(jsonb_agg(jsonb_build_object('vehicleId', g.vehicle_id, 'personId', g.driver_id,
      'startsAt', coalesce(to_char(g.starts, 'HH24:MI'), ''),
      'untilOn', coalesce((SELECT max(x.shift_date) FROM (SELECT d.shift_date, row_number() OVER (ORDER BY d.shift_date) AS n FROM (
          SELECT DISTINCT s.shift_date FROM public.shifts s JOIN public.courses c ON c.id = s.course_id AND c.org_id = p_org
          WHERE s.vehicle_id = g.vehicle_id AND s.driver_id = g.driver_id AND s.shift_date BETWEEN p_today AND p_today + 62) d) x
        WHERE x.shift_date = p_today + x.n::integer - 1), p_today)) ORDER BY g.starts NULLS LAST, g.vehicle_id, g.driver_id), '[]'),
    v_parties || array_agg(g.driver_id)
    INTO v_assignments, v_parties FROM grouped g;

  RETURN jsonb_build_object('vehicles', v_vehicles, 'handoffs', v_handoffs, 'assignments', v_assignments,
    'people', (SELECT coalesce(jsonb_agg(p.value ORDER BY p.value->>'name', p.value->>'id'), '[]') FROM (
      SELECT jsonb_build_object('id', d.id, 'name', d.name,
        'photoRequired', coalesce(r.handoff_photo_required, true), 'active', d.status = 'active' AND d.works_as_driver) AS value
      FROM public.drivers d LEFT JOIN public.driver_report_requirements r ON r.driver_id = d.id
      WHERE d.org_id = p_org AND ((d.status = 'active' AND d.works_as_driver) OR d.id = ANY (v_parties)
        OR d.id IN (SELECT w.recorded_by FROM public.vehicle_sessions w WHERE w.org_id = p_org AND w.status = 'open' AND w.vehicle_id = ANY (v_ids)))
      UNION ALL SELECT jsonb_build_object('id', 'removed:' || x, 'name', x, 'photoRequired', false, 'active', false) FROM unnest(v_removed) x) p),
    'places', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'slots', coalesce((SELECT
        jsonb_agg(jsonb_build_object('id', s.id, 'label', s.label) ORDER BY length(s.label), s.label, s.id)
        FROM public.parking_slots s WHERE s.place_id = p.id AND s.org_id = p_org), '[]')) ORDER BY p.name, p.id), '[]')
      FROM public.map_places p WHERE p.org_id = p_org AND p.allow_parking));
END $$;

-- 車両ごとの履歴。新しい順に返し、続きは最後の行の id を渡す。
CREATE FUNCTION public.base_vehicle_history(p_org uuid, p_vehicle uuid, p_before uuid, p_limit integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(public.vehicle_handoff_json(h) ORDER BY h.seq DESC), '[]') FROM (
    SELECT * FROM public.vehicle_handoffs x WHERE x.org_id = p_org AND x.vehicle_id = p_vehicle
      AND (p_before IS NULL OR x.seq < (SELECT b.seq FROM public.vehicle_handoffs b WHERE b.id = p_before AND b.org_id = p_org))
    ORDER BY x.seq DESC LIMIT least(greatest(p_limit, 1), 50)) h;
$$;

-- 直していない傷。新しい傷には、同じ向きの写真が前回残った受渡しから、見つけた受渡しまでの期間と、その間の持ち主を付ける。
-- 会社にあった間は holders に null を入れる。前回の写真がなければ since は null（時期は分からない）。
-- いま車を持っている人の電話番号。名簿の全員分は渡さず、車両を開いたときにその1人だけを返す。
CREATE FUNCTION public.base_vehicle_contact(p_org uuid, p_vehicle uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object('personId', d.id, 'phone', btrim(d.phone)) FROM public.drivers d
  WHERE d.org_id = p_org AND d.id::text = public.vehicle_holder(p_org, p_vehicle) AND nullif(btrim(d.phone), '') IS NOT NULL;
$$;

CREATE FUNCTION public.base_vehicle_damages(p_org uuid, p_vehicle uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'angle', d.angle, 'x', d.x, 'y', d.y, 'viewPath', d.view_path, 'path', d.photo_path,
      'isNew', d.is_new, 'note', coalesce(d.note, ''), 'foundAt', h.handed_at, 'operatorName', h.operator_name, 'since', b.handed_at,
      'holders', coalesce(w.holders, '[]')) ORDER BY h.seq DESC, d.angle, d.id), '[]')
  FROM public.vehicle_damages d JOIN public.vehicle_handoffs h ON h.id = d.handoff_id
  -- 受け取った相手を訂正していたら、直したあとの人で示す
  CROSS JOIN LATERAL (WITH RECURSIVE chain AS (SELECT h.id, h.from_driver_id, h.from_name, h.seq
      UNION ALL SELECT c.id, c.from_driver_id, c.from_name, c.seq FROM public.vehicle_handoffs c JOIN chain p ON c.corrects_id = p.id)
    SELECT from_driver_id, from_name FROM chain ORDER BY seq DESC LIMIT 1) f
  LEFT JOIN LATERAL (SELECT e.seq, e.handed_at FROM public.vehicle_handoffs_effective e
    JOIN public.vehicle_inspections n ON n.handoff_id = e.id JOIN public.vehicle_inspection_photos p ON p.inspection_id = n.id
    WHERE d.is_new AND e.org_id = p_org AND e.vehicle_id = p_vehicle AND e.seq < h.seq AND p.angle = d.angle
    ORDER BY e.seq DESC LIMIT 1) b ON true
  LEFT JOIN LATERAL (SELECT jsonb_agg(CASE WHEN u.name IS NOT NULL THEN jsonb_build_object('id', u.id, 'name', u.name) END ORDER BY u.seq) AS holders
    FROM (SELECT DISTINCT ON (t.name, t.id) t.id, t.name, t.seq FROM (
      SELECT public.handoff_party(e.to_driver_id, e.to_name) AS id, e.to_name AS name, e.seq FROM public.vehicle_handoffs_effective e
        WHERE e.org_id = p_org AND e.vehicle_id = p_vehicle AND e.vehicle_moved AND e.seq >= b.seq AND e.seq < h.seq
      UNION ALL SELECT public.handoff_party(f.from_driver_id, f.from_name), f.from_name, h.seq) t ORDER BY t.name, t.id, t.seq) u) w ON b.seq IS NOT NULL
  WHERE d.org_id = p_org AND d.vehicle_id = p_vehicle AND d.closed_at IS NULL;
$$;

-- 直した傷（repaired）と、付け間違えた印（mistake）を台帳から外す。行は残す。
CREATE FUNCTION public.close_vehicle_damage(p_org uuid, p_operator uuid, p_vehicle uuid, p_damage uuid, p_as text) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE v_name text; v_id uuid;
BEGIN
  SELECT name INTO v_name FROM public.drivers WHERE id = p_operator AND org_id = p_org AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'operator mismatch' USING ERRCODE = '42501'; END IF;
  IF p_as IS NULL OR p_as NOT IN ('repaired', 'mistake') THEN RAISE EXCEPTION 'invalid reason' USING ERRCODE = '22023'; END IF;
  UPDATE public.vehicle_damages SET closed_at = now(), closed_as = p_as, closed_by = p_operator, closed_by_name = v_name
    WHERE id = p_damage AND org_id = p_org AND vehicle_id = p_vehicle AND closed_at IS NULL RETURNING id INTO v_id;
  IF NOT FOUND THEN
    -- 応答だけが届かなかった再送は、そのまま通す。
    SELECT id INTO v_id FROM public.vehicle_damages WHERE id = p_damage AND org_id = p_org AND vehicle_id = p_vehicle AND closed_as = p_as;
    IF NOT FOUND THEN RAISE EXCEPTION 'damage not found' USING ERRCODE = 'BHO04'; END IF;
  END IF;
  RETURN v_id;
END $$;

-- 鍵の追加（p_label）または廃止（p_key）。廃止した鍵も、過去の受渡しには残る。
CREATE FUNCTION public.save_vehicle_key(p_org uuid, p_vehicle uuid, p_label text, p_key uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE v_id uuid;
BEGIN
  IF (p_label IS NULL) = (p_key IS NULL) THEN RAISE EXCEPTION 'invalid key' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.vehicles WHERE id = p_vehicle FOR NO KEY UPDATE;
  IF public.base_vehicle_access(p_org, p_vehicle, (now() AT TIME ZONE 'Asia/Tokyo')::date) IS NULL THEN
    RAISE EXCEPTION 'vehicle not found' USING ERRCODE = 'BHO04';
  END IF;
  IF p_key IS NOT NULL THEN
    UPDATE public.vehicle_keys SET retired_at = coalesce(retired_at, now()) WHERE id = p_key AND org_id = p_org AND vehicle_id = p_vehicle RETURNING id INTO v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'key not found' USING ERRCODE = 'BHO04'; END IF;
    RETURN v_id;
  END IF;
  IF (SELECT count(*) FROM public.vehicle_keys WHERE org_id = p_org AND vehicle_id = p_vehicle AND retired_at IS NULL) >= 10 THEN
    RAISE EXCEPTION 'too many keys' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.vehicle_keys(org_id, vehicle_id, label) VALUES (p_org, p_vehicle, btrim(p_label)) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- 保存だけされて受渡しに使われなかった写真。送信の直前に保存するので、7日たっても未使用なら片付けてよい。
CREATE FUNCTION public.unused_handoff_photos(p_limit integer) RETURNS SETOF text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT o.name FROM storage.objects o WHERE o.bucket_id = 'vehicle-inspection-photos' AND o.name ~ '^[^/]+/[^/]+/handoff-[^/]+$'
    AND o.created_at < now() - interval '7 days'
    AND NOT EXISTS (SELECT 1 FROM public.vehicle_inspection_photos p WHERE p.photo_path = o.name)
  ORDER BY o.created_at LIMIT least(greatest(p_limit, 1), 500);
$$;

CREATE FUNCTION public.set_driver_handoff_photo_requirement(p_org uuid, p_driver uuid, p_value boolean, p_expected boolean) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_current boolean;
BEGIN
  IF p_value IS NULL OR p_expected IS NULL THEN RAISE EXCEPTION 'Invalid requirement' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.drivers WHERE org_id = p_org AND id = p_driver AND status = 'active' AND works_as_driver FOR UPDATE;
  IF NOT FOUND THEN RAISE NO_DATA_FOUND; END IF;
  INSERT INTO public.driver_report_requirements(driver_id) VALUES (p_driver) ON CONFLICT DO NOTHING;
  SELECT handoff_photo_required INTO v_current FROM public.driver_report_requirements WHERE driver_id = p_driver FOR UPDATE;
  IF v_current = p_value THEN RETURN; END IF;
  IF v_current IS DISTINCT FROM p_expected THEN RAISE serialization_failure; END IF;
  UPDATE public.driver_report_requirements SET handoff_photo_required = p_value WHERE driver_id = p_driver;
END $$;

-- 20261127140106 の関数に handoffPhoto だけを足す。
CREATE OR REPLACE FUNCTION public.driver_settings_overview(p_org uuid, p_leases boolean, p_vehicles boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
 SELECT jsonb_build_object(
   'drivers', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', d.id, 'name', coalesce(nullif(d.display_name,''),d.name),
      'lease', CASE WHEN p_leases THEN (SELECT l.mode FROM driver_leases l WHERE l.driver_id=d.id
        AND l.valid_from<=(now() AT TIME ZONE 'Asia/Tokyo')::date
        AND (l.valid_to IS NULL OR l.valid_to>=(now() AT TIME ZONE 'Asia/Tokyo')::date)
        ORDER BY l.valid_from DESC,l.id LIMIT 1) END,
      'parking', coalesce(r.parking_required,true),
      'handoffPhoto', coalesce(r.handoff_photo_required,true),
      'vehicleIds', CASE WHEN p_vehicles THEN coalesce((SELECT jsonb_agg(v.id ORDER BY v.id)
        FROM vehicle_drivers a JOIN vehicles v ON v.id=a.vehicle_id
        WHERE a.driver_id=d.id AND v.owner_org_id=p_org AND NOT coalesce(v.is_disposed,false)), '[]'::jsonb)
        ELSE '[]'::jsonb END
   ) ORDER BY d.list_no NULLS LAST,d.name,d.id) FROM drivers d
   LEFT JOIN driver_report_requirements r ON r.driver_id=d.id
   WHERE d.org_id=p_org AND d.works_as_driver AND d.status='active'), '[]'::jsonb),
   'vehicles', CASE WHEN p_vehicles THEN coalesce((SELECT jsonb_agg(jsonb_build_object(
     'id',id,'number_prefix',number_prefix,'number_class',number_class,'number_hiragana',number_hiragana,
     'number_numeric',number_numeric,'plate_color',plate_color,'brand',brand,'is_unavailable',is_unavailable
   ) ORDER BY number_numeric,id) FROM vehicles WHERE owner_org_id=p_org AND NOT coalesce(is_disposed,false)), '[]'::jsonb)
   ELSE '[]'::jsonb END)
$$;

REVOKE ALL ON FUNCTION public.handoff_party(uuid, text), public.vehicle_holder(uuid, uuid, uuid, uuid), public.base_vehicle_access(uuid, uuid, date),
  public.vehicle_stop_reason(uuid, date), public.record_vehicle_handoff(uuid, uuid, uuid, jsonb), public.vehicle_handoff_json(public.vehicle_handoffs),
  public.base_snapshot(uuid, date), public.base_vehicle_history(uuid, uuid, uuid, integer), public.save_vehicle_key(uuid, uuid, text, uuid),
  public.unused_handoff_photos(integer), public.set_driver_handoff_photo_requirement(uuid, uuid, boolean, boolean),
  public.base_vehicle_contact(uuid, uuid), public.base_vehicle_damages(uuid, uuid), public.close_vehicle_damage(uuid, uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.handoff_party(uuid, text), public.vehicle_holder(uuid, uuid, uuid, uuid), public.base_vehicle_access(uuid, uuid, date),
  public.vehicle_stop_reason(uuid, date), public.record_vehicle_handoff(uuid, uuid, uuid, jsonb), public.vehicle_handoff_json(public.vehicle_handoffs),
  public.base_snapshot(uuid, date), public.base_vehicle_history(uuid, uuid, uuid, integer), public.save_vehicle_key(uuid, uuid, text, uuid),
  public.unused_handoff_photos(integer), public.set_driver_handoff_photo_requirement(uuid, uuid, boolean, boolean),
  public.base_vehicle_contact(uuid, uuid), public.base_vehicle_damages(uuid, uuid), public.close_vehicle_damage(uuid, uuid, uuid, uuid, text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
