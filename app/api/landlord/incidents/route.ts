import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { requireOwner } from "@/lib/require-owner";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await requireOwner();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const ownerId = session.sub;

  try {
    const pool = await getPool();
    const { rows } = await pool.query<{
      id: string;
      title: string;
      description: string;
      status: string;
      image_urls: unknown;
      created_at: Date;
      room_no: string | null;
      property_name: string | null;
      reporter_name: string;
      landlord_reply: string | null;
      landlord_replied_at: Date | null;
      tenant_reply: string | null;
      tenant_replied_at: Date | null;
      messages: unknown;
    }>(
      `SELECT r.id, r.title, r.description, r.status, r.image_urls, r.created_at,
              r.landlord_reply, r.landlord_replied_at, r.tenant_reply, r.tenant_replied_at,
              COALESCE((
                SELECT jsonb_agg(
                  jsonb_build_object(
                    'id', m.id,
                    'senderRole', m.sender_role,
                    'message', m.message,
                    'imageUrls', m.image_urls,
                    'createdAt', m.created_at
                  ) ORDER BY m.created_at, m.id
                )
                FROM public.dorm_incident_report_messages m
                WHERE m.incident_report_id = r.id
              ), '[]'::jsonb) AS messages,
              lr.room_no, p.name AS property_name, rep.full_name AS reporter_name
       FROM public.dorm_incident_reports r
       LEFT JOIN public.landlord_rooms lr ON lr.id = r.room_id
       LEFT JOIN public.landlord_properties p ON p.id = r.property_id
       JOIN public.boarding_house_app_users rep ON rep.id = r.reporter_user_id
       WHERE r.owner_user_id = $1::uuid
       ORDER BY r.created_at DESC`,
      [ownerId]
    );
    return NextResponse.json({
      reports: rows.map((x) => ({
        id: x.id,
        title: x.title,
        description: x.description,
        status: x.status,
        imageUrls: Array.isArray(x.image_urls)
          ? (x.image_urls as string[])
          : [],
        createdAt: new Date(x.created_at).toISOString(),
        roomNo: x.room_no,
        propertyName: x.property_name,
        reporterName: x.reporter_name,
        landlordReply: x.landlord_reply,
        landlordRepliedAt: x.landlord_replied_at
          ? new Date(x.landlord_replied_at).toISOString()
          : null,
        tenantReply: x.tenant_reply,
        tenantRepliedAt: x.tenant_replied_at
          ? new Date(x.tenant_replied_at).toISOString()
          : null,
        messages: Array.isArray(x.messages) ? x.messages : [],
      })),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to load reports";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
