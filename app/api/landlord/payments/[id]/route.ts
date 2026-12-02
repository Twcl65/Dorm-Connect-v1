import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { landlordLog } from "@/lib/landlord-db";
import {
  applyRecordedPaymentToSchedule,
  resolveLeaseIdForRoom,
  resolveReservationIdForPaymentContext,
  syncInitialRentAllocation,
} from "@/lib/payment-schedule";
import { requireOwner } from "@/lib/require-owner";

export const dynamic = "force-dynamic";

type Ctx = { params: { id: string } };

export async function PATCH(req: Request, context: Ctx) {
  const session = await requireOwner();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const ownerId = session.sub;
  const { id } = context.params;
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ error: "Invalid id." }, { status: 400 });
  }

  try {
    const body = (await req.json()) as {
      status?: string;
      method?: string;
      amount?: number;
      referenceNo?: string;
      proofUrl?: string;
      paidOn?: string;
    };

    const pool = await getPool();

    // First try landlord_payments
    const { rows: cur } = await pool.query<{
      payer_name: string;
      amount: string;
      method: string;
      status: string;
      reference_no: string | null;
      proof_url: string | null;
      paid_on: string | null;
      room_id: string | null;
      tenant_lease_id: string | null;
      entry_source: string | null;
    }>(
      `SELECT payer_name, amount::text, method, status, reference_no, proof_url,
              paid_on::text, room_id, tenant_lease_id, entry_source
       FROM public.landlord_payments
       WHERE owner_user_id = $1::uuid AND id = $2::uuid`,
      [ownerId, id]
    );

    if (cur[0]) {
      // --- Landlord payment update ---
      const c = cur[0];
      if (
        c.entry_source === "deposit_release" ||
        c.entry_source === "advance_withdrawal" ||
        c.entry_source === "deposit_withdrawal"
      ) {
        return NextResponse.json(
          { error: "Balance release and withdrawal transactions cannot be edited." },
          { status: 409 }
        );
      }
      let status = c.status;
      if (
        body.status === "Paid" ||
        body.status === "Pending" ||
        body.status === "Overdue"
      ) {
        status = body.status;
      }
      let method = c.method;
      if (
        body.method === "GCash" ||
        body.method === "Cash" ||
        body.method === "Bank Transfer"
      ) {
        method = body.method;
      }
      const amount =
        body.amount != null ? Math.max(0, Number(body.amount)) : Number(c.amount);
      const referenceNo =
        body.referenceNo !== undefined
          ? body.referenceNo.trim() || null
          : c.reference_no;
      const proofUrl =
        body.proofUrl !== undefined ? body.proofUrl.trim() || null : c.proof_url;
      const paidOn =
        body.paidOn !== undefined
          ? body.paidOn.slice(0, 10) || null
          : c.paid_on?.slice(0, 10) ?? null;

      await pool.query(
        `UPDATE public.landlord_payments SET
          amount = $1,
          method = $2,
          status = $3,
          reference_no = $4,
          proof_url = $5,
          paid_on = $6::date,
          updated_at = now()
         WHERE owner_user_id = $7::uuid AND id = $8::uuid`,
        [amount, method, status, referenceNo, proofUrl, paidOn, ownerId, id]
      );
      if (status === "Paid" && c.room_id) {
        const reservationId = await resolveReservationIdForPaymentContext(pool, {
          tenantLeaseId: c.tenant_lease_id,
          roomId: c.room_id,
        });

        if (reservationId) {
          await applyRecordedPaymentToSchedule(pool, {
            reservationId,
            amount,
            paidOn,
          });
        } else {
          const leaseId =
            c.tenant_lease_id ??
            (await resolveLeaseIdForRoom(pool, ownerId, c.room_id));
          if (leaseId) {
            await applyRecordedPaymentToSchedule(pool, {
              leaseId,
              amount,
              paidOn,
            });
          }
        }
      }
      await landlordLog(pool, ownerId, `Updated payment ${c.payer_name}`);
      return NextResponse.json({ ok: true });
    }

    // --- Fallback: try student_payment_records ---
    const { rows: stuCur } = await pool.query<{
      student_user_id: string;
      amount: string;
      method: string;
      status: "Paid" | "Pending" | "Failed";
      receipt_url: string | null;
      proof_image_url: string | null;
      paid_at: string | null;
      reservation_id: string | null;
      monthly_rent: string | null;
      schedule_month_number: number | null;
      created_at: Date;
      allocation_for_payment_id: string | null;
    }>(
      `SELECT pay.student_user_id, pay.amount::text, pay.method, pay.status,
              pay.receipt_url, pay.proof_image_url, pay.paid_at::text,
              pay.reservation_id, pay.schedule_month_number, pay.created_at,
              pay.allocation_for_payment_id,
              s.monthly_rent::text AS monthly_rent
       FROM public.student_payment_records pay
       JOIN public.student_dorm_reservations s ON s.id = pay.reservation_id
       JOIN public.landlord_rooms r ON r.id = s.room_id
       WHERE r.owner_user_id = $1::uuid AND pay.id = $2::uuid`,
      [ownerId, id]
    );

    if (!stuCur[0]) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }

    const sc = stuCur[0];
    if (sc.allocation_for_payment_id) {
      return NextResponse.json(
        { error: "First-month rent allocation transactions follow their original payment." },
        { status: 409 }
      );
    }
    let stuStatus = sc.status;
    // Map Overdue → Failed for student payments
    if (body.status === "Paid") stuStatus = "Paid";
    else if (body.status === "Pending") stuStatus = "Pending";
    else if (body.status === "Overdue" || body.status === "Failed") stuStatus = "Failed";

    let stuMethod = body.method || sc.method;
    const stuAmount =
      body.amount != null ? Math.max(0, Number(body.amount)) : Number(sc.amount);
    const stuPaidAt =
      body.paidOn !== undefined
        ? body.paidOn.slice(0, 10) || null
        : sc.paid_at?.slice(0, 10) ?? null;
    const paidAtForUpdate =
      stuStatus === "Paid"
        ? stuPaidAt ?? sc.created_at.toISOString().slice(0, 10)
        : stuPaidAt;

    await pool.query(
      `UPDATE public.student_payment_records SET
        amount = $1,
        method = $2,
        status = $3,
        paid_at = $4::timestamptz,
        receipt_url = $5
       WHERE id = $6::uuid`,
      [stuAmount, stuMethod, stuStatus, paidAtForUpdate, sc.receipt_url, id]
    );

    await syncInitialRentAllocation(pool, {
      paymentId: id,
      studentUserId: sc.student_user_id,
      reservationId: sc.reservation_id,
      createdAt: sc.created_at,
      amount: stuAmount,
      monthlyRent: Number(sc.monthly_rent) || 0,
      method: stuMethod,
      status: stuStatus,
      paidAt: paidAtForUpdate,
      receiptUrl: sc.receipt_url,
      proofImageUrl: sc.proof_image_url,
      scheduleMonthNumber: sc.schedule_month_number,
    });

    if (stuStatus === "Paid" && sc.reservation_id) {
      await applyRecordedPaymentToSchedule(pool, {
        reservationId: sc.reservation_id,
        amount: stuAmount,
        paidOn: paidAtForUpdate,
        scheduleMonthNumber: sc.schedule_month_number,
      });
    }

    await landlordLog(pool, ownerId, `Updated payment ${sc.status}`);
    return NextResponse.json({ ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to update";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
