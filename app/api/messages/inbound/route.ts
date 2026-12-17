import { NextResponse } from "next/server";
import { supabaseAdmin } from "../../../../lib/supabase-admin";
import { verifyTelnyxSignature } from "../../../../lib/telnyx-webhook";
import {
  resolveAdminProfileIds,
  sendPushToBusinessAsync,
  sendPushToProfilesAsync,
} from "../../../../lib/push-notification";
import { readReplyIntent, type ReplyIntent } from "../../../../lib/reply-intent";
import {
  handleWaitlistReply,
  pushWaitlistUpdate,
  sendClientText,
} from "../../../../lib/waitlist";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ATTACHMENT_BUCKET = "message-attachments";

function cleanText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

type TelnyxMedia = { url?: string; content_type?: string };

function extensionForContentType(contentType: string) {
  if (contentType.includes("png")) return "png";
  if (contentType.includes("webp")) return "webp";
  if (contentType.includes("heic")) return "heic";
  if (contentType.includes("gif")) return "gif";
  return "jpg";
}

// Telnyx hosts inbound MMS media at a temporary URL that isn't guaranteed to
// stay available indefinitely, so we pull it down immediately and re-host it
// in our own private bucket — the same one and same attachment_path column
// outbound photos already use, which is why no Flutter changes are needed
// to display these: the existing _MessageBubble attachment rendering just
// works for inbound rows too.
async function downloadAndStoreInboundMedia({
  businessId,
  conversationId,
  media,
}: {
  businessId: string;
  conversationId: string;
  media: TelnyxMedia[];
}): Promise<string | null> {
  const first = media.find((item) => (item?.url ?? "").trim().length > 0);
  if (!first?.url) return null;

  try {
    const res = await fetch(first.url);
    if (!res.ok) return null;

    const bytes = Buffer.from(await res.arrayBuffer());
    const contentType =
      first.content_type || res.headers.get("content-type") || "image/jpeg";
    const ext = extensionForContentType(contentType);
    const path = `${businessId}/${conversationId}/${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}.${ext}`;

    const { error } = await supabaseAdmin.storage
      .from(ATTACHMENT_BUCKET)
      .upload(path, bytes, { contentType, upsert: false });

    if (error) {
      console.error("Failed to store inbound MMS media:", error.message);
      return null;
    }

    return path;
  } catch (error) {
    console.error("Failed to download inbound MMS media:", error);
    return null;
  }
}

function normalizePhone(value: string) {
  const digits = value.replace(/\D/g, "");

  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  if (value.startsWith("+")) return value.replace(/[^\d+]/g, "");

  return value;
}

// A readable label for a message thread whose phone number doesn't match
// any customer -- e.g. "+19513731684" becomes "(951) 373-1684". Falls
// back to the raw value for anything unexpected (non-US numbers, etc)
// rather than throwing.
function formatPhoneForDisplay(e164: string) {
  const digits = e164.replace(/\D/g, "");
  const tenDigit = digits.length === 11 && digits.startsWith("1")
    ? digits.slice(1)
    : digits;

  if (tenDigit.length !== 10) return e164;

  return `(${tenDigit.slice(0, 3)}) ${tenDigit.slice(3, 6)}-${tenDigit.slice(6)}`;
}

// Builds the list of profiles who should be pushed for a new inbound
// message: every admin in the business, plus whichever staff member(s)
// actually have a non-cancelled appointment (past or future) with this
// specific client -- same rule staff_can_message_customer() enforces for
// sending. Returns [] (not the whole business) when nothing resolves,
// e.g. an unmatched phone number with no customer.
async function resolveMessagePushProfileIds({
  businessId,
  customerId,
}: {
  businessId: string;
  customerId: string | null;
}): Promise<string[]> {
  const profileIds = await resolveAdminProfileIds(businessId);

  if (!customerId) return profileIds;

  const { data: sharedAppointments } = await supabaseAdmin
    .from("appointments")
    .select("worker_id")
    .eq("business_id", businessId)
    .eq("customer_id", customerId)
    .neq("status", "cancelled")
    .not("worker_id", "is", null);

  const workerIds = Array.from(
    new Set((sharedAppointments ?? []).map((a) => a.worker_id as string))
  );

  if (workerIds.length === 0) return profileIds;

  const { data: workers } = await supabaseAdmin
    .from("workers")
    .select("profile_id")
    .eq("business_id", businessId)
    .eq("active", true)
    .eq("can_message_clients", true)
    .not("profile_id", "is", null)
    .in("id", workerIds);

  for (const worker of workers ?? []) {
    if (worker.profile_id) profileIds.push(worker.profile_id as string);
  }

  return profileIds;
}

// Same idea as resolveMessagePushProfileIds, but for appointment status
// pushes: admins + whichever single worker this appointment is actually
// assigned to (if any). A staff member with nothing to do with this
// appointment shouldn't be buzzed every time some other groomer's booking
// gets confirmed or cancelled.
async function resolveAppointmentPushProfileIds({
  businessId,
  workerId,
}: {
  businessId: string;
  workerId: string | null;
}): Promise<string[]> {
  const profileIds = await resolveAdminProfileIds(businessId);

  if (!workerId) return profileIds;

  const { data: worker } = await supabaseAdmin
    .from("workers")
    .select("profile_id")
    .eq("id", workerId)
    .eq("business_id", businessId)
    .eq("active", true)
    .maybeSingle();

  if (worker?.profile_id) profileIds.push(worker.profile_id as string);

  return profileIds;
}

type ConfirmationResult = {
  kind: "confirm" | "cancel";
  appointmentId: string;
  profileIds: string[];
};

// Confirms or cancels the client's next pending appointment when their
// reply says so (see lib/reply-intent.ts). Sends no push itself: the
// caller sends exactly one alert per inbound text, so a "YES" doesn't
// also buzz as a new message.
async function updateLatestAppointmentConfirmation({
  businessId,
  customerId,
  intent,
  body,
}: {
  businessId: string;
  customerId: string;
  intent: ReplyIntent;
  body: string;
}): Promise<ConfirmationResult | null> {
  if (!intent.kind) return null;
  const isYes = intent.kind === "confirm";

  const now = new Date().toISOString();

  const { data: appointments } = await supabaseAdmin
    .from("appointments")
    .select("id, scheduled_at, worker_id")
    .eq("business_id", businessId)
    .eq("customer_id", customerId)
    .eq("confirmation_status", "pending")
    .gte("scheduled_at", now)
    .order("scheduled_at", { ascending: true })
    .limit(1);

  const appointment = appointments?.[0];
  if (!appointment?.id) return null;

  const appointmentPushProfileIds = await resolveAppointmentPushProfileIds({
    businessId,
    workerId: (appointment as { worker_id?: string | null }).worker_id ?? null,
  });

  if (isYes) {
    // Client confirmed — mark confirmed
    await supabaseAdmin
      .from("appointments")
      .update({
        confirmation_status: "confirmed",
        confirmation_responded_at: now,
      })
      .eq("id", appointment.id)
      .eq("business_id", businessId);

    await supabaseAdmin.from("sms_events").insert({
      business_id: businessId,
      customer_id: customerId,
      appointment_id: appointment.id,
      direction: "inbound",
      event_type: "appointment_confirmed",
      message_body: body,
      created_at: now,
    });

  } else {
    // Client cancelled — cancel the appointment and remove pending reminders
    await supabaseAdmin
      .from("appointments")
      .update({
        status: "cancelled",
        confirmation_status: "declined",
        confirmation_responded_at: now,
      })
      .eq("id", appointment.id)
      .eq("business_id", businessId);

    // Remove any pending reminder texts for this appointment
    await supabaseAdmin
      .from("sms_outbound_queue")
      .delete()
      .eq("business_id", businessId)
      .eq("appointment_id", appointment.id)
      .eq("status", "pending");

    await supabaseAdmin.from("sms_events").insert({
      business_id: businessId,
      customer_id: customerId,
      appointment_id: appointment.id,
      direction: "inbound",
      event_type: "appointment_cancelled_by_client",
      message_body: body,
      created_at: now,
    });

  }

  return {
    kind: intent.kind,
    appointmentId: appointment.id as string,
    profileIds: appointmentPushProfileIds,
  };
}

// Pushes to the given profiles, or the whole business when none resolved
// (the same fallback every inbound push here has always used).
async function pushTo({
  businessId,
  profileIds,
  title,
  body,
  data,
}: {
  businessId: string;
  profileIds: string[];
  title: string;
  body: string;
  data: Record<string, string>;
}) {
  if (profileIds.length) {
    await sendPushToProfilesAsync({ businessId, profileIds, title, body, data });
  } else {
    await sendPushToBusinessAsync({ businessId, title, body, data });
  }
}

function shorten(text: string, max = 120) {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

export async function GET() {
  return NextResponse.json({ ok: true });
}

export async function POST(request: Request) {
  // Hoisted so the outer catch below can log a diagnostic sms_events row
  // with whatever was actually resolved before something threw --
  // previously an unexpected exception anywhere in this handler was only
  // ever visible in Vercel's function logs (console.error), with zero
  // trace left in the database. That made a real incident undiagnosable
  // after the fact: a message came in, something failed silently, and
  // there was no queryable evidence it had even been attempted.
  let diagBusinessId: string | undefined;
  let diagFromPhone = "";
  let diagToPhone = "";
  let diagBody = "";

  try {
    const rawBody = await request.text();

    const signatureResult = verifyTelnyxSignature({
      rawBody,
      signatureHeader: request.headers.get("telnyx-signature-ed25519"),
      timestampHeader: request.headers.get("telnyx-timestamp"),
    });

    // Unconditional, best-effort raw hit log -- written before ANY
    // matching/parsing/business logic that could fail, so there's always
    // a queryable record that Telnyx actually called this webhook and
    // what it sent, independent of whether the rest of this handler
    // succeeds. Parsed loosely here (not the stricter parse below) just
    // for this log entry, since we want this to survive even a malformed
    // payload.
    try {
      const rawPayload = JSON.parse(rawBody)?.data?.payload;
      await supabaseAdmin.from("telnyx_webhook_log").insert({
        route: "sms_inbound",
        from_phone: rawPayload?.from?.phone_number ?? null,
        to_phone: rawPayload?.to?.[0]?.phone_number ?? null,
        body: rawPayload?.text ?? null,
        signature_result: signatureResult,
        raw_headers: Object.fromEntries(request.headers.entries()),
      });
    } catch (logError) {
      console.error("[messages/inbound] raw webhook log failed:", logError);
    }

    // Now enforced. This used to fail open on "invalid" because the
    // verification logic hadn't been exercised against real Telnyx traffic
    // yet -- confirmed working 2026-08-17 against a live signed request
    // (telnyx_webhook_log shows a real inbound text verifying correctly),
    // so an unsigned/forged POST here (e.g. someone spoofing a "cancel"
    // reply for a customer they don't control) is now rejected instead of
    // processed. Still doesn't reject "unconfigured" -- an environment
    // that genuinely has no key set (a preview deploy, say) should keep
    // working rather than silently break inbound messaging.
    if (signatureResult === "invalid") {
      console.error(
        "[messages/inbound] Telnyx signature check failed -- rejecting."
      );
      return NextResponse.json({ ok: true });
    }

    const json = JSON.parse(rawBody);

    const payload = json?.data?.payload;

    const fromPhone = normalizePhone(
      cleanText(payload?.from?.phone_number ?? "")
    );
    const toPhone = normalizePhone(
      cleanText(payload?.to?.[0]?.phone_number ?? "")
    );
    const body = cleanText(payload?.text ?? "");
    const media: TelnyxMedia[] = Array.isArray(payload?.media)
      ? payload.media
      : [];
    // Telnyx's own message id -- stable across webhook retries of the
    // same delivery, used below to make sure a retry (now that we
    // actually return non-200 on a real failure, see the outer catch)
    // can't create a duplicate message_items row.
    const providerMessageId = cleanText(payload?.id ?? "") || null;

    diagFromPhone = fromPhone;
    diagToPhone = toPhone;
    diagBody = body;

    if (!fromPhone || !toPhone || (!body && media.length === 0)) {
      return NextResponse.json({ ok: true });
    }

    const { data: smsSetup } = await supabaseAdmin
      .from("business_sms_setup")
      .select("business_id, phone_number, status")
      .eq("phone_number", toPhone)
      .in("status", ["active", "approved"])
      .maybeSingle();

    if (!smsSetup?.business_id) {
      return NextResponse.json({ ok: true });
    }

    const businessId = smsSetup.business_id;
    diagBusinessId = businessId;
    const now = new Date().toISOString();

    if (providerMessageId) {
      const { data: alreadyProcessed } = await supabaseAdmin
        .from("message_items")
        .select("id")
        .eq("business_id", businessId)
        .eq("provider_message_id", providerMessageId)
        .maybeSingle();

      if (alreadyProcessed) {
        return NextResponse.json({ ok: true, duplicate: true });
      }
    }

    const { data: customers } = await supabaseAdmin
      .from("customers")
      .select(
        "id, name, phone, secondary_contact_name, secondary_contact_phone, image_url"
      )
      .eq("business_id", businessId);

    // A phone number matching MORE than one customer record isn't rare --
    // it happens any time a household shares a number (one person's own
    // phone is also registered as someone else's secondary contact,
    // roommates, family, etc). Collect every match instead of taking the
    // first one blindly.
    const matches = (customers ?? []).filter((item) => {
      return (
        normalizePhone(item.phone ?? "") === fromPhone ||
        normalizePhone(item.secondary_contact_phone ?? "") === fromPhone
      );
    });

    let customer: (typeof matches)[number] | null =
      matches.length > 0 ? matches[0] : null;

    // A phone number that doesn't match any existing customer no longer
    // auto-creates one -- wrong numbers, spam, and one-off inquiries were
    // permanently cluttering the real Clients list. `customer` just stays
    // null; the thread still gets created below, labeled by phone number
    // only, and nothing lands in Clients unless the business explicitly
    // saves this person as a client later.

    // A secondary contact texting in gets routed to their own thread,
    // separate from the primary contact's — matched by which phone number
    // this message actually came from. Only meaningful when we actually
    // matched a real customer record -- an unrecognized number has no
    // primary/secondary concept, it's just its own thread.
    const contactTypeForMatch = (
      item: NonNullable<typeof customer>
    ): "primary" | "secondary" =>
      normalizePhone(item.secondary_contact_phone ?? "") === fromPhone &&
      normalizePhone(item.phone ?? "") !== fromPhone
        ? "secondary"
        : "primary";

    let contactType: "primary" | "secondary" = customer
      ? contactTypeForMatch(customer)
      : "primary";

    if (matches.length > 1) {
      // Genuinely ambiguous -- this exact number matches more than one
      // customer record in this business. Picking the "first" one
      // arbitrarily is what caused a real incident: a client's real
      // appointment-confirmation "NO" reply got filed under a completely
      // unrelated customer's thread and never cancelled the actual
      // appointment, because that unrelated customer happened to come
      // back first from the database. Break the tie by preferring
      // whichever match's own conversation thread was texted most
      // recently -- that's almost always the thread a reply is actually
      // responding to (e.g. the confirmation request that was just sent).
      const candidates = matches.map((item) => ({
        item,
        contactType: contactTypeForMatch(item),
      }));

      const { data: conversations } = await supabaseAdmin
        .from("message_conversations")
        .select("customer_id, contact_type, last_message_at")
        .eq("business_id", businessId)
        .in(
          "customer_id",
          candidates.map((c) => c.item.id)
        );

      let best = candidates[0];
      let bestTimestamp = -Infinity;

      // A YES/NO while one of them has a waitlist offer waiting is almost
      // certainly the answer to that offer, so that client wins outright.
      // An offer that ran out in the last 12 hours counts too (so a late
      // YES gets "sorry, that offer expired" instead of landing on someone
      // else) -- unless one of these clients was asked to reply YES to
      // something else since.
      const earlyIntent = readReplyIntent(body);
      const looksLikeAnswer =
        earlyIntent.kind === "confirm" ||
        earlyIntent.kind === "cancel" ||
        /^\s*(pass|no thanks?|nope)\b/i.test(body);
      let offerWinner: (typeof candidates)[number] | null = null;
      if (looksLikeAnswer) {
        const candidateIds = candidates.map((c) => c.item.id);
        const nowIso = new Date().toISOString();
        const { data: recentOffers } = await supabaseAdmin
          .from("waitlist_offers")
          .select("customer_id, sent_at, status")
          .eq("business_id", businessId)
          .in("status", ["pending", "expired"])
          .in("customer_id", candidateIds)
          .gte("sent_at", new Date(Date.now() - 12 * 3_600_000).toISOString())
          .lte("sent_at", nowIso)
          .order("sent_at", { ascending: false })
          .limit(10);
        const pending = (recentOffers ?? []).find((o) => o.status === "pending");
        let offerCustomerId = pending?.customer_id as string | undefined;
        const lapsed = pending ? undefined : (recentOffers ?? [])[0];
        if (lapsed?.sent_at) {
          const { data: laterAsk } = await supabaseAdmin
            .from("sms_events")
            .select("id")
            .eq("business_id", businessId)
            .in("customer_id", candidateIds)
            .eq("direction", "outbound")
            .neq("event_type", "waitlist_offer")
            .gt("created_at", lapsed.sent_at as string)
            .lte("created_at", nowIso)
            .ilike("message_body", "%reply yes%")
            .limit(1);
          if (!(laterAsk ?? []).length) offerCustomerId = lapsed.customer_id as string;
        }
        offerWinner =
          candidates.find(
            (c) => c.item.id === offerCustomerId && c.contactType === "primary"
          ) ??
          candidates.find((c) => c.item.id === offerCustomerId) ??
          null;
      }

      for (const candidate of offerWinner ? [] : candidates) {
        const conversation = (conversations ?? []).find(
          (c) =>
            c.customer_id === candidate.item.id &&
            c.contact_type === candidate.contactType
        );
        const timestamp = conversation?.last_message_at
          ? new Date(conversation.last_message_at).getTime()
          : -Infinity;

        if (timestamp > bestTimestamp) {
          bestTimestamp = timestamp;
          best = candidate;
        }
      }

      if (offerWinner) best = offerWinner;
      customer = best.item;
      contactType = best.contactType;
    }

    const isFromSecondary = contactType === "secondary";

    // Whatever gets stored on the conversation/message rows -- a real
    // customer's name/phone/photo when matched, or just the raw phone
    // number when this number doesn't belong to anyone yet.
    const customerId = customer?.id ?? null;
    const conversationName = customer
      ? isFromSecondary
        ? `${cleanText(customer.secondary_contact_name) || "Secondary Contact"} (Secondary)`
        : customer.name
      : formatPhoneForDisplay(fromPhone);
    const conversationPhone = customer
      ? isFromSecondary
        ? customer.secondary_contact_phone
        : customer.phone
      : fromPhone;
    const conversationImageUrl =
      customer && !isFromSecondary ? customer.image_url : null;

    const replyIntent = readReplyIntent(body);
    // A YES/NO answering a waitlist offer is handled first, and never
    // reaches the appointment confirm/cancel below -- so a NO to an
    // offer can't cancel the client's real appointment.
    let waitlistReply: Awaited<ReturnType<typeof handleWaitlistReply>> = null;
    if (customerId) {
      try {
        waitlistReply = await handleWaitlistReply({
          businessId,
          customerId,
          body,
          intent: replyIntent,
        });
      } catch (waitlistError) {
        console.error("Waitlist reply handling failed:", waitlistError);
      }
    }
    const confirmation = customerId && !waitlistReply
      ? await updateLatestAppointmentConfirmation({
          businessId,
          customerId,
          intent: replyIntent,
          body,
        })
      : null;
    // A bare "YES"/"NO" that confirmed or cancelled something is fully
    // handled: it's kept in the thread but doesn't count as unread.
    const replyFullyHandled =
      (confirmation != null && replyIntent.onlyThat) ||
      (waitlistReply != null && waitlistReply.onlyThat);

    // message_conversations' uniqueness guarantee (business_id,
    // customer_id, contact_type) only applies to real customers --
    // Postgres treats every NULL customer_id as distinct, so an unmatched
    // number's thread is instead found/deduplicated by phone number.
    const conversationLookup = supabaseAdmin
      .from("message_conversations")
      .select("*")
      .eq("business_id", businessId);

    const { data: existingConversation } = customerId
      ? await conversationLookup
          .eq("customer_id", customerId)
          .eq("contact_type", contactType)
          .maybeSingle()
      : await conversationLookup
          .is("customer_id", null)
          .eq("customer_phone", conversationPhone)
          .maybeSingle();

    let conversationId = existingConversation?.id as string | undefined;

    if (!conversationId) {
      const { data: insertedConversation, error: insertConversationError } =
        await supabaseAdmin
          .from("message_conversations")
          .insert({
            business_id: businessId,
            customer_id: customerId,
            contact_type: contactType,
            customer_name: conversationName,
            customer_phone: conversationPhone,
            customer_image_url: conversationImageUrl,
            last_message_body: body,
            last_message_at: now,
            unread_count: replyFullyHandled ? 0 : 1,
            created_at: now,
          })
          .select("id")
          .single();

      if (insertConversationError || !insertedConversation) {
        throw new Error(
          insertConversationError?.message ?? "Unable to create conversation."
        );
      }

      conversationId = insertedConversation.id;
    }

    if (!conversationId) {
      throw new Error("Missing conversation id after lookup/create.");
    }

    const attachmentPath =
      media.length > 0
        ? await downloadAndStoreInboundMedia({
            businessId,
            conversationId,
            media,
          })
        : null;

    // Falls back to a friendly label for the conversation preview/push
    // notification when a photo arrives with no caption text.
    const displayBody = body || (attachmentPath ? "📷 Photo" : "");

    await supabaseAdmin.from("message_items").insert({
      business_id: businessId,
      conversation_id: conversationId,
      customer_id: customerId,
      direction: "inbound",
      body: displayBody,
      status: "received",
      provider: "telnyx",
      created_at: now,
      attachment_path: attachmentPath,
      attachment_caption: attachmentPath ? body || null : null,
      provider_message_id: providerMessageId,
    });

    await supabaseAdmin
      .from("message_conversations")
      .update({
        last_message_body: displayBody,
        last_message_at: now,
        unread_count:
          (existingConversation?.unread_count ?? 0) + (replyFullyHandled ? 0 : 1),
        is_closed: false,
      })
      .eq("id", conversationId);

    await supabaseAdmin.from("sms_events").insert({
      business_id: businessId,
      customer_id: customerId,
      direction: "inbound",
      event_type: "manual_message_reply",
      message_body: body,
      from_phone: fromPhone,
      to_phone: toPhone,
      created_at: now,
    });

    // Answer the waitlist reply now that their message is in the thread,
    // so the conversation reads in order.
    if (waitlistReply?.replyText) {
      try {
        await sendClientText({
          businessId,
          customer: waitlistReply.customer,
          body: waitlistReply.replyText,
          eventType: "waitlist_reply",
          appointmentId: waitlistReply.appointmentId,
          settings: waitlistReply.settings,
        });
      } catch (replyError) {
        console.error("Waitlist reply text failed:", replyError);
      }
    }

    // Exactly one alert per inbound text.
    if (waitlistReply) {
      if (replyFullyHandled) {
        await pushWaitlistUpdate({
          businessId,
          workerId: waitlistReply.push.workerId,
          groomerToo: waitlistReply.push.groomerToo === true,
          title: waitlistReply.push.title,
          body: waitlistReply.push.body,
          data: waitlistReply.push.data,
        });
      } else {
        // They wrote more than YES/NO: show their words too.
        await pushWaitlistUpdate({
          businessId,
          workerId: waitlistReply.push.workerId,
          groomerToo: waitlistReply.push.groomerToo === true,
          title: waitlistReply.push.title,
          body: `${waitlistReply.push.body} They wrote: "${shorten(displayBody)}"`,
          data: { ...waitlistReply.push.data, route: "messages", type: "message", conversationId },
        });
      }
    } else if (confirmation) {
      const confirmed = confirmation.kind === "confirm";
      const title = confirmed ? "Appointment Confirmed" : "Appointment Cancelled";
      if (replyFullyHandled) {
        await pushTo({
          businessId,
          profileIds: confirmation.profileIds,
          title,
          body: `${conversationName} ${confirmed ? "confirmed" : "cancelled"} their appointment.`,
          data: {
            type: confirmed ? "appointment_confirmed" : "appointment_cancelled",
            route: "schedule",
            appointmentId: confirmation.appointmentId,
          },
        });
      } else {
        // They said more than yes ("Yes, gate code is 4412"): show their
        // words, and open the conversation when tapped.
        await pushTo({
          businessId,
          profileIds: confirmation.profileIds,
          title,
          body: `${conversationName} confirmed: "${shorten(displayBody)}"`,
          data: {
            type: "message",
            route: "messages",
            conversationId,
            appointmentId: confirmation.appointmentId,
          },
        });
      }
    } else if (conversationId) {
      // No customer resolved (unrecognized number) or no admins/workers
      // found falls back to the whole business inside pushTo.
      const pushProfileIds = await resolveMessagePushProfileIds({
        businessId,
        customerId,
      });

      await pushTo({
        businessId,
        profileIds: pushProfileIds,
        title: `New message from ${conversationName}`,
        body: displayBody,
        data: {
          type: "message",
          route: "messages",
          conversationId,
        },
      });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Telnyx inbound route failed:", error);

    // Best-effort: leave a queryable trace of the failure. sms_events
    // requires business_id, so this only lands when that was resolved
    // before the failure -- still covers the vast majority of real
    // failures, since business_id is normally resolved within the first
    // couple of steps.
    if (diagBusinessId) {
      try {
        await supabaseAdmin.from("sms_events").insert({
          business_id: diagBusinessId,
          direction: "inbound",
          event_type: "inbound_processing_error",
          message_body: diagBody,
          from_phone: diagFromPhone,
          to_phone: diagToPhone,
          created_at: new Date().toISOString(),
        });
      } catch (logError) {
        console.error("Failed to log inbound processing error:", logError);
      }
    }

    // Previously always returned 200 here, which told Telnyx "delivered
    // fine" even when we'd actually failed partway through processing --
    // Telnyx never got a reason to retry, so a message could fail here
    // and just be gone for good, with only a server log (or, since the
    // fix above, an sms_events row) as any trace it ever arrived.
    // Telnyx retries a non-2xx webhook response on its own schedule, and
    // the idempotency check earlier in this handler (keyed on Telnyx's
    // own message id) makes that retry safe -- it'll just no-op if we
    // actually got far enough to have already saved the message.
    return NextResponse.json(
      { error: "Failed to process inbound message." },
      { status: 500 }
    );
  }
}
