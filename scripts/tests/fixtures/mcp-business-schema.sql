-- 使い捨てDB専用。MCPの読み取りが参照する列だけを持つ最小の業務スキーマと架空データ。
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE TABLE organizations(id uuid PRIMARY KEY, name text, status text NOT NULL DEFAULT 'active');
CREATE TABLE identities(id uuid PRIMARY KEY, name text, face_photo_path text);
CREATE TABLE roles(id uuid PRIMARY KEY, org_id uuid, key text);
CREATE TABLE role_capabilities(role_id uuid REFERENCES roles(id), capability text, PRIMARY KEY(role_id, capability));
CREATE TABLE drivers(id uuid PRIMARY KEY, org_id uuid REFERENCES organizations(id), identity_id uuid REFERENCES identities(id), name text, display_name text,
  role text, role_id uuid REFERENCES roles(id), status text DEFAULT 'active', company_code text DEFAULT 'A', token_version integer NOT NULL DEFAULT 0,
  works_as_driver boolean NOT NULL DEFAULT true, active_from_month text, active_until_month text, created_at timestamptz DEFAULT '2026-01-01T00:00:00Z');
CREATE TABLE member_capability_grants(driver_id uuid REFERENCES drivers(id), capability text, PRIMARY KEY(driver_id, capability));
CREATE FUNCTION auth_session_is_revoked(p_session_id text, p_parent_session_id text) RETURNS boolean LANGUAGE sql AS 'SELECT false';
CREATE TABLE carriers(id uuid PRIMARY KEY, name text UNIQUE);
CREATE TABLE units(id uuid PRIMARY KEY, carrier_id uuid REFERENCES carriers(id) ON DELETE CASCADE);
CREATE TABLE company_carriers(org_id uuid NOT NULL REFERENCES organizations(id), carrier_id uuid NOT NULL REFERENCES carriers(id) ON DELETE CASCADE, PRIMARY KEY(org_id, carrier_id));
CREATE TABLE courses(id uuid PRIMARY KEY, org_id uuid REFERENCES organizations(id), carrier_id uuid REFERENCES carriers(id) ON DELETE SET NULL, sort_order integer NOT NULL DEFAULT 0, name text, color text, max_drivers integer NOT NULL DEFAULT 1, uses_cycles boolean DEFAULT false, archived_at timestamptz,
  meeting_place text, meeting_time text, arrival_time text, end_time text);
CREATE TABLE course_cycles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), course_id uuid REFERENCES courses(id), cycle_no integer, label text, max_drivers integer,
  meeting_place text, meeting_time text, arrival_time text, end_time text, sort_order integer NOT NULL DEFAULT 0, active boolean DEFAULT true);
CREATE TABLE driver_identities(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid REFERENCES drivers(id));
CREATE TABLE driver_courses(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_identity_id uuid REFERENCES driver_identities(id), course_id uuid REFERENCES courses(id), cycle_no integer NOT NULL DEFAULT 0);
CREATE TABLE vehicles(id uuid PRIMARY KEY, owner_org_id uuid REFERENCES organizations(id), number_prefix text, number_class text, number_hiragana text, number_numeric text, plate_color text NOT NULL DEFAULT 'black',
  manufacturer text, brand text, is_disposed boolean DEFAULT false, is_unavailable boolean DEFAULT false, unavailable_reason text, updated_at timestamptz DEFAULT now());
CREATE TABLE vehicle_loans(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), vehicle_id uuid REFERENCES vehicles(id), loan_date date, note text, borrower_org_id uuid, UNIQUE(vehicle_id, loan_date));
CREATE TABLE shifts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shift_date date, course_id uuid REFERENCES courses(id), cycle_no integer DEFAULT 0, slot integer DEFAULT 1,
  driver_id uuid REFERENCES drivers(id), vehicle_id uuid REFERENCES vehicles(id), uses_external_vehicle boolean DEFAULT false,
  meeting_place text, meeting_time text, arrival_time text, end_time text, updated_at timestamptz DEFAULT now(), UNIQUE(shift_date, course_id, cycle_no, slot));
CREATE TABLE spot_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid REFERENCES organizations(id), title text, job_date date, status text NOT NULL DEFAULT 'planned');
CREATE TABLE spot_job_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), job_id uuid REFERENCES spot_jobs(id) ON DELETE CASCADE, driver_id uuid REFERENCES drivers(id), display_name text, vehicle_id uuid REFERENCES vehicles(id));
CREATE TABLE shift_change_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid, actor_driver_id uuid, action text NOT NULL, shift_date date, course_id uuid,
  cycle_no integer NOT NULL DEFAULT 0, slot integer, before jsonb, after jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE daily_reports_v2(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid, carrier_id uuid, driver_id uuid, report_date date, course_id uuid, cycle_no integer DEFAULT 0, rejected_at timestamptz);
CREATE TABLE report_course_requests(id uuid PRIMARY KEY, status text, org_id uuid, driver_id uuid, report_date date, course_id uuid, cycle_no integer);
CREATE TABLE shift_correction_sessions(id uuid PRIMARY KEY, org_id uuid, driver_id uuid, shift_date date, closed_at timestamptz);
CREATE TABLE shift_request_slots(id uuid PRIMARY KEY, name text);
CREATE TABLE shift_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid REFERENCES drivers(id), request_date date, slot_id uuid REFERENCES shift_request_slots(id), note text);
CREATE TABLE shift_staffing_baselines(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid, course_id uuid, cycle_no integer, weekday integer, state text, required_count integer);
CREATE TABLE shift_staffing_requirements(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid, shift_date date, course_id uuid, cycle_no integer, state text CHECK(state IN ('working','closed','undecided')),
  required_count integer, updated_by uuid, updated_at timestamptz DEFAULT now(), UNIQUE(org_id, shift_date, course_id, cycle_no),
  CHECK((state = 'working') = (required_count IS NOT NULL)));
CREATE TABLE shift_plan_confirmations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid, driver_id uuid, shift_date date, plan_version text, response text);
CREATE TABLE shift_import_batches(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid, extracted jsonb, reverted_at timestamptz, covers_start date, covers_end date, created_at timestamptz DEFAULT now());
CREATE TABLE shift_readiness_settings(org_id uuid PRIMARY KEY, staffing_due_days integer, confirmation_due_days integer, dispatch_due_days integer, horizon_days integer);
CREATE TABLE auth_request_budgets(bucket text PRIMARY KEY, hits integer NOT NULL CHECK(hits>0), expires_at timestamptz NOT NULL);
GRANT USAGE ON SCHEMA public TO service_role, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
