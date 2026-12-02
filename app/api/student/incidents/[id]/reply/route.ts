import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { requireStudent } from "@/lib/require-student";
import { filterAllowedStoredFileUrls } from "@/lib/upload-url";
import { insertNotification } from "@/lib/notify-user";

export const dynamic = "force-dynamic";

type Ctx = { params: { id: string } };

export async function POST(req: Request, context: Ctx) {
  const session = await requireStudent();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const incidentId = context.params.id;
  if (!incidentId || !/^[0-9a-f-]{36}$/i.test(incidentId)) {
    return NextResponse.json({ error: "Invalid incident id." }, { status: 400 });
  }

  try {
    const body = (await req.json()) as {
      tenantReply?: string;
      imageUrls?: unknown;
    };
    const message = (body.tenantReply ?? "").trim();
    const imageUrls = filterAllowedStoredFileUrls(body.imageUrls);
    if (!message && imageUrls.length === 0) {
      return NextResponse.json(
        { error: "Enter a reply or attach an image." },
        { status: 400 }
      );
    }

    const pool = await getPool();
    const client = await pool.connect();
    let report: {
      owner_user_id: string;
      title: string;
    };
    let savedMessage: {
      id: string;
      created_at: Date;
    };

    try {
      await client.query("BEGIN");
      const { rows } = await client.query<{
        owner_user_id: string;
        title: string;
        status: string;
      }>(
        `SELECT owner_user_id, title, status
         FROM public.dorm_incident_reports
         WHERE id = $1::uuid AND reporter_user_id = $2::uuid
         FOR UPDATE`,
        [incidentId, session.sub]
      );
      if (!rows[0]) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Incident not found." }, { status: 404 });
      }
      if (rows[0].status === "Resolved") {
        await client.query("ROLLBACK");
        return NextResponse.json(
          { error: "This incident is resolved and can no longer receive replies." },
          { status: 409 }
        );
      }
      report = rows[0];

      const { rows: inserted } = await client.query<{
        id: string;
        created_at: Date;
      }>(
        `INSERT INTO public.dorm_incident_report_messages
           (incident_report_id, sender_user_id, sender_role, message, image_urls)
         VALUES ($1::uuid, $2::uuid, 'Student', $3, $4::jsonb)
         RETURNING id, created_at`,
        [incidentId, session.sub, message, JSON.stringify(imageUrls)]
      );
      savedMessage = inserted[0];
      await client.query(
        `UPDATE public.dorm_incident_reports
         SET updated_at = now()
         WHERE id = $1::uuid`,
        [incidentId]
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }

    try {
      await insertNotification(
        pool,
        report.owner_user_id,
        "Tenant replied to an incident",
        `A tenant sent a new reply on “${report.title}”.`,
        "incident"
      );
    } catch (e) {
      console.error("[student-incident] Failed to notify landlord:", e);
    }

    return NextResponse.json({
      success: true,
      message: {
        id: savedMessage.id,
        senderRole: "Student",
        message,
        imageUrls,
        createdAt: new Date(savedMessage.created_at).toISOString(),
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to post reply";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
