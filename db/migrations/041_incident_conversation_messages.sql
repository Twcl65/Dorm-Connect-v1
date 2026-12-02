CREATE TABLE IF NOT EXISTS public.dorm_incident_report_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_report_id UUID NOT NULL
    REFERENCES public.dorm_incident_reports (id) ON DELETE CASCADE,
  sender_user_id UUID NOT NULL
    REFERENCES public.boarding_house_app_users (id) ON DELETE CASCADE,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('Student', 'Landlord')),
  message TEXT NOT NULL DEFAULT '',
  image_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (length(trim(message)) > 0 OR jsonb_array_length(image_urls) > 0)
);

CREATE INDEX IF NOT EXISTS idx_incident_messages_report
  ON public.dorm_incident_report_messages
    (incident_report_id, created_at, id);

INSERT INTO public.dorm_incident_report_messages
  (incident_report_id, sender_user_id, sender_role, message, created_at)
SELECT r.id, r.owner_user_id, 'Landlord', r.landlord_reply,
       COALESCE(r.landlord_replied_at, r.created_at)
FROM public.dorm_incident_reports r
WHERE NULLIF(trim(r.landlord_reply), '') IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.dorm_incident_report_messages m
    WHERE m.incident_report_id = r.id
      AND m.sender_role = 'Landlord'
      AND m.message = r.landlord_reply
      AND m.created_at = COALESCE(r.landlord_replied_at, r.created_at)
  );

INSERT INTO public.dorm_incident_report_messages
  (incident_report_id, sender_user_id, sender_role, message, created_at)
SELECT r.id, r.reporter_user_id, 'Student', r.tenant_reply,
       COALESCE(r.tenant_replied_at, r.created_at)
FROM public.dorm_incident_reports r
WHERE NULLIF(trim(r.tenant_reply), '') IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.dorm_incident_report_messages m
    WHERE m.incident_report_id = r.id
      AND m.sender_role = 'Student'
      AND m.message = r.tenant_reply
      AND m.created_at = COALESCE(r.tenant_replied_at, r.created_at)
  );
