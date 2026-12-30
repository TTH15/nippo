-- 運営へのアラート（出勤していない人・駐車の記録がない人）の設定。会社ごと。
-- 追加のみ。20261229090000 と同じく、自動配信の設定を保存できなくなるため Web の公開より前に適用する。
--   設計: docs/design/mobile-parking-auto-detect.md「2026/12/30 運営へのアラート」
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.org_notification_settings
  ADD COLUMN IF NOT EXISTS alert_check_in_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS alert_check_in_minutes smallint NOT NULL DEFAULT 15
    CHECK (alert_check_in_minutes IN (0, 5, 10, 15, 30, 60)),
  ADD COLUMN IF NOT EXISTS alert_parking_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS alert_parking_minutes smallint NOT NULL DEFAULT 120
    CHECK (alert_parking_minutes IN (30, 60, 90, 120, 180, 240)),
  ADD COLUMN IF NOT EXISTS alert_parking_work_hours smallint NOT NULL DEFAULT 12
    CHECK (alert_parking_work_hours IN (8, 9, 10, 11, 12, 14, 16)),
  ADD COLUMN IF NOT EXISTS alert_recipient_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS alert_muted_driver_ids uuid[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN public.org_notification_settings.alert_check_in_minutes IS '集合時刻から、出勤していないことを運営へ知らせるまでの分';
COMMENT ON COLUMN public.org_notification_settings.alert_parking_minutes IS '終了予定から、駐車の記録がないことを運営へ知らせるまでの分';
COMMENT ON COLUMN public.org_notification_settings.alert_parking_work_hours IS '終了予定がない日に、稼働開始から運営へ知らせるまでの時間';
COMMENT ON COLUMN public.org_notification_settings.alert_recipient_ids IS 'アラートを届ける人（drivers.id）。送る直前に在籍と権限を確かめる';
COMMENT ON COLUMN public.org_notification_settings.alert_muted_driver_ids IS 'アラートの対象から外す人（drivers.id）。出勤・駐車の両方に効く';

COMMIT;
