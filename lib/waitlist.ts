// Waitlist offers: texting a client an opening, and acting on their YES/NO.
//
// The database (supabase migration *_waitlist.sql in the Flutter repo)
// keeps entries honest on its own -- closing them when the client gets
// booked another way, when their appointment is cancelled or arrives, and
// voiding unanswered offers when an entry closes. This file covers the
// parts that need the outside world: sending texts, and booking the spot
// when a client says YES.

import { supabaseAdmin } from "./supabase-admin";
import { sendSms } from "./telnyx";
import { normalizeSmsText, smsSegments } from "./sms-text";
import { logOutboundSmsToConversation } from "./sms-conversation-log";
import {
  cleanText,
  firstNameOnly,
  groomerWithPhrase,
  lookupGroomerFirstName,
  normalizePhone,
  petPossessiveFromNames,
  upsertAppointmentReminder,
} from "./sms-reminders";
import { resolveAdminProfileIds, sendPushToProfilesAsync } from "./push-notification";
import type { ReplyIntent } from "./reply-intent";

export const DEFAULT_TIMEZONE = "America/Los_Angeles";

// ── Types ─────────────────────────────────────────────────────────────

export type WaitlistEntry = {
  id: string;
  business_id: string;
  customer_id: string;
  pet_ids: string[];
  service_ids: string[];
  duration_minutes: number;
  linked_appointment_id: string | null;
  status: string;
  offer_count: number;
  decline_count: number;
};

export type WaitlistOffer = {
  id: string;
  business_id: string;
  entry_id: string;
  customer_id: string;
  start_at: string;
  end_at: string;
  worker_id: string | null;
  vehicle_id: string | null;
  status: string;
  send_after: string | null;
  sent_at: string | null;
  expires_at: string | null;
};

export type WaitlistSettings = {
  business_name: string | null;
  sms_timezone: string | null;
  sms_enabled: boolean | null;
  arrival_window_enabled: boolean | null;
  arrival_window_minutes: number | null;
  waitlist_enabled: boolean;
  waitlist_auto_book_on_yes: boolean;
  waitlist_min_notice_minutes: number;
  waitlist_max_offers_per_week: number;
  waitlist_quiet_start: string;
  waitlist_quiet_end: string;
};

export class WaitlistError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

// ── Settings and formatting ───────────────────────────────────────────

export async function loadWaitlistSettings(businessId: string): Promise<WaitlistSettings> {
  const { data } = await supabaseAdmin
    .from("business_settings")
    .select(
      "business_name, sms_timezone, sms_enabled, arrival_window_enabled, arrival_window_minutes, " +
        "waitlist_enabled, waitlist_auto_book_on_yes, waitlist_min_notice_minutes, " +
        "waitlist_max_offers_per_week, waitlist_quiet_start, waitlist_quiet_end"
    )
    .eq("business_id", businessId)
    .maybeSingle();

  const row = (data ?? {}) as Partial<WaitlistSettings>;
  return {
    business_name: row.business_name ?? null,
    sms_timezone: row.sms_timezone ?? null,
    sms_enabled: row.sms_enabled ?? null,
    arrival_window_enabled: row.arrival_window_enabled ?? null,
    arrival_window_minutes: row.arrival_window_minutes ?? null,
    waitlist_enabled: row.waitlist_enabled ?? true,
    waitlist_auto_book_on_yes: row.waitlist_auto_book_on_yes ?? true,
    waitlist_min_notice_minutes: row.waitlist_min_notice_minutes ?? 120,
    waitlist_max_offers_per_week: row.waitlist_max_offers_per_week ?? 3,
    waitlist_quiet_start: row.waitlist_quiet_start ?? "20:00",
    waitlist_quiet_end: row.waitlist_quiet_end ?? "08:00",
  };
}

export function timezoneOf(settings: { sms_timezone: string | null }) {
  return cleanText(settings.sms_timezone) || DEFAULT_TIMEZONE;
}

// "Tue, Mar 3 at 1:00 PM"
export function friendlyDateTime(value: Date, timezone: string) {
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(value);
  return `${day} at ${friendlyTime(value, timezone)}`;
}

// "Tue, Mar 3"
export function friendlyDate(value: Date, timezone: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(value);
}

export function friendlyTime(value: Date, timezone: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
  }).format(value);
}

// The visit time the way this business quotes it: an arrival window when
// they use one ("Tue, Mar 3, arrival 1:00 PM-2:00 PM"), otherwise a time.
function visitTimePhrase(start: Date, settings: WaitlistSettings) {
  const tz = timezoneOf(settings);
  const windowMinutes = Number(settings.arrival_window_minutes ?? 0);
  if (settings.arrival_window_enabled && windowMinutes > 0) {
    const end = new Date(start.getTime() + windowMinutes * 60 * 1000);
    return `${friendlyDate(start, tz)}, arrival ${friendlyTime(start, tz)}-${friendlyTime(end, tz)}`;
  }
  return friendlyDateTime(start, tz);
}

// "2027-03-03" in the business's time zone, for comparing days.
export function localDateKey(value: Date, timezone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}

function minutesOfDay(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function localMinutesNow(timezone: string, at: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(at);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

// When quiet hours are on right now, the moment they end; otherwise null.
export function quietHoursEnd(settings: WaitlistSettings, at = new Date()): Date | null {
  const tz = timezoneOf(settings);
  const start = minutesOfDay(settings.waitlist_quiet_start);
  const end = minutesOfDay(settings.waitlist_quiet_end);
  if (start === end) return null;

  const now = localMinutesNow(tz, at);
  const inQuiet = start > end ? now >= start || now < end : now >= start && now < end;
  if (!inQuiet) return null;

  let minutesUntilEnd = end - now;
  if (minutesUntilEnd <= 0) minutesUntilEnd += 24 * 60;
  const resume = new Date(at.getTime() + minutesUntilEnd * 60 * 1000);
  resume.setSeconds(0, 0);
  return resume;
}

// How long a client gets to answer, based on how soon the spot is:
// tomorrow or sooner 15 min, within 3 days 30 min, otherwise 2 hours.
// Never runs past an hour before the visit itself.
export function replyWindowMinutes(start: Date, sentAt: Date) {
  const hoursAway = (start.getTime() - sentAt.getTime()) / 3_600_000;
  const base = hoursAway <= 24 ? 15 : hoursAway <= 72 ? 30 : 120;
  const latest = Math.floor((start.getTime() - sentAt.getTime()) / 60_000) - 60;
  return Math.max(5, Math.min(base, latest));
}

function holdPhrase(minutes: number) {
  if (minutes >= 120 && minutes % 60 === 0) return `${minutes / 60} hours`;
  if (minutes >= 60) return `${Math.round(minutes / 6) / 10} hours`;
  return `${minutes} min`;
}

// ── Lookups ───────────────────────────────────────────────────────────

async function petNamesFor(petIds: string[]) {
  if (!petIds.length) return [];
  const { data } = await supabaseAdmin.from("pets").select("id, name").in("id", petIds);
  const byId = new Map((data ?? []).map((p) => [p.id as string, cleanText(p.name)]));
  return petIds.map((id) => byId.get(id) ?? "").filter(Boolean);
}

async function loadCustomer(businessId: string, customerId: string) {
  const { data } = await supabaseAdmin
    .from("customers")
    .select("id, name, phone, image_url, address, latitude, longitude")
    .eq("id", customerId)
    .eq("business_id", businessId)
    .maybeSingle();
  return data;
}

// Is anything else booked for this groomer (or van) during the spot?
// The client's own appointment being moved doesn't count.
export async function isSlotFree({
  businessId,
  start,
  end,
  workerId,
  vehicleId,
  ignoreAppointmentId,
}: {
  businessId: string;
  start: Date;
  end: Date;
  workerId: string | null;
  vehicleId: string | null;
  ignoreAppointmentId?: string | null;
}) {
  const windowStart = new Date(start.getTime() - 12 * 3_600_000).toISOString();

  let query = supabaseAdmin
    .from("appointments")
    .select("id, scheduled_at, end_at, total_duration_minutes, worker_id, vehicle_id")
    .eq("business_id", businessId)
    .eq("status", "scheduled")
    .gte("scheduled_at", windowStart)
    .lt("scheduled_at", end.toISOString());

  if (workerId) query = query.eq("worker_id", workerId);
  else if (vehicleId) query = query.eq("vehicle_id", vehicleId);
  else query = query.is("worker_id", null);

  const { data } = await query;

  return !(data ?? []).some((appt) => {
    if (ignoreAppointmentId && appt.id === ignoreAppointmentId) return false;
    const apptStart = new Date(appt.scheduled_at as string).getTime();
    const apptEnd = appt.end_at
      ? new Date(appt.end_at as string).getTime()
      : apptStart + Number(appt.total_duration_minutes ?? 60) * 60_000;
    return apptStart < end.getTime() && apptEnd > start.getTime();
  });
}

async function adminAndWorkerProfiles(businessId: string, workerId: string | null) {
  const ids = await resolveAdminProfileIds(businessId);
  if (workerId) {
    const { data: worker } = await supabaseAdmin
      .from("workers")
      .select("profile_id")
      .eq("id", workerId)
      .eq("business_id", businessId)
      .eq("active", true)
      .maybeSingle();
    if (worker?.profile_id) ids.push(worker.profile_id as string);
  }
  return ids;
}

// Owners and admins get every waitlist alert. The spot's groomer only
// gets the ones that just tell them their schedule changed (groomerToo):
// the staff app has no waitlist screen, so "offer it to the next match"
// alerts would only be something they can't act on.
export async function pushWaitlistUpdate({
  businessId,
  workerId,
  groomerToo = false,
  title,
  body,
  data,
}: {
  businessId: string;
  workerId?: string | null;
  groomerToo?: boolean;
  title: string;
  body: string;
  data?: Record<string, string>;
}) {
  const profileIds = await adminAndWorkerProfiles(
    businessId,
    groomerToo ? (workerId ?? null) : null
  );
  await sendPushToProfilesAsync({
    businessId,
    profileIds,
    title,
    body,
    data: { type: "waitlist", route: "waitlist", ...(data ?? {}) },
  });
}

// ── Sending a text ────────────────────────────────────────────────────

async function assertCredits(businessId: string, segments: number) {
  const { data, error } = await supabaseAdmin.rpc("get_sms_credit_summary", {
    p_business_id: businessId,
  });
  if (error) throw new WaitlistError("sms_unavailable", "Unable to check text credits.");
  const summary = Array.isArray(data) ? data[0] : data;
  if (Number(summary?.remaining_credits ?? 0) < segments) {
    throw new WaitlistError("sms_credits", "You're out of text credits.");
  }
}

// Sends a text to the client from the business's number, counts it
// against their credits and shows it in the client's Messages thread.
export async function sendClientText({
  businessId,
  customer,
  body,
  eventType,
  appointmentId,
  settings,
}: {
  businessId: string;
  customer: { id: string; name: string | null; phone: string | null; image_url?: string | null };
  body: string;
  eventType: string;
  appointmentId?: string | null;
  settings: WaitlistSettings;
}) {
  if (settings.sms_enabled === false) {
    throw new WaitlistError("sms_disabled", "Texting is turned off for this business.");
  }
  if (!customer.phone) {
    throw new WaitlistError("no_phone", "This client has no phone number.");
  }

  const { data: smsSetup } = await supabaseAdmin
    .from("business_sms_setup")
    .select("status, phone_number")
    .eq("business_id", businessId)
    .maybeSingle();

  if (
    !smsSetup ||
    !["approved", "active"].includes(smsSetup.status ?? "") ||
    !smsSetup.phone_number
  ) {
    throw new WaitlistError("sms_not_ready", "Text messaging is not approved for this business yet.");
  }

  const message = normalizeSmsText(body);
  await assertCredits(businessId, smsSegments(message));

  const toPhone = normalizePhone(customer.phone);
  await sendSms({ from: smsSetup.phone_number, to: toPhone, text: message });

  await supabaseAdmin.from("sms_events").insert({
    business_id: businessId,
    customer_id: customer.id,
    appointment_id: appointmentId ?? null,
    direction: "outbound",
    event_type: eventType,
    message_body: message,
    from_phone: smsSetup.phone_number,
    to_phone: toPhone,
    created_at: new Date().toISOString(),
  });

  try {
    await logOutboundSmsToConversation({
      businessId,
      customerId: customer.id,
      customerName: customer.name ?? "Client",
      customerPhone: customer.phone,
      customerImageUrl: customer.image_url ?? null,
      body: message,
    });
  } catch (error) {
    console.error(`Failed to log ${eventType} text:`, error);
  }

  return message;
}

// ── Making and sending an offer ───────────────────────────────────────

async function composeOfferText({
  offer,
  entry,
  customerName,
  settings,
  holdMinutes,
}: {
  offer: WaitlistOffer;
  entry: WaitlistEntry;
  customerName: string;
  settings: WaitlistSettings;
  holdMinutes: number;
}) {
  const businessName = cleanText(settings.business_name) || "your groomer";
  const pets = petPossessiveFromNames(await petNamesFor(entry.pet_ids));
  const groomerWith = groomerWithPhrase(
    await lookupGroomerFirstName({ businessId: offer.business_id, workerId: offer.worker_id })
  );
  const when = visitTimePhrase(new Date(offer.start_at), settings);
  const hold = holdPhrase(holdMinutes);

  if (entry.linked_appointment_id) {
    const { data: linked } = await supabaseAdmin
      .from("appointments")
      .select("scheduled_at")
      .eq("id", entry.linked_appointment_id)
      .maybeSingle();
    const current = linked?.scheduled_at
      ? friendlyDate(new Date(linked.scheduled_at as string), timezoneOf(settings))
      : "your current date";
    return (
      `Hi ${customerName}, this is ${businessName}. An earlier spot opened for ${pets} groom${groomerWith}: ` +
      `${when} (instead of ${current}). Reply YES to move your appointment or NO to keep it as is. ` +
      `We'll hold it for you for ${hold}.`
    );
  }

  return (
    `Hi ${customerName}, this is ${businessName}. A spot opened for ${pets} groom${groomerWith}: ${when}. ` +
    `Reply YES to book it or NO to pass. We'll hold it for you for ${hold}.`
  );
}

// Texts a queued offer now. Re-checks that it still makes sense first:
// the entry is active, the spot is still free and not too close.
export async function sendQueuedOffer(offerId: string) {
  const { data: offerRow } = await supabaseAdmin
    .from("waitlist_offers")
    .select("*")
    .eq("id", offerId)
    .maybeSingle();
  const offer = offerRow as WaitlistOffer | null;
  if (!offer || offer.status !== "queued") return { status: "skipped" as const };

  const fail = async (status: "cancelled" | "failed", reason: string) => {
    await supabaseAdmin
      .from("waitlist_offers")
      .update({ status, failure_reason: reason })
      .eq("id", offer.id)
      .eq("status", "queued");
    return { status, reason };
  };

  const { data: entryRow } = await supabaseAdmin
    .from("waitlist_entries")
    .select("*")
    .eq("id", offer.entry_id)
    .maybeSingle();
  const entry = entryRow as WaitlistEntry | null;
  if (!entry || entry.status !== "active") return fail("cancelled", "The waitlist entry is closed.");

  const settings = await loadWaitlistSettings(offer.business_id);
  if (!settings.waitlist_enabled) return fail("cancelled", "The waitlist is turned off.");

  const start = new Date(offer.start_at);
  const end = new Date(offer.end_at);
  const now = new Date();
  if (start.getTime() - now.getTime() < settings.waitlist_min_notice_minutes * 60_000) {
    return fail("cancelled", "The spot is too soon to offer now.");
  }

  const free = await isSlotFree({
    businessId: offer.business_id,
    start,
    end,
    workerId: offer.worker_id,
    vehicleId: offer.vehicle_id,
    ignoreAppointmentId: entry.linked_appointment_id,
  });
  if (!free) return fail("cancelled", "The spot was booked before the offer went out.");

  const customer = await loadCustomer(offer.business_id, offer.customer_id);
  if (!customer) return fail("failed", "Client not found.");

  const holdMinutes = replyWindowMinutes(start, now);
  const text = await composeOfferText({
    offer,
    entry,
    customerName: firstNameOnly(cleanText(customer.name)),
    settings,
    holdMinutes,
  });

  try {
    const sentBody = await sendClientText({
      businessId: offer.business_id,
      customer,
      body: text,
      eventType: "waitlist_offer",
      appointmentId: entry.linked_appointment_id,
      settings,
    });

    const sentAt = new Date();
    await supabaseAdmin
      .from("waitlist_offers")
      .update({
        status: "pending",
        sent_at: sentAt.toISOString(),
        expires_at: new Date(sentAt.getTime() + holdMinutes * 60_000).toISOString(),
        message_body: sentBody,
      })
      .eq("id", offer.id);

    await supabaseAdmin
      .from("waitlist_entries")
      .update({ offer_count: (entry.offer_count ?? 0) + 1 })
      .eq("id", entry.id);

    return { status: "pending" as const, holdMinutes };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "The text could not be sent.";
    return fail("failed", reason);
  }
}

// Creates an offer for a waitlist entry and texts it -- or, during quiet
// hours, holds it until they end. Throws WaitlistError with a short,
// plain-English message for anything the person offering should know.
export async function createOffer({
  businessId,
  entryId,
  startAt,
  workerId,
  vehicleId,
  addedDriveMinutes,
  overrideWeeklyCap,
  sentBy,
}: {
  businessId: string;
  entryId: string;
  startAt: Date;
  workerId: string | null;
  vehicleId: string | null;
  addedDriveMinutes: number | null;
  overrideWeeklyCap: boolean;
  sentBy: string;
}) {
  const settings = await loadWaitlistSettings(businessId);
  if (!settings.waitlist_enabled) {
    throw new WaitlistError("disabled", "The waitlist is turned off in Settings.");
  }

  const { data: entryRow } = await supabaseAdmin
    .from("waitlist_entries")
    .select("*")
    .eq("id", entryId)
    .eq("business_id", businessId)
    .maybeSingle();
  const entry = entryRow as WaitlistEntry | null;
  if (!entry) throw new WaitlistError("not_found", "That waitlist entry was not found.");
  if (entry.status !== "active") {
    throw new WaitlistError("closed", "This client is no longer on the waitlist.");
  }

  const now = new Date();
  const start = startAt;
  const end = new Date(start.getTime() + entry.duration_minutes * 60_000);

  if (start.getTime() - now.getTime() < settings.waitlist_min_notice_minutes * 60_000) {
    throw new WaitlistError(
      "too_soon",
      `That spot starts too soon to offer (less than ${holdPhrase(settings.waitlist_min_notice_minutes)} away).`
    );
  }

  if (entry.linked_appointment_id) {
    const { data: linked } = await supabaseAdmin
      .from("appointments")
      .select("scheduled_at, status")
      .eq("id", entry.linked_appointment_id)
      .maybeSingle();
    if (!linked || linked.status !== "scheduled") {
      throw new WaitlistError("closed", "This client's appointment is no longer scheduled.");
    }
    // Sooner means an earlier day, matching the database's own rule.
    const tz = timezoneOf(settings);
    if (localDateKey(start, tz) >= localDateKey(new Date(linked.scheduled_at as string), tz)) {
      throw new WaitlistError("not_sooner", "That spot isn't on an earlier day than the appointment they already have.");
    }
  }

  const customer = await loadCustomer(businessId, entry.customer_id);
  if (!customer?.phone) throw new WaitlistError("no_phone", "This client has no phone number to text.");

  const { data: openForCustomer } = await supabaseAdmin
    .from("waitlist_offers")
    .select("id")
    .eq("customer_id", entry.customer_id)
    .in("status", ["queued", "pending", "awaiting_approval"])
    .limit(1);
  if ((openForCustomer ?? []).length) {
    throw new WaitlistError(
      "already_offered",
      "This client already has an offer waiting for a reply, or said YES and is waiting for you to approve it."
    );
  }

  // Don't offer the same spot to two people at once.
  const { data: openOffers } = await supabaseAdmin
    .from("waitlist_offers")
    .select("id, start_at, end_at, worker_id, vehicle_id")
    .eq("business_id", businessId)
    .in("status", ["queued", "pending", "awaiting_approval"]);
  const clash = (openOffers ?? []).some((o) => {
    const sameRoute = workerId ? o.worker_id === workerId : vehicleId ? o.vehicle_id === vehicleId : true;
    return (
      sameRoute &&
      new Date(o.start_at as string).getTime() < end.getTime() &&
      new Date(o.end_at as string).getTime() > start.getTime()
    );
  });
  if (clash) {
    throw new WaitlistError("spot_offered", "This spot is already offered to another client. Wait for their reply first.");
  }

  const free = await isSlotFree({
    businessId,
    start,
    end,
    workerId,
    vehicleId,
    ignoreAppointmentId: entry.linked_appointment_id,
  });
  if (!free) throw new WaitlistError("not_free", "That time is no longer open.");

  if (!overrideWeeklyCap && settings.waitlist_max_offers_per_week > 0) {
    const { count } = await supabaseAdmin
      .from("waitlist_offers")
      .select("id", { count: "exact", head: true })
      .eq("customer_id", entry.customer_id)
      .gt("sent_at", new Date(now.getTime() - 7 * 86_400_000).toISOString());
    if ((count ?? 0) >= settings.waitlist_max_offers_per_week) {
      throw new WaitlistError(
        "weekly_cap",
        `This client has already had ${count} offers this week.`
      );
    }
  }

  const resumeAt = quietHoursEnd(settings, now);

  const { data: inserted, error } = await supabaseAdmin
    .from("waitlist_offers")
    .insert({
      business_id: businessId,
      entry_id: entry.id,
      customer_id: entry.customer_id,
      start_at: start.toISOString(),
      end_at: end.toISOString(),
      worker_id: workerId,
      vehicle_id: vehicleId,
      added_drive_minutes: addedDriveMinutes,
      status: "queued",
      send_after: (resumeAt ?? now).toISOString(),
      sent_by: sentBy,
    })
    .select("id")
    .single();

  if (error || !inserted) {
    // The one-open-offer-per-client index caught a double tap.
    throw new WaitlistError("already_offered", "This client already has an offer waiting for a reply.");
  }

  if (resumeAt) {
    return { offerId: inserted.id as string, status: "queued" as const, sendAfter: resumeAt.toISOString() };
  }

  const result = await sendQueuedOffer(inserted.id as string);
  if (result.status !== "pending") {
    throw new WaitlistError("send_failed", "reason" in result && result.reason ? result.reason : "The offer could not be sent.");
  }
  return {
    offerId: inserted.id as string,
    status: "pending" as const,
    holdMinutes: "holdMinutes" in result ? result.holdMinutes : null,
  };
}

// ── Replies ───────────────────────────────────────────────────────────

const PASS_WORDS = new Set(["pass", "no", "n", "nope", "no thanks", "no thank you", "pass thanks", "pass thank you"]);

function readsAsPass(body: string) {
  const text = body
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
  return PASS_WORDS.has(text);
}

export type WaitlistReplyResult = {
  // Text to send back once the inbound message has been saved.
  replyText: string | null;
  // The reply was just YES / NO / PASS: no need for anyone to read it.
  onlyThat: boolean;
  push: {
    title: string;
    body: string;
    workerId: string | null;
    // Also tell the spot's groomer (their schedule changed).
    groomerToo?: boolean;
    data: Record<string, string>;
  };
  // Kept so the reply text can be logged against the right appointment.
  appointmentId: string | null;
  settings: WaitlistSettings;
  customer: { id: string; name: string | null; phone: string | null; image_url?: string | null };
};

// Called for every inbound text from a known client, before the usual
// appointment YES/NO handling. Returns null when the text isn't an answer
// to a waitlist offer, so the usual handling runs unchanged.
//
// A reply counts as an answer to the offer only if the offer is the most
// recent thing we asked them to say YES/NO to. If an appointment reminder
// asking "Reply YES to confirm" went out after the offer, the YES belongs
// to that reminder -- and either way, a NO to an offer never cancels an
// appointment.
export async function handleWaitlistReply({
  businessId,
  customerId,
  body,
  intent,
}: {
  businessId: string;
  customerId: string;
  body: string;
  intent: ReplyIntent;
}): Promise<WaitlistReplyResult | null> {
  const isYes = intent.kind === "confirm";
  const isNo = !isYes && (intent.kind === "cancel" || readsAsPass(body));
  if (!isYes && !isNo) return null;

  // Latest offer that is waiting, or ran out in the last 12 hours (so a
  // late YES gets a polite "it expired" instead of confirming something
  // else by accident).
  const lateCutoff = new Date(Date.now() - 12 * 3_600_000).toISOString();
  const { data: offers } = await supabaseAdmin
    .from("waitlist_offers")
    .select("*")
    .eq("business_id", businessId)
    .eq("customer_id", customerId)
    .in("status", ["pending", "expired"])
    .not("sent_at", "is", null)
    .gte("sent_at", lateCutoff)
    .order("sent_at", { ascending: false })
    .limit(1);

  const offer = (offers?.[0] ?? null) as WaitlistOffer | null;
  if (!offer?.sent_at) return null;

  // Anything asking for a YES/NO sent after the offer wins.
  const { data: laterAsk } = await supabaseAdmin
    .from("sms_events")
    .select("id")
    .eq("business_id", businessId)
    .eq("customer_id", customerId)
    .eq("direction", "outbound")
    .neq("event_type", "waitlist_offer")
    .gt("created_at", offer.sent_at)
    .ilike("message_body", "%reply yes%")
    .limit(1);
  if ((laterAsk ?? []).length) return null;

  const settings = await loadWaitlistSettings(businessId);
  const tz = timezoneOf(settings);
  const customer = await loadCustomer(businessId, customerId);
  if (!customer) return null;

  const clientName = cleanText(customer.name) || "A client";
  const start = new Date(offer.start_at);
  const when = friendlyDateTime(start, tz);
  const now = new Date().toISOString();

  const { data: entryRow } = await supabaseAdmin
    .from("waitlist_entries")
    .select("*")
    .eq("id", offer.entry_id)
    .maybeSingle();
  const entry = entryRow as WaitlistEntry | null;

  const base = {
    onlyThat: intent.onlyThat || readsAsPass(body),
    appointmentId: entry?.linked_appointment_id ?? null,
    settings,
    customer,
  };
  const stillOnList = "You're still on our waitlist and we'll text you if another spot opens up.";

  // ── NO / PASS ──
  if (isNo) {
    if (offer.status === "pending") {
      await supabaseAdmin
        .from("waitlist_offers")
        .update({ status: "declined", responded_at: now })
        .eq("id", offer.id)
        .eq("status", "pending");
      if (entry) {
        await supabaseAdmin
          .from("waitlist_entries")
          .update({ decline_count: (entry.decline_count ?? 0) + 1 })
          .eq("id", entry.id);
      }
    }
    const keepsCurrent = entry?.linked_appointment_id
      ? "No problem, your current appointment stays as is."
      : `No problem! ${stillOnList}`;
    return {
      ...base,
      replyText: keepsCurrent,
      push: {
        title: "Waitlist offer declined",
        body: `${clientName} passed on ${when}. The spot is still open for someone else.`,
        workerId: offer.worker_id,
        data: { offerId: offer.id, entryId: offer.entry_id, outcome: "declined" },
      },
    };
  }

  // ── YES ──
  const sorry = (reason: "expired" | "filled" | "closed") => ({
    ...base,
    replyText:
      reason === "expired"
        ? `Sorry, that offer has expired. ${entry?.status === "active" ? stillOnList : ""}`.trim()
        : `Sorry, that spot was just taken. ${entry?.status === "active" ? stillOnList : ""}`.trim(),
    push: {
      title: "Waitlist YES came too late",
      body: `${clientName} said YES to ${when}, but the offer had ${reason === "expired" ? "expired" : "already closed"}.`,
      workerId: offer.worker_id,
      data: { offerId: offer.id, entryId: offer.entry_id, outcome: reason },
    },
  });

  if (offer.status === "expired" || (offer.expires_at && new Date(offer.expires_at) < new Date())) {
    if (offer.status === "pending") {
      await supabaseAdmin.from("waitlist_offers").update({ status: "expired" }).eq("id", offer.id);
    }
    return sorry("expired");
  }

  if (!entry || entry.status !== "active") {
    await supabaseAdmin
      .from("waitlist_offers")
      .update({ status: "filled", responded_at: now })
      .eq("id", offer.id)
      .eq("status", "pending");
    return sorry("closed");
  }

  const end = new Date(offer.end_at);
  const free = await isSlotFree({
    businessId,
    start,
    end,
    workerId: offer.worker_id,
    vehicleId: offer.vehicle_id,
    ignoreAppointmentId: entry.linked_appointment_id,
  });
  if (!free || start.getTime() <= Date.now()) {
    await supabaseAdmin
      .from("waitlist_offers")
      .update({ status: "filled", responded_at: now })
      .eq("id", offer.id)
      .eq("status", "pending");
    return sorry("filled");
  }

  // Claim the offer first, so a second YES (or a second device) can't
  // book it twice.
  const { data: claimed } = await supabaseAdmin
    .from("waitlist_offers")
    .update({ status: "accepted", responded_at: now })
    .eq("id", offer.id)
    .eq("status", "pending")
    .select("id");
  if (!(claimed ?? []).length) return sorry("closed");

  // Moving an appointment they already have never goes through approval:
  // approving a request would add a second appointment instead of moving
  // the first, and staff chose this spot when they sent the offer.
  const needsApproval =
    !entry.linked_appointment_id &&
    (!settings.waitlist_auto_book_on_yes || !(await hasFinishedVisit(customerId)));

  try {
    if (needsApproval) {
      return await acceptAsRequest({ offer, entry, settings, customer, base, when, clientName });
    }
    return await acceptAndBook({ offer, entry, settings, customer, base, when, clientName });
  } catch (error) {
    console.error("Waitlist booking failed:", error);
    // Put things back the way they were so staff can sort it out.
    await supabaseAdmin
      .from("waitlist_entries")
      .update({ status: "active" })
      .eq("id", entry.id);
    await supabaseAdmin
      .from("waitlist_offers")
      .update({ status: "failed", failure_reason: "Booking from the YES reply failed." })
      .eq("id", offer.id);
    return {
      ...base,
      replyText: "Thanks! We got your YES and will confirm with you shortly.",
      push: {
        title: "Waitlist YES needs you",
        body: `${clientName} said YES to ${when}, but it couldn't be booked automatically. Please book it by hand.`,
        workerId: offer.worker_id,
        data: { offerId: offer.id, entryId: offer.entry_id, outcome: "failed" },
      },
    };
  }
}

async function hasFinishedVisit(customerId: string) {
  const { count } = await supabaseAdmin
    .from("appointments")
    .select("id", { count: "exact", head: true })
    .eq("customer_id", customerId)
    .eq("status", "done");
  return (count ?? 0) > 0;
}

type ReplyBase = Pick<WaitlistReplyResult, "onlyThat" | "appointmentId" | "settings" | "customer">;

async function acceptAsRequest({
  offer,
  entry,
  settings,
  customer,
  base,
  when,
  clientName,
}: {
  offer: WaitlistOffer;
  entry: WaitlistEntry;
  settings: WaitlistSettings;
  customer: { id: string; name: string | null; phone: string | null };
  base: ReplyBase;
  when: string;
  clientName: string;
}): Promise<WaitlistReplyResult> {
  const tz = timezoneOf(settings);
  const start = new Date(offer.start_at);
  const localDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(start);
  const localTime = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(start);

  const { data: email } = await supabaseAdmin
    .from("customers")
    .select("email")
    .eq("id", customer.id)
    .maybeSingle();

  const { data: request, error } = await supabaseAdmin
    .from("booking_requests")
    .insert({
      business_id: offer.business_id,
      customer_id: customer.id,
      pet_ids: entry.pet_ids,
      service_id: entry.service_ids[0] ?? null,
      requested_date: localDate,
      requested_time: localTime,
      client_name: customer.name,
      client_email: cleanText(email?.email).toLowerCase() || null,
      client_phone: customer.phone,
      status: "pending",
      groomer_note: "Said YES to a waitlist offer.",
    })
    .select("id")
    .single();

  if (error || !request) throw new Error(error?.message ?? "Could not create booking request.");

  await supabaseAdmin
    .from("waitlist_offers")
    .update({ status: "awaiting_approval", booking_request_id: request.id })
    .eq("id", offer.id);

  return {
    ...base,
    replyText: `Thanks! We got your YES for ${visitTimePhrase(start, settings)} and will confirm with you shortly.`,
    push: {
      title: "Waitlist YES to approve",
      body: `${clientName} said YES to ${when}. Approve it in Booking Requests.`,
      workerId: offer.worker_id,
      data: { route: "booking_requests", type: "booking_request", requestId: request.id as string },
    },
  };
}

async function acceptAndBook({
  offer,
  entry,
  settings,
  customer,
  base,
  when,
  clientName,
}: {
  offer: WaitlistOffer;
  entry: WaitlistEntry;
  settings: WaitlistSettings;
  customer: {
    id: string;
    name: string | null;
    phone: string | null;
    address?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  };
  base: ReplyBase;
  when: string;
  clientName: string;
}): Promise<WaitlistReplyResult> {
  const nowIso = new Date().toISOString();
  const start = new Date(offer.start_at);
  const end = new Date(offer.end_at);
  const duration = Math.round((end.getTime() - start.getTime()) / 60_000);

  // Close the entry before touching appointments, so the database's own
  // "booked elsewhere" rule doesn't also fire on it.
  await supabaseAdmin
    .from("waitlist_entries")
    .update({ status: "booked", close_reason: "booked_from_waitlist" })
    .eq("id", entry.id);

  let appointmentId: string;
  const moved = Boolean(entry.linked_appointment_id);

  if (entry.linked_appointment_id) {
    // "Move me earlier": move their existing appointment, keeping its
    // pets, services and price. Its old time becomes a new opening.
    const { data: existing } = await supabaseAdmin
      .from("appointments")
      .select("id, total_duration_minutes")
      .eq("id", entry.linked_appointment_id)
      .single();
    const keepDuration = Number(existing?.total_duration_minutes ?? duration);
    const { data: movedRows, error } = await supabaseAdmin
      .from("appointments")
      .update({
        scheduled_at: start.toISOString(),
        end_at: new Date(start.getTime() + keepDuration * 60_000).toISOString(),
        // Left out (unchanged) when the spot has no groomer or van on it.
        worker_id: offer.worker_id ?? undefined,
        vehicle_id: offer.vehicle_id ?? undefined,
        confirmation_status: "confirmed",
        confirmation_requested_at: nowIso,
        confirmation_responded_at: nowIso,
      })
      .eq("id", entry.linked_appointment_id)
      .eq("status", "scheduled")
      .select("id");
    if (error) throw new Error(error.message);
    if (!(movedRows ?? []).length) throw new Error("Their appointment is no longer scheduled.");
    appointmentId = entry.linked_appointment_id;
  } else {
    const { data: services } = await supabaseAdmin
      .from("services")
      .select("id, name, category, duration_minutes, base_price")
      .in("id", entry.service_ids.length ? entry.service_ids : ["00000000-0000-0000-0000-000000000000"]);
    const { data: pets } = await supabaseAdmin
      .from("pets")
      .select("id, name")
      .in("id", entry.pet_ids.length ? entry.pet_ids : ["00000000-0000-0000-0000-000000000000"]);

    const lines = (pets ?? []).flatMap((pet) =>
      (services ?? []).map((service) => ({
        pet_id: pet.id as string,
        service_id: service.id as string,
        service_name_snapshot: service.name,
        pet_name_snapshot: pet.name,
        category: service.category,
        duration_minutes: service.duration_minutes,
        price: service.base_price,
      }))
    );
    const totalPrice = lines.reduce((sum, line) => sum + Number(line.price ?? 0), 0);

    const { data: inserted, error } = await supabaseAdmin
      .from("appointments")
      .insert({
        business_id: offer.business_id,
        customer_id: customer.id,
        worker_id: offer.worker_id,
        vehicle_id: offer.vehicle_id,
        pet_id: entry.pet_ids[0] ?? null,
        service_type: "multi_service",
        scheduled_at: start.toISOString(),
        end_at: end.toISOString(),
        status: "scheduled",
        notes: "Booked from the waitlist.",
        total_duration_minutes: duration,
        total_price: totalPrice,
        address_snapshot: customer.address ?? null,
        recurrence_type: "none",
        latitude: customer.latitude ?? null,
        longitude: customer.longitude ?? null,
        confirmation_status: "confirmed",
        confirmation_requested_at: nowIso,
        confirmation_responded_at: nowIso,
      })
      .select("id")
      .single();
    if (error || !inserted) throw new Error(error?.message ?? "Could not create the appointment.");
    appointmentId = inserted.id as string;

    if (lines.length) {
      const { error: lineError } = await supabaseAdmin
        .from("appointment_pet_services")
        .insert(lines.map((line) => ({ ...line, appointment_id: appointmentId })));
      if (lineError) {
        await supabaseAdmin.from("appointments").delete().eq("id", appointmentId);
        throw new Error(lineError.message);
      }
    }
  }

  await supabaseAdmin
    .from("waitlist_offers")
    .update({ appointment_id: appointmentId })
    .eq("id", offer.id);
  await supabaseAdmin
    .from("waitlist_entries")
    .update({ fulfilled_appointment_id: appointmentId })
    .eq("id", entry.id);

  // Reminder texts for the new time. Best effort: the booking stands.
  const businessName = cleanText(settings.business_name) || "your grooming business";
  const petNames = await petNamesFor(entry.pet_ids);
  const pets = petPossessiveFromNames(petNames);
  try {
    if (customer.phone) {
      await upsertAppointmentReminder({
        businessId: offer.business_id,
        customerId: customer.id,
        appointmentId,
        appointmentScheduledAt: start.toISOString(),
        customerName: firstNameOnly(cleanText(customer.name)),
        businessName,
        petPossessive: pets,
        toPhone: normalizePhone(customer.phone),
        appointmentDateTime: start,
        businessTimezone: timezoneOf(settings),
        arrivalWindowEnabled: settings.arrival_window_enabled === true,
        arrivalWindowMinutes: Number(settings.arrival_window_minutes ?? 60),
      });
    }
  } catch (error) {
    console.error("Waitlist booking: reminder queue failed:", error);
  }

  const groomerWith = groomerWithPhrase(
    await lookupGroomerFirstName({ businessId: offer.business_id, workerId: offer.worker_id })
  );
  const whenText = visitTimePhrase(start, settings);

  return {
    ...base,
    appointmentId,
    replyText: moved
      ? `You're all set! ${pets} appointment${groomerWith} has been moved to ${whenText}.`
      : `You're all set! ${pets} appointment${groomerWith} is booked for ${whenText}. See you then!`,
    push: {
      title: moved ? "Waitlist: appointment moved up" : "Booked from the waitlist",
      body: moved
        ? `${clientName} moved up to ${when}. Their old time is now open.`
        : `${clientName} took the ${when} spot.`,
      workerId: offer.worker_id,
      groomerToo: true,
      data: { route: "schedule", type: "appointment_confirmed", appointmentId },
    },
  };
}
