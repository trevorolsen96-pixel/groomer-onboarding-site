import { NextResponse } from "next/server";
import { supabaseAdmin } from "../../../../lib/supabase-admin";
import { cleanText } from "../../../../lib/sms-reminders";
import { WaitlistError, createOffer } from "../../../../lib/waitlist";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/waitlist/offer -- called from the app when staff tap
// "Offer by text" on a waitlist match. Texts the client the spot (or holds
// it until quiet hours end) and returns what happened.
//
// Body: { businessId, entryId, startAt (ISO), workerId?, vehicleId?,
//         addedDriveMinutes?, overrideWeeklyCap? }
export async function POST(request: Request) {
  try {
    const token = (request.headers.get("authorization") ?? "").replace("Bearer ", "").trim();
    if (!token) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

    const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token);
    if (userError || !userData.user) {
      return NextResponse.json({ error: "Not signed in." }, { status: 401 });
    }

    const body = await request.json();
    const businessId = cleanText(body.businessId);
    const entryId = cleanText(body.entryId);
    const startAt = new Date(cleanText(body.startAt));
    const workerId = cleanText(body.workerId) || null;
    const vehicleId = cleanText(body.vehicleId) || null;
    const addedDriveMinutes = Number.isFinite(Number(body.addedDriveMinutes))
      ? Math.round(Number(body.addedDriveMinutes))
      : null;

    if (!businessId || !entryId || Number.isNaN(startAt.getTime())) {
      return NextResponse.json({ error: "Missing offer details." }, { status: 400 });
    }

    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("business_id, role")
      .eq("id", userData.user.id)
      .maybeSingle();

    if (!profile || profile.business_id !== businessId) {
      return NextResponse.json({ error: "Not authorized." }, { status: 403 });
    }

    // Admins, or staff trusted with scheduling.
    if (profile.role !== "admin") {
      const { data: worker } = await supabaseAdmin
        .from("workers")
        .select("active, can_manage_scheduling_billing")
        .eq("profile_id", userData.user.id)
        .eq("business_id", businessId)
        .maybeSingle();
      if (!worker?.active || !worker.can_manage_scheduling_billing) {
        return NextResponse.json(
          { error: "You don't have permission to send waitlist offers." },
          { status: 403 }
        );
      }
    }

    const result = await createOffer({
      businessId,
      entryId,
      startAt,
      workerId,
      vehicleId,
      addedDriveMinutes,
      overrideWeeklyCap: body.overrideWeeklyCap === true,
      sentBy: userData.user.id,
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof WaitlistError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 400 });
    }
    console.error("Waitlist offer failed:", error);
    return NextResponse.json({ error: "Couldn't send the offer. Please try again." }, { status: 500 });
  }
}
