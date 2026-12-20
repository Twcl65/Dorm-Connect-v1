ALTER TABLE public.student_dorm_reservations
  ADD COLUMN IF NOT EXISTS partner_name TEXT;
