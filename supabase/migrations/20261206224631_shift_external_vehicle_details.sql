ALTER TABLE public.shifts
  ADD COLUMN external_vehicle_company text CHECK (length(external_vehicle_company) BETWEEN 1 AND 80),
  ADD COLUMN external_vehicle_number text CHECK (length(external_vehicle_number) BETWEEN 1 AND 32);

-- 既存のシフト解除RPCなど、配車API以外から他社車両を解除する経路も対象。
CREATE FUNCTION public.clear_shift_external_vehicle_details()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT coalesce(NEW.uses_external_vehicle, false) OR NEW.vehicle_id IS NOT NULL THEN
    NEW.external_vehicle_company := NULL;
    NEW.external_vehicle_number := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER clear_shift_external_vehicle_details
BEFORE INSERT OR UPDATE ON public.shifts
FOR EACH ROW WHEN (NEW.external_vehicle_company IS NOT NULL OR NEW.external_vehicle_number IS NOT NULL)
EXECUTE FUNCTION public.clear_shift_external_vehicle_details();
