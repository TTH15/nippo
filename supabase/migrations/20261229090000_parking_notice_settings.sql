-- 駐車の記録をうながす通知の設定。会社ごとに、有無・タイミング・くり返しを変えられるようにする。
-- 通知はドライバーのアプリが端末内で出す（LINE の通数は使わない）。
-- 追加のみ。Base の migration とは独立しているので先に適用してよい。
-- 自動配信の設定を保存できなくなるため、Web の公開より前に適用する。
--   設計: docs/design/mobile-parking-auto-detect.md「2026/12/29 通知の設定」
BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.org_notification_settings
  ADD COLUMN IF NOT EXISTS parking_arrival_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS parking_arrival_minutes smallint NOT NULL DEFAULT 5
    CHECK (parking_arrival_minutes IN (3, 5, 10, 15, 30)),
  ADD COLUMN IF NOT EXISTS parking_reminder_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS parking_reminder_minutes smallint NOT NULL DEFAULT 60
    CHECK (parking_reminder_minutes IN (0, 30, 60, 90, 120, 180)),
  ADD COLUMN IF NOT EXISTS parking_reminder_work_hours smallint NOT NULL DEFAULT 10
    CHECK (parking_reminder_work_hours IN (6, 8, 9, 10, 11, 12, 14)),
  ADD COLUMN IF NOT EXISTS parking_reminder_repeat_minutes smallint NOT NULL DEFAULT 0
    CHECK (parking_reminder_repeat_minutes IN (0, 30, 60));

COMMENT ON COLUMN public.org_notification_settings.parking_arrival_minutes IS '登録車庫に停まってから知らせるまでの分';
COMMENT ON COLUMN public.org_notification_settings.parking_reminder_minutes IS '終了予定から、駐車の記録がないことを知らせるまでの分';
COMMENT ON COLUMN public.org_notification_settings.parking_reminder_work_hours IS '終了予定がない日に、稼働開始から知らせるまでの時間';
COMMENT ON COLUMN public.org_notification_settings.parking_reminder_repeat_minutes IS '記録があるまで繰り返す間隔（分）。0=1回だけ';

COMMIT;
