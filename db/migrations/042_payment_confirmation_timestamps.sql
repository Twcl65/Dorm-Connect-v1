ALTER TABLE public.landlord_payments
  ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ;

ALTER TABLE public.student_payment_records
  ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ;

UPDATE public.landlord_payments
SET confirmed_at = updated_at
WHERE status = 'Paid'
  AND confirmed_at IS NULL;

CREATE OR REPLACE FUNCTION public.capture_payment_confirmation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'Paid' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.confirmed_at := COALESCE(NEW.confirmed_at, now());
    ELSIF OLD.status IS DISTINCT FROM 'Paid' THEN
      NEW.confirmed_at := now();
    ELSE
      NEW.confirmed_at := COALESCE(NEW.confirmed_at, OLD.confirmed_at);
    END IF;
  ELSE
    NEW.confirmed_at := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS landlord_payments_capture_confirmation
  ON public.landlord_payments;
CREATE TRIGGER landlord_payments_capture_confirmation
  BEFORE INSERT OR UPDATE OF status ON public.landlord_payments
  FOR EACH ROW
  EXECUTE FUNCTION public.capture_payment_confirmation();

DROP TRIGGER IF EXISTS student_payment_records_capture_confirmation
  ON public.student_payment_records;
CREATE TRIGGER student_payment_records_capture_confirmation
  BEFORE INSERT OR UPDATE OF status ON public.student_payment_records
  FOR EACH ROW
  EXECUTE FUNCTION public.capture_payment_confirmation();
