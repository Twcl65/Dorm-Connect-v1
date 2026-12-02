ALTER TABLE public.student_payment_records
  ADD COLUMN IF NOT EXISTS allocation_for_payment_id UUID
    REFERENCES public.student_payment_records(id) ON DELETE CASCADE;

CREATE UNIQUE INDEX IF NOT EXISTS idx_student_payment_records_initial_rent_allocation
  ON public.student_payment_records (allocation_for_payment_id)
  WHERE allocation_for_payment_id IS NOT NULL;

INSERT INTO public.student_payment_records (
  student_user_id,
  reservation_id,
  amount,
  method,
  status,
  paid_at,
  confirmed_at,
  receipt_url,
  proof_image_url,
  description,
  schedule_month_number,
  allocation_for_payment_id
)
SELECT
  payment.student_user_id,
  payment.reservation_id,
  reservation.monthly_rent,
  payment.method,
  'Paid',
  COALESCE(payment.paid_at, payment.confirmed_at, payment.created_at),
  payment.confirmed_at,
  payment.receipt_url,
  payment.proof_image_url,
  'First month rent allocated from the confirmed initial move-in payment.',
  1,
  payment.id
FROM public.student_payment_records payment
JOIN public.student_dorm_reservations reservation
  ON reservation.id = payment.reservation_id
WHERE payment.status = 'Paid'
  AND payment.schedule_month_number IS NULL
  AND reservation.monthly_rent > 0
  AND payment.amount >= reservation.monthly_rent * 3 - 0.01
  AND NOT EXISTS (
    SELECT 1
    FROM public.student_payment_records earlier
    WHERE earlier.reservation_id = payment.reservation_id
      AND earlier.id <> payment.id
      AND earlier.status = 'Paid'
      AND earlier.allocation_for_payment_id IS NULL
      AND earlier.amount >= reservation.monthly_rent - 0.01
      AND (
        earlier.created_at < payment.created_at
        OR (
          earlier.created_at = payment.created_at
          AND earlier.id < payment.id
        )
      )
  )
ON CONFLICT (allocation_for_payment_id)
  WHERE allocation_for_payment_id IS NOT NULL
DO NOTHING;
