import { NextResponse } from "next/server";
import {
  API_CACHE_TTL_MS,
  cacheKey,
  getCached,
  invalidateLandlordUser,
  invalidatePublicProperties,
  setCached,
} from "@/lib/api-cache";
import { getPool } from "@/lib/db";
import { ensureLandlordProperty, landlordLog } from "@/lib/landlord-db";
import {
  ensurePaymentDueDatesForReservation,
  fetchMonthlySchedule,
  formatReservationRentStatus,
  reconcileScheduleWithPaidPayments,
} from "@/lib/payment-schedule";
import { requireOwner } from "@/lib/require-owner";
import { fetchStudentUnpaidStaysElsewhere } from "@/lib/student-outstanding-balance";
import {
  ensureLeaseExtensionColumns,
  mapLeaseExtension,
} from "@/lib/lease-extension";

export const dynamic = "force-dynamic";

function period(a: string, b: string) {
  return `${new Date(a).toLocaleDateString("en-US", { month: "short", year: "numeric" })} - ${new Date(b).toLocaleDateString("en-US", { month: "short", year: "numeric" })}`;
}

function legacyRentLabel(status: string): string {
  if (status === "Paid") return "This month: Paid";
  if (status === "Overdue") return "This month: Overdue";
  return "This month: Not Yet Paid";
}

export async function GET() {
  const session = await requireOwner();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const ownerId = session.sub;

  const cacheK = cacheKey(["landlord", ownerId, "reservations"]);
  const hit = getCached<Record<string, unknown>>(cacheK);
  if (hit) {
    return NextResponse.json(hit, { headers: { "X-Cache": "HIT" } });
  }

  try {
    const pool = await getPool();
    await ensureLandlordProperty(pool, ownerId);
    await ensureLeaseExtensionColumns(pool);

    const { rows: manual } = await pool.query<{
      id: string;
      created_at: Date;
      room_id: string | null;
      room_no: string | null;
      guest_name: string;
      lease_start: string;
      lease_end: string;
      status: string;
      payment_method: string | null;
      amount_paid: string;
      reference_no: string | null;
      proof_url: string | null;
      email: string | null;
      contact: string | null;
      property_name: string;
    }>(
      `SELECT r.id, r.created_at, r.room_id, rm.room_no, r.guest_name,
              r.lease_start::text, r.lease_end::text, r.status,
              r.payment_method, r.amount_paid::text, r.reference_no, r.proof_url,
              r.email, r.contact, p.name AS property_name
       FROM public.landlord_reservations r
       JOIN public.landlord_properties p ON p.id = r.property_id
       LEFT JOIN public.landlord_rooms rm ON rm.id = r.room_id
       WHERE r.owner_user_id = $1::uuid`,
      [ownerId]
    );

    const { rows: fromStudents } = await pool.query<{
      id: string;
      created_at: Date;
      room_no: string;
      guest_name: string;
      student_email: string;
      student_user_id: string;
      property_id: string;
      lease_start: string;
      lease_end: string;
      status: string;
      rent_payment_status: string;
      property_name: string;
      notes: string | null;
      lease_extension_status: string | null;
      lease_extension_requested_end: string | null;
      advance_amount: string | null;
      deposit_amount: string | null;
      balance_remaining: string | null;
      next_payment_due_date: string | null;
      move_out_date: string | null;
      student_id: string | null;
      course: string | null;
      rental_type: string;
      beds_reserved: number;
      partner_name: string | null;
      partner_gender: string | null;
      monthly_rent: string;
      father_name: string | null;
      mother_name: string | null;
      student_location: string | null;
      emergency_contact_name: string | null;
      emergency_contact_phone: string | null;
      contact_phone: string | null;
      profile_image_url: string | null;
      gcash_account_name: string | null;
      gcash_phone: string | null;
      gcash_qr_code_url: string | null;
      property_address: string | null;
      property_city: string | null;
      ict_verification_status: string;
    }>(
      `SELECT s.id, s.created_at, r.room_no, stu.full_name AS guest_name, stu.email AS student_email,
              s.student_user_id, p.id AS property_id,
              p.address AS property_address, p.city AS property_city,
              s.lease_start::text, s.lease_end::text, s.status, s.rent_payment_status,
              p.name AS property_name, s.notes,
              s.lease_extension_status, s.lease_extension_requested_end::text,
              s.advance_amount::text, s.deposit_amount::text,
              s.balance_remaining::text, s.next_payment_due_date::text,
              s.move_out_date::text AS move_out_date,
              stu.student_id, stu.course, stu.father_name, stu.mother_name,
              stu.location AS student_location,
              s.rental_type, s.beds_reserved, s.partner_name, s.partner_gender,
              s.monthly_rent::text,
              COALESCE(NULLIF(trim(stu.contact_phone), ''),
                       NULLIF(trim(s.contact_phone), '')) AS contact_phone,
              stu.emergency_contact_name, stu.emergency_contact_phone,
              stu.profile_image_url, stu.gcash_account_name, stu.gcash_phone, stu.gcash_qr_code_url,
              stu.ict_verification_status
       FROM public.student_dorm_reservations s
       JOIN public.landlord_rooms r ON r.id = s.room_id
       JOIN public.landlord_properties p ON p.id = r.property_id
       JOIN public.boarding_house_app_users stu ON stu.id = s.student_user_id
       WHERE r.owner_user_id = $1::uuid
         AND s.status <> 'MoveOut'`,
      [ownerId]
    );

    const manualList = manual.map((r) => ({
      id: r.id,
      source: "manual" as const,
      roomNo: r.room_no ?? "—",
      name: r.guest_name,
      leasePeriod: period(r.lease_start, r.lease_end),
      reservationStatus: r.status as "Confirmed" | "Pending" | "Cancelled",
      dormName: r.property_name,
      email: r.email ?? undefined,
      contact: r.contact ?? undefined,
      rentPaymentStatus: undefined as string | undefined,
      createdAt: r.created_at.toISOString(),
    }));

    const studentList = await Promise.all(
      fromStudents.map(async (s) => {
        let rentPaymentStatus: string | undefined;
        if (s.status === "Confirmed") {
          await ensurePaymentDueDatesForReservation(pool, s.id);
          await reconcileScheduleWithPaidPayments(pool, { reservationId: s.id });
          const schedule = await fetchMonthlySchedule(pool, {
            reservationId: s.id,
          });
          rentPaymentStatus =
            formatReservationRentStatus(schedule) ??
            (s.rent_payment_status === "Pending"
              ? "None"
              : legacyRentLabel(s.rent_payment_status));
        } else {
          rentPaymentStatus = "None";
        }

        const unpaidElsewhere = await fetchStudentUnpaidStaysElsewhere(
          pool,
          s.student_user_id,
          s.property_id
        );

        return {
          id: s.id,
          source: "student" as const,
          roomNo: s.room_no ?? "—",
          name: s.guest_name,
          leasePeriod: period(s.lease_start, s.lease_end),
          reservationStatus: s.status as "Confirmed" | "Pending" | "Cancelled" | "TerminatePending",
          dormName: s.property_name,
          location: [s.property_address, s.property_city]
            .filter((part) => part?.trim())
            .join(", "),
          ictVerificationStatus: s.ict_verification_status,
          moveOutDate: s.move_out_date?.slice(0, 10) ?? "",
          terminateDate: s.move_out_date?.slice(0, 10) ?? "",
          email: s.student_email,
          contact:
            s.contact_phone ?? undefined,
          studentId: s.student_id ?? undefined,
          course: s.course ?? undefined,
          fatherName: s.father_name ?? undefined,
          motherName: s.mother_name ?? undefined,
          studentLocation: s.student_location ?? undefined,
          rentalType: s.rental_type,
          bedsReserved: s.beds_reserved,
          partnerName: s.partner_name ?? undefined,
          partnerGender: s.partner_gender ?? undefined,
          monthlyRent: Number(s.monthly_rent),
          emergencyContactName: s.emergency_contact_name ?? undefined,
          emergencyContactPhone: s.emergency_contact_phone ?? undefined,
          profileImageUrl: s.profile_image_url ?? undefined,
          gcashAccountName: s.gcash_account_name ?? undefined,
          gcashPhone: s.gcash_phone ?? undefined,
          gcashQrCodeUrl: s.gcash_qr_code_url ?? undefined,
          rentPaymentStatus,
          advanceAmount: Number(s.advance_amount ?? 0),
          depositAmount: Number(s.deposit_amount ?? 0),
          balanceRemaining: Number(s.balance_remaining ?? 0),
          nextPaymentDueDate: s.next_payment_due_date?.slice(0, 10) ?? null,
          notes: s.notes ?? undefined,
          hasUnpaidElsewhere: unpaidElsewhere.length > 0,
          unpaidElsewhere: unpaidElsewhere.map((u) => ({
            dormName: u.dormName,
            roomNo: u.roomNo,
            leasePeriod: period(u.leaseStart, u.leaseEnd),
            balanceRemaining: u.balanceRemaining,
            rentPaymentStatus: u.rentPaymentStatus,
          })),
          leaseEndDate: s.lease_end.slice(0, 10),
          leaseExtension: mapLeaseExtension(
            s.lease_extension_status,
            s.lease_extension_requested_end
          ),
          createdAt: s.created_at.toISOString(),
        };
      })
    );

    const list = [...manualList, ...studentList].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    const stats = {
      total: list.length,
      confirmed: list.filter((x) => x.reservationStatus === "Confirmed").length,
      pending: list.filter((x) => x.reservationStatus === "Pending").length,
      cancelled: list.filter((x) => x.reservationStatus === "Cancelled").length,
      unpaidElsewhere: studentList.filter(
        (x) =>
          x.reservationStatus === "Pending" && x.hasUnpaidElsewhere === true
      ).length,
    };

    const payload = { reservations: list, stats };
    setCached(cacheK, payload, API_CACHE_TTL_MS);
    return NextResponse.json(payload, { headers: { "X-Cache": "MISS" } });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load reservations";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const session = await requireOwner();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const ownerId = session.sub;

  try {
    const body = (await req.json()) as {
      guestName?: string;
      roomNo?: string;
      leaseStart?: string;
      leaseEnd?: string;
      email?: string;
      contact?: string;
      status?: string;
      paymentMethod?: string;
      amountPaid?: number;
      referenceNo?: string;
      proofUrl?: string;
    };
    const guestName = (body.guestName ?? "").trim();
    const leaseStart = body.leaseStart;
    const leaseEnd = body.leaseEnd;
    if (!guestName || !leaseStart || !leaseEnd) {
      return NextResponse.json({ error: "Missing required fields." }, { status: 400 });
    }

    const pool = await getPool();
    const propertyId = await ensureLandlordProperty(pool, ownerId);

    let roomId: string | null = null;
    const roomNo = (body.roomNo ?? "").trim();
    if (roomNo) {
      const { rows } = await pool.query<{ id: string }>(
        `SELECT id FROM public.landlord_rooms
         WHERE owner_user_id = $1::uuid AND property_id = $2::uuid AND room_no = $3`,
        [ownerId, propertyId, roomNo]
      );
      roomId = rows[0]?.id ?? null;
    }

    const status =
      body.status === "Confirmed" ||
      body.status === "Pending" ||
      body.status === "Cancelled"
        ? body.status
        : "Pending";

    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO public.landlord_reservations
        (owner_user_id, property_id, room_id, guest_name, email, contact,
         lease_start, lease_end, status, payment_method, amount_paid, reference_no, proof_url)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7::date, $8::date, $9, $10, $11, $12, $13)
       RETURNING id`,
      [
        ownerId,
        propertyId,
        roomId,
        guestName,
        (body.email ?? "").trim() || null,
        (body.contact ?? "").trim() || null,
        leaseStart,
        leaseEnd,
        status,
        (body.paymentMethod ?? "").trim() || null,
        Math.max(0, Number(body.amountPaid) || 0),
        (body.referenceNo ?? "").trim() || null,
        (body.proofUrl ?? "").trim() || null,
      ]
    );

    await landlordLog(
      pool,
      ownerId,
      `Reservation ${status} for ${guestName}`
    );
    invalidateLandlordUser(ownerId);
    return NextResponse.json({ id: rows[0]?.id }, { status: 201 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to create reservation";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
