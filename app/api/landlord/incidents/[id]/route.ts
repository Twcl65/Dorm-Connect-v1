import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { requireOwner } from "@/lib/require-owner";
import { insertNotification } from "@/lib/notify-user";
import { filterAllowedStoredFileUrls } from "@/lib/upload-url";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: { id: string } }
) {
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
      reply?: string;
      imageUrls?: unknown;
    };
    const status =
      body.status === "Open" ||
      body.status === "Acknowledged" ||
      body.status === "Resolved"
        ? body.status
        : null;
    const reply = typeof body.reply === "string" ? body.reply.trim() : "";
    const imageUrls = filterAllowedStoredFileUrls(body.imageUrls);
    const hasReply = !!reply || imageUrls.length > 0;

    if (status && hasReply) {
      return NextResponse.json(
        { error: "Update the status or send a reply separately." },
        { status: 400 }
      );
    }
    if (!status && !hasReply) {
      return NextResponse.json(
        { error: "Provide status and/or reply." },
        { status: 400 }
      );
    }

    const pool = await getPool();

    if (hasReply) {
      const client = await pool.connect();
      let report: {
        reporter_user_id: string;
        title: string;
      };
      let savedMessage: { id: string; created_at: Date };

      try {
        await client.query("BEGIN");
        const { rows } = await client.query<{
          reporter_user_id: string;
          title: string;
          status: string;
        }>(
          `SELECT reporter_user_id, title, status
           FROM public.dorm_incident_reports
           WHERE id = $1::uuid AND owner_user_id = $2::uuid
           FOR UPDATE`,
          [id, ownerId]
        );
        if (!rows[0]) {
          await client.query("ROLLBACK");
          return NextResponse.json({ error: "Report not found." }, { status: 404 });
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
           VALUES ($1::uuid, $2::uuid, 'Landlord', $3, $4::jsonb)
           RETURNING id, created_at`,
          [id, ownerId, reply, JSON.stringify(imageUrls)]
        );
        savedMessage = inserted[0];
        await client.query(
          `UPDATE public.dorm_incident_reports
           SET status = CASE WHEN status = 'Open' THEN 'Acknowledged' ELSE status END,
               updated_at = now()
           WHERE id = $1::uuid`,
          [id]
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
          report.reporter_user_id,
          "Landlord replied to your incident",
          `Your report “${report.title}” has a new reply from the landlord.`,
          "incident"
        );
      } catch (e) {
        console.error("[landlord-incident] Failed to notify tenant:", e);
      }

      return NextResponse.json({
        ok: true,
        message: {
          id: savedMessage.id,
          senderRole: "Landlord",
          message: reply,
          imageUrls,
          createdAt: new Date(savedMessage.created_at).toISOString(),
        },
      });
    }

    if (!status) {
      return NextResponse.json({ error: "Invalid status." }, { status: 400 });
    }

    const { rows } = await pool.query<{ id: string }>(
      `UPDATE public.dorm_incident_reports
       SET status = $1, updated_at = now()
       WHERE id = $2::uuid AND owner_user_id = $3::uuid
         AND (status <> 'Resolved' OR $1 = 'Resolved')
       RETURNING id`,
      [status, id, ownerId]
    );
    if (!rows[0]) {
      const { rows: existing } = await pool.query<{ status: string }>(
        `SELECT status FROM public.dorm_incident_reports
         WHERE id = $1::uuid AND owner_user_id = $2::uuid`,
        [id, ownerId]
      );
      if (!existing[0]) {
        return NextResponse.json({ error: "Report not found." }, { status: 404 });
      }
      return NextResponse.json(
        { error: "A resolved incident cannot be reopened." },
        { status: 409 }
      );
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to update";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
