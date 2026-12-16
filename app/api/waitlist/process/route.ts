import { NextResponse } from "next/server";
import { supabaseAdmin } from "../../../../lib/supabase-admin";
import { verifyCronRequest } from "../../../../lib/cron-auth";
import {
  friendlyDateTime,
  loadWaitlistSettings,
  pushWaitlistUpdate,
  sendQueuedOffer,
  timezoneOf,
} from "../../../../lib/waitlist";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Runs every 5 minutes (vercel.json):
//  1. Tidies the list: closes "move me earlier" entries whose appointment
//     has arrived, and entries past their "valid until" date (database
//     function waitlist_housekeeping).
//  2. Texts offers that were held for quiet hours, once quiet hours end.
//  3. Marks offers nobody answered in time as expired and tells staff, so
//     they can offer the spot to the next match.
//  4. Looks at spots that just opened up (cancellations, reschedules) and
//     tells admins when someone on the waitlist could fit.
export async function GET(request: Request) {
  const unauthorized = verifyCronRequest(request);
  if (unauthorized) return unauthorized;

  const summary = { tidied: 0, sent: 0, expired: 0, openings: 0, alerts: 0 };

  try {
    const { data: tidied } = await supabaseAdmin.rpc("waitlist_housekeeping");
    summary.tidied = Number(tidied ?? 0);
  } catch (error) {
    console.error("[waitlist] housekeeping failed:", error);
  }

  // 2. Held offers whose quiet hours are over.
  const { data: queued } = await supabaseAdmin
    .from("waitlist_offers")
    .select("id")
    .eq("status", "queued")
    .lte("send_after", new Date().toISOString())
    .limit(50);

  for (const row of queued ?? []) {
    try {
      const result = await sendQueuedOffer(row.id as string);
      if (result.status === "pending") summary.sent++;
    } catch (error) {
      console.error("[waitlist] queued offer failed:", row.id, error);
    }
  }

  // 3. Offers that ran out without an answer.
  const { data: expired } = await supabaseAdmin
    .from("waitlist_offers")
    .update({ status: "expired" })
    .eq("status", "pending")
    .lt("expires_at", new Date().toISOString())
    .select("id, business_id, entry_id, customer_id, start_at, worker_id");

  for (const offer of expired ?? []) {
    summary.expired++;
    try {
      const [{ data: customer }, settings] = await Promise.all([
        supabaseAdmin.from("customers").select("name").eq("id", offer.customer_id).maybeSingle(),
        loadWaitlistSettings(offer.business_id as string),
      ]);
      const when = friendlyDateTime(new Date(offer.start_at as string), timezoneOf(settings));
      await pushWaitlistUpdate({
        businessId: offer.business_id as string,
        workerId: (offer.worker_id as string | null) ?? null,
        title: "No reply to waitlist offer",
        body: `${customer?.name ?? "The client"} didn't answer in time. The ${when} spot is still open: offer it to the next match.`,
        data: { offerId: offer.id as string, entryId: offer.entry_id as string, outcome: "expired" },
      });
    } catch (error) {
      console.error("[waitlist] expiry push failed:", offer.id, error);
    }
  }

  // 4. New openings.
  const { data: openings } = await supabaseAdmin
    .from("waitlist_openings")
    .select("*")
    .is("processed_at", null)
    .order("created_at", { ascending: true })
    .limit(100);

  // One alert per business per run, however many spots opened.
  const alertsByBusiness = new Map<
    string,
    { spots: { when: string; count: number; workerId: string | null; openingId: string }[] }
  >();

  for (const opening of openings ?? []) {
    summary.openings++;
    let matched = 0;
    try {
      const businessId = opening.business_id as string;
      const settings = await loadWaitlistSettings(businessId);
      const start = new Date(opening.start_at as string);
      const tooSoon =
        start.getTime() - Date.now() < settings.waitlist_min_notice_minutes * 60_000;

      if (settings.waitlist_enabled && !tooSoon) {
        const { data: candidates, error } = await supabaseAdmin.rpc("waitlist_candidates", {
          p_business_id: businessId,
          p_start: opening.start_at,
          p_end: opening.end_at,
          p_worker_id: opening.worker_id,
          p_lat: opening.latitude,
          p_lng: opening.longitude,
        });
        if (error) throw error;
        // Clients already waiting on another offer can't be offered this.
        matched = (candidates ?? []).filter(
          (c: { has_open_offer: boolean }) => !c.has_open_offer
        ).length;

        if (matched > 0) {
          const entry = alertsByBusiness.get(businessId) ?? { spots: [] };
          entry.spots.push({
            when: friendlyDateTime(start, timezoneOf(settings)),
            count: matched,
            workerId: (opening.worker_id as string | null) ?? null,
            openingId: opening.id as string,
          });
          alertsByBusiness.set(businessId, entry);
        }
      }
    } catch (error) {
      console.error("[waitlist] opening check failed:", opening.id, error);
    }

    await supabaseAdmin
      .from("waitlist_openings")
      .update({ processed_at: new Date().toISOString(), matched_count: matched })
      .eq("id", opening.id);
  }

  for (const [businessId, { spots }] of alertsByBusiness) {
    summary.alerts++;
    const first = spots[0];
    const body =
      spots.length === 1
        ? `A ${first.when} spot just opened. ${first.count} waitlist client${first.count === 1 ? "" : "s"} could fit.`
        : `${spots.length} spots just opened (first: ${first.when}). Waitlist clients could fit.`;
    await pushWaitlistUpdate({
      businessId,
      workerId: spots.length === 1 ? first.workerId : null,
      title: "Waitlist match",
      body,
      data: { openingId: first.openingId, outcome: "opening" },
    });
  }

  return NextResponse.json({ ok: true, ...summary });
}
