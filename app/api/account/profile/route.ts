import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { getSession } from "@/lib/require-session";
import { setSessionCookieOnResponse } from "@/lib/auth-cookie";
import { isAllowedStoredFileUrl } from "@/lib/upload-url";

export const dynamic = "force-dynamic";

const ALLOWED_ROLES = new Set([
  "Student",
  "Landlord",
  "Staff",
  "ICT Admin",
  "OSA/SAS Admin",
]);

function isSafeProfileImageUrl(v: string): boolean {
  const s = v.trim();
  if (!s) return true;
  return isAllowedStoredFileUrl(s);
}

export async function GET() {
  const session = await getSession();
  if (!session || !ALLOWED_ROLES.has(session.role)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const pool = await getPool();
    const { rows: urows } = await pool.query<{
      full_name: string;
      email: string;
      role: string;
      student_id: string | null;
      father_name: string | null;
      mother_name: string | null;
      location: string | null;
      contact_phone: string | null;
      emergency_contact_name: string | null;
      emergency_contact_phone: string | null;
      profile_image_url: string | null;
      gcash_account_name: string | null;
      gcash_phone: string | null;
      gcash_qr_code_url: string | null;
    }>(
      `SELECT full_name, email, role, student_id, father_name, mother_name,
              location, contact_phone, emergency_contact_name,
              emergency_contact_phone, profile_image_url,
              gcash_account_name, gcash_phone, gcash_qr_code_url
       FROM public.boarding_house_app_users
       WHERE id = $1::uuid`,
      [session.sub]
    );
    const u = urows[0];
    if (!u) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    let latestAccreditation: {
      id: string;
      dormName: string;
      address: string;
      status: string;
      submittedAt: string;
      documentsCount: number;
      formData: unknown;
    } | null = null;

    if (u.role === "Landlord") {
      const { rows: arows } = await pool.query<{
        id: string;
        dorm_name: string;
        address: string;
        status: string;
        submitted_at: Date;
        documents_count: number;
        form_data: unknown;
      }>(
        `SELECT id, dorm_name, address, status, submitted_at, documents_count, form_data
         FROM public.landlord_accreditation_requests
         WHERE owner_user_id = $1::uuid
         ORDER BY submitted_at DESC
         LIMIT 1`,
        [session.sub]
      );
      const a = arows[0];
      if (a) {
        latestAccreditation = {
          id: a.id,
          dormName: a.dorm_name,
          address: a.address,
          status: a.status,
          submittedAt: new Date(a.submitted_at).toISOString().slice(0, 10),
          documentsCount: a.documents_count,
          formData: a.form_data,
        };
      }
    }

    return NextResponse.json({
      profile: {
        fullName: u.full_name,
        email: u.email,
        role: u.role,
        studentId: u.student_id?.trim() ? u.student_id.trim() : null,
        fatherName: u.father_name?.trim() || null,
        motherName: u.mother_name?.trim() || null,
        location: u.location?.trim() || null,
        contactPhone: u.contact_phone?.trim() || null,
        emergencyContactName: u.emergency_contact_name?.trim() || null,
        emergencyContactPhone: u.emergency_contact_phone?.trim() || null,
        profileImageUrl: u.profile_image_url?.trim() || null,
        gcashAccountName: u.gcash_account_name?.trim() || null,
        gcashPhone: u.gcash_phone?.trim() || null,
        gcashQrCodeUrl: u.gcash_qr_code_url?.trim() || null,
        latestAccreditation,
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load profile";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  const session = await getSession();
  if (!session || !ALLOWED_ROLES.has(session.role)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      fullName?: string;
      studentId?: string | null;
      fatherName?: string | null;
      motherName?: string | null;
      location?: string | null;
      contactPhone?: string | null;
      emergencyContactName?: string | null;
      emergencyContactPhone?: string | null;
      profileImageUrl?: string | null;
      gcashAccountName?: string | null;
      gcashPhone?: string | null;
      gcashQrCodeUrl?: string | null;
    };

    const pool = await getPool();
    const { rows: cur } = await pool.query<{
      full_name: string;
      email: string;
      role: string;
    }>(
      `SELECT full_name, email, role FROM public.boarding_house_app_users WHERE id = $1::uuid`,
      [session.sub]
    );
    const row = cur[0];
    if (!row) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    let nextName = row.full_name;
    let nextStudentId: string | null | undefined;
    let nextFatherName: string | null | undefined;
    let nextMotherName: string | null | undefined;
    let nextLocation: string | null | undefined;
    let nextContactPhone: string | null | undefined;
    let nextEmergencyName: string | null | undefined;
    let nextEmergencyPhone: string | null | undefined;
    let nextAvatar: string | null | undefined;
    let nextGcashName: string | null | undefined;
    let nextGcashPhone: string | null | undefined;
    let nextGcashQr: string | null | undefined;

    if (body.fullName !== undefined) {
      const fn = body.fullName.trim();
      if (fn.length < 1 || fn.length > 200) {
        return NextResponse.json(
          { error: "Display name must be between 1 and 200 characters." },
          { status: 400 }
        );
      }
      nextName = fn;
    }

    if (body.studentId !== undefined) {
      if (row.role !== "Student") {
        return NextResponse.json(
          { error: "School ID can only be updated for student accounts." },
          { status: 400 }
        );
      }
      const sid = body.studentId === null ? "" : String(body.studentId).trim();
      if (sid.length > 64) {
        return NextResponse.json(
          { error: "School ID is too long (max 64 characters)." },
          { status: 400 }
        );
      }
      if (sid) {
        const { rows: clash } = await pool.query<{ id: string }>(
          `SELECT id FROM public.boarding_house_app_users
           WHERE student_id IS NOT NULL AND lower(trim(student_id)) = lower(trim($1))
             AND id <> $2::uuid
           LIMIT 1`,
          [sid, session.sub]
        );
        if (clash[0]) {
          return NextResponse.json(
            { error: "That school ID is already linked to another account." },
            { status: 409 }
          );
        }
      }
      nextStudentId = sid || null;
    }

    for (const [field, label, maxLength] of [
      ["fatherName", "Father name", 200],
      ["motherName", "Mother name", 200],
      ["location", "Current address", 300],
      ["contactPhone", "Contact phone", 32],
      ["emergencyContactName", "Emergency contact name", 200],
      ["emergencyContactPhone", "Emergency contact phone", 32],
    ] as const) {
      if (body[field] === undefined) continue;
      if (row.role !== "Student") {
        return NextResponse.json(
          { error: "Student details can only be updated for student accounts." },
          { status: 400 }
        );
      }
      const value = body[field] === null ? "" : String(body[field]).trim();
      if (value.length > maxLength) {
        return NextResponse.json(
          { error: `${label} is too long (max ${maxLength} characters).` },
          { status: 400 }
        );
      }
      if (field === "fatherName") nextFatherName = value || null;
      else if (field === "motherName") nextMotherName = value || null;
      else if (field === "location") nextLocation = value || null;
      else if (field === "contactPhone") nextContactPhone = value || null;
      else if (field === "emergencyContactName")
        nextEmergencyName = value || null;
      else nextEmergencyPhone = value || null;
    }

    if (body.profileImageUrl !== undefined) {
      const raw =
        body.profileImageUrl === null || body.profileImageUrl === ""
          ? ""
          : String(body.profileImageUrl).trim();
      if (raw && !isSafeProfileImageUrl(raw)) {
        return NextResponse.json(
          { error: "Invalid profile image URL." },
          { status: 400 }
        );
      }
      nextAvatar = raw || null;
    }

    if (
      body.gcashAccountName !== undefined ||
      body.gcashPhone !== undefined ||
      body.gcashQrCodeUrl !== undefined
    ) {
      if (row.role !== "Landlord") {
        return NextResponse.json(
          { error: "GCash settings can only be updated by dorm owners." },
          { status: 400 }
        );
      }
    }

    if (body.gcashAccountName !== undefined) {
      const name =
        body.gcashAccountName === null || body.gcashAccountName === ""
          ? ""
          : String(body.gcashAccountName).trim();
      if (name.length > 200) {
        return NextResponse.json(
          { error: "GCash account name is too long (max 200 characters)." },
          { status: 400 }
        );
      }
      nextGcashName = name || null;
    }

    if (body.gcashPhone !== undefined) {
      const ph =
        body.gcashPhone === null || body.gcashPhone === ""
          ? ""
          : String(body.gcashPhone).trim();
      if (ph.length > 32) {
        return NextResponse.json(
          { error: "GCash phone number is too long (max 32 characters)." },
          { status: 400 }
        );
      }
      nextGcashPhone = ph || null;
    }

    if (body.gcashQrCodeUrl !== undefined) {
      const raw =
        body.gcashQrCodeUrl === null || body.gcashQrCodeUrl === ""
          ? ""
          : String(body.gcashQrCodeUrl).trim();
      if (raw && !isSafeProfileImageUrl(raw)) {
        return NextResponse.json(
          { error: "Invalid GCash QR code image URL." },
          { status: 400 }
        );
      }
      nextGcashQr = raw || null;
    }

    const updates: string[] = [];
    const vals: unknown[] = [];
    let i = 1;

    if (body.fullName !== undefined) {
      updates.push(`full_name = $${i++}`);
      vals.push(nextName);
    }
    if (nextStudentId !== undefined) {
      updates.push(`student_id = $${i++}`);
      vals.push(nextStudentId);
    }
    if (nextFatherName !== undefined) {
      updates.push(`father_name = $${i++}`);
      vals.push(nextFatherName);
    }
    if (nextMotherName !== undefined) {
      updates.push(`mother_name = $${i++}`);
      vals.push(nextMotherName);
    }
    if (nextLocation !== undefined) {
      updates.push(`location = $${i++}`);
      vals.push(nextLocation);
    }
    if (nextContactPhone !== undefined) {
      updates.push(`contact_phone = $${i++}`);
      vals.push(nextContactPhone);
    }
    if (nextEmergencyName !== undefined) {
      updates.push(`emergency_contact_name = $${i++}`);
      vals.push(nextEmergencyName);
    }
    if (nextEmergencyPhone !== undefined) {
      updates.push(`emergency_contact_phone = $${i++}`);
      vals.push(nextEmergencyPhone);
    }
    if (nextAvatar !== undefined) {
      updates.push(`profile_image_url = $${i++}`);
      vals.push(nextAvatar);
    }
    if (nextGcashName !== undefined) {
      updates.push(`gcash_account_name = $${i++}`);
      vals.push(nextGcashName);
    }
    if (nextGcashPhone !== undefined) {
      updates.push(`gcash_phone = $${i++}`);
      vals.push(nextGcashPhone);
    }
    if (nextGcashQr !== undefined) {
      updates.push(`gcash_qr_code_url = $${i++}`);
      vals.push(nextGcashQr);
    }

    if (updates.length === 0) {
      return NextResponse.json({ error: "No changes provided." }, { status: 400 });
    }

    vals.push(session.sub);
    const { rows: updatedRows } = await pool.query<{
      full_name: string;
      contact_phone: string | null;
      emergency_contact_name: string | null;
      emergency_contact_phone: string | null;
    }>(
      `UPDATE public.boarding_house_app_users
       SET ${updates.join(", ")}, updated_at = now()
       WHERE id = $${i}::uuid
       RETURNING full_name, contact_phone, emergency_contact_name,
                 emergency_contact_phone`,
      vals
    );

    const updated = updatedRows[0];
    if (!updated) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    const res = NextResponse.json({
      ok: true,
      fullName: updated.full_name,
      profile: {
        contactPhone: updated.contact_phone,
        emergencyContactName: updated.emergency_contact_name,
        emergencyContactPhone: updated.emergency_contact_phone,
      },
    });
    if (body.fullName !== undefined && nextName !== session.name) {
      await setSessionCookieOnResponse(res, {
        sub: session.sub,
        email: row.email,
        name: nextName,
        role: session.role,
      });
    }
    return res;
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to update profile";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
