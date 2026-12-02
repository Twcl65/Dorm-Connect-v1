import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { insertNotification } from "@/lib/notify-user";
import { reconcileScheduleWithPaidPayments } from "@/lib/payment-schedule";

export const dynamic = "force-dynamic";

type ReminderRow = {
  id: string;
  user_id: string;
  month_number: number;
  due_date: string;
  amount_due: string;
  property_name: string | null;
  room_no: string | null;
};

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    console.error("[payment-reminders] CRON_SECRET is not configured.");
    return NextResponse.json(
      { error: "Reminder job is not configured." },
      { status: 500 }
    );
  }
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const pool = await getPool();
    const { rows: dateRows } = await pool.query<{
      today_date: string;
      target_date: string;
    }>(
      `SELECT (now() AT TIME ZONE 'Asia/Manila')::date::text AS today_date,
              ((now() AT TIME ZONE 'Asia/Manila')::date + 5)::text AS target_date`
    );
    const todayDate = dateRows[0].today_date;
    const targetDate = dateRows[0].target_date;
    const { rows: scheduleTargets } = await pool.query<{
      reservation_id: string | null;
      tenant_lease_id: string | null;
    }>(
      `SELECT DISTINCT reservation_id, tenant_lease_id
       FROM public.payment_due_dates
       WHERE due_date BETWEEN $1::date AND $2::date`,
      [todayDate, targetDate]
    );
    for (const target of scheduleTargets) {
      await reconcileScheduleWithPaidPayments(pool, {
        reservationId: target.reservation_id,
        leaseId: target.tenant_lease_id,
      });
    }

    const { rows } = await pool.query<ReminderRow>(
      `SELECT due.id, COALESCE(res.student_user_id, email_user.id)::text AS user_id,
              due.month_number, due.due_date::text, due.amount_due::text,
              prop.name AS property_name, room.room_no
       FROM public.payment_due_dates due
       LEFT JOIN public.student_dorm_reservations res
         ON res.id = due.reservation_id AND res.status = 'Confirmed'
       LEFT JOIN public.landlord_tenant_leases lease
         ON lease.id = due.tenant_lease_id
       LEFT JOIN public.landlord_rooms room
         ON room.id = COALESCE(res.room_id, lease.room_id)
       LEFT JOIN public.landlord_properties prop ON prop.id = room.property_id
       LEFT JOIN public.boarding_house_app_users email_user
         ON due.reservation_id IS NULL
        AND lower(trim(email_user.email)) = lower(trim(lease.email))
       WHERE due.status = 'Not Yet Paid'
         AND due.reminder_sent_at IS NULL
         AND due.due_date BETWEEN $1::date AND $2::date
         AND COALESCE(res.student_user_id, email_user.id) IS NOT NULL
         AND (due.reservation_id IS NULL OR res.id IS NOT NULL)
       ORDER BY due.due_date, due.month_number`,
      [todayDate, targetDate]
    );

    let sent = 0;
    let skipped = 0;
    const failures: { scheduleId: string; error: string }[] = [];

    for (const reminder of rows) {
      const { rows: claimed } = await pool.query<{ id: string }>(
        `UPDATE public.payment_due_dates
         SET reminder_sent_at = now(), updated_at = now()
         WHERE id = $1::uuid
           AND status = 'Not Yet Paid'
           AND reminder_sent_at IS NULL
         RETURNING id`,
        [reminder.id]
      );
      if (!claimed[0]) {
        skipped += 1;
        continue;
      }

      const daysUntilDue = Math.max(
        0,
        Math.round(
          (Date.parse(`${reminder.due_date}T00:00:00Z`) -
            Date.parse(`${todayDate}T00:00:00Z`)) /
            (24 * 60 * 60 * 1000)
        )
      );
      const dueLabel = new Date(
        `${reminder.due_date}T12:00:00`
      ).toLocaleDateString("en-PH", {
        month: "long",
        day: "numeric",
        year: "numeric",
      });
      const amountLabel = Number(reminder.amount_due).toLocaleString("en-PH", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      const title =
        daysUntilDue === 5
          ? "Rent payment due in 5 days"
          : daysUntilDue === 0
            ? "Rent payment due today"
            : `Rent payment due in ${daysUntilDue} days`;
      const body = `Month ${reminder.month_number} rent of ₱${amountLabel} for ${reminder.property_name ?? "your property"}, Room ${reminder.room_no ?? "—"} is due on ${dueLabel}.`;

      try {
        await insertNotification(pool, reminder.user_id, title, body, "payment");
        sent += 1;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Failed to save notification.";
        try {
          await pool.query(
            `UPDATE public.payment_due_dates
             SET reminder_sent_at = NULL, updated_at = now()
             WHERE id = $1::uuid`,
            [reminder.id]
          );
        } catch (resetError) {
          console.error(
            `[payment-reminders] Failed to release reminder ${reminder.id}:`,
            resetError
          );
        }
        console.error(
          `[payment-reminders] Failed to notify schedule ${reminder.id}:`,
          error
        );
        failures.push({ scheduleId: reminder.id, error: message });
      }
    }

    return NextResponse.json(
      { ok: failures.length === 0, sent, skipped, failures },
      { status: failures.length === 0 ? 200 : 500 }
    );
  } catch (error) {
    console.error("[payment-reminders] Failed to process reminders:", error);
    return NextResponse.json(
      { error: "Failed to process payment reminders." },
      { status: 500 }
    );
  }
}
