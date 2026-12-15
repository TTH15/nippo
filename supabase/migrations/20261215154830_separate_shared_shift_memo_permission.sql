-- 既存の共有メモ編集者を維持し、以後は正式シフトとは独立して設定する。
INSERT INTO public.role_capabilities(role_id, capability)
SELECT role_id, 'can_edit_shift_memos'
FROM public.role_capabilities
WHERE capability = 'can_manage_shifts'
ON CONFLICT DO NOTHING;

WITH added AS (
  INSERT INTO public.member_capability_grants(driver_id, capability, granted_by)
  SELECT driver_id, 'can_edit_shift_memos', NULL
  FROM public.member_capability_grants
  WHERE capability = 'can_manage_shifts'
  ON CONFLICT DO NOTHING
  RETURNING driver_id
)
INSERT INTO public.member_capability_grant_history(org_id, target_driver_id, actor_driver_id, capability, enabled)
SELECT d.org_id, d.id, NULL, 'can_edit_shift_memos', true
FROM added a JOIN public.drivers d ON d.id = a.driver_id;
