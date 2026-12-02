ALTER TABLE public.student_dorm_reservations
  ADD COLUMN IF NOT EXISTS partner_gender TEXT;

ALTER TABLE public.student_dorm_reservations
  DROP CONSTRAINT IF EXISTS student_dorm_reservations_partner_gender_check,
  ADD CONSTRAINT student_dorm_reservations_partner_gender_check
    CHECK (partner_gender IS NULL OR partner_gender IN ('Male', 'Female', 'Other'));
