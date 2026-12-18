-- 過去の日報を、運営が開けた日だけドライバーが送れるようにする。
-- 開いている記録は (会社, ドライバー, 日) ごとに1つ。送信すると閉じる。
BEGIN;
CREATE TABLE public.report_entry_unlocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id),
  driver_id uuid NOT NULL REFERENCES public.drivers(id) ON DELETE CASCADE,
  report_date date NOT NULL,
  opened_by uuid REFERENCES public.drivers(id) ON DELETE SET NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES public.drivers(id) ON DELETE SET NULL,
  closed_at timestamptz,
  closed_reason text CHECK (closed_reason IS NULL OR closed_reason IN ('submitted','cancelled')),
  CHECK ((closed_at IS NULL) = (closed_reason IS NULL))
);
CREATE UNIQUE INDEX report_entry_unlocks_open_unique
  ON public.report_entry_unlocks(org_id, driver_id, report_date) WHERE closed_at IS NULL;
CREATE INDEX report_entry_unlocks_org_date ON public.report_entry_unlocks(org_id, report_date) WHERE closed_at IS NULL;
ALTER TABLE public.report_entry_unlocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.report_entry_unlocks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.report_entry_unlocks TO service_role;
COMMIT;
