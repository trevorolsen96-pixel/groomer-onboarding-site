import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { pushWaitlistUpdate, DEFAULT_TIMEZONE } from "@/lib/waitlist";

// Same freshness window as /api/book/request: the email check must be recent.
const OTP_REUSE_WINDOW_MINUTES = 30;

const DATE_MODES = new Set(["asap", "days_of_week", "date_range"]);
const TIME_WINDOWS = new Set(["any", "morning", "afternoon"]);

function isDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function localToday(timezone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function addDays(isoDate: string, days: number) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// POST /api/book/waitlist -- an existing client joins the waitlist from
// the online booking page. Only clients the business already has on file
// get here (new clients go through onboarding first), so their address
// and pets are known and openings can be matched to their route.
//
// If the client already has an upcoming appointment for these pets, the
// entry becomes "move me earlier" for that appointment.
export async function POST(req: NextRequest) {
  const body = await req.json();
  const {
    businessId,
    customerId,
    petIds,
    serviceId,
    otpId,
    clientEmail,
    dateMode,
    daysOfWeek,
    earliestDate,
    latestDate,
    timeWindow,
    notes,
  } = body ?? {};

  if (!businessId || !customerId || !serviceId || !otpId || !clientEmail) {
    return NextResponse.json({ error: "Missing required fields." }, { status: 400 });
  }
  if (!Array.isArray(petIds) || petIds.length === 0) {
    return NextResponse.json({ error: "Please select at least one pet." }, { status: 400 });
  }
  if (!DATE_MODES.has(dateMode) || !TIME_WINDOWS.has(timeWindow ?? "any")) {
    return NextResponse.json({ error: "Please choose when you're available." }, { status: 400 });
  }

  const email = String(clientEmail).toLowerCase();

  // Proof the email check really happened, for this business and email.
  const { data: otpRow } = await supabaseAdmin
    .from("booking_otps")
    .select("email, business_id, used, expires_at")
    .eq("id", otpId)
    .maybeSingle();
  const otpExpiresAt = otpRow ? new Date(otpRow.expires_at).getTime() : 0;
  if (
    !otpRow ||
    !otpRow.used ||
    otpRow.business_id !== businessId ||
    otpRow.email !== email ||
    Date.now() - otpExpiresAt >= OTP_REUSE_WINDOW_MINUTES * 60 * 1000
  ) {
    return NextResponse.json(
      { error: "Email verification is missing or has expired. Please verify your email again." },
      { status: 403 }
    );
  }

  const [{ data: settings }, { data: customer }, { data: pets }, { data: service }] = await Promise.all([
    supabaseAdmin
      .from("business_settings")
      .select("online_booking_enabled, waitlist_enabled, waitlist_online_join, waitlist_default_expiry_days, sms_timezone")
      .eq("business_id", businessId)
      .maybeSingle(),
    supabaseAdmin
      .from("customers")
      .select("id, name, email, deleted")
      .eq("id", customerId)
      .eq("business_id", businessId)
      .maybeSingle(),
    supabaseAdmin
      .from("pets")
      .select("id")
      .eq("customer_id", customerId)
      .in("id", petIds),
    supabaseAdmin
      .from("services")
      .select("id, duration_minutes")
      .eq("id", serviceId)
      .eq("business_id", businessId)
      .eq("is_active", true)
      .maybeSingle(),
  ]);

  if (!settings?.online_booking_enabled || !settings.waitlist_enabled || !settings.waitlist_online_join) {
    return NextResponse.json({ error: "This groomer isn't taking waitlist sign-ups online." }, { status: 403 });
  }
  // The verified email must be this client's own.
  if (!customer || customer.deleted || String(customer.email ?? "").toLowerCase() !== email) {
    return NextResponse.json({ error: "We couldn't match your client profile." }, { status: 403 });
  }
  const validPetIds = (pets ?? []).map((p) => p.id as string);
  if (validPetIds.length === 0) {
    return NextResponse.json({ error: "Please select at least one pet." }, { status: 400 });
  }
  if (!service) {
    return NextResponse.json({ error: "Please choose a service." }, { status: 400 });
  }

  const timezone = settings.sms_timezone || DEFAULT_TIMEZONE;
  const today = localToday(timezone);

  let days: number[] = [];
  let earliest: string | null = null;
  let latest: string | null = null;
  if (dateMode === "days_of_week") {
    days = (Array.isArray(daysOfWeek) ? daysOfWeek : [])
      .map(Number)
      .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7);
    if (!days.length) {
      return NextResponse.json({ error: "Please pick at least one day of the week." }, { status: 400 });
    }
  }
  if (dateMode === "date_range") {
    earliest = isDate(earliestDate) ? earliestDate : null;
    latest = isDate(latestDate) ? latestDate : null;
    if (!earliest || !latest || latest < earliest || latest < today) {
      return NextResponse.json({ error: "Please pick a valid date range." }, { status: 400 });
    }
  }

  const durationMinutes = Math.max(15, Number(service.duration_minutes ?? 60) * validPetIds.length);
  const expiryDays = Number(settings.waitlist_default_expiry_days ?? 30);
  const expiresOn = latest ?? addDays(today, expiryDays > 0 ? expiryDays : 30);

  // Already has a booking for one of these pets? Then they want it sooner.
  const { data: upcomingLines } = await supabaseAdmin
    .from("appointment_pet_services")
    .select("appointment_id, pet_id, appointments!inner(id, scheduled_at, status, customer_id)")
    .in("pet_id", validPetIds)
    .eq("appointments.customer_id", customerId)
    .eq("appointments.status", "scheduled")
    .gt("appointments.scheduled_at", new Date().toISOString());

  type Joined = { id: string; scheduled_at: string };
  const upcoming = (upcomingLines ?? [])
    .map((line) => {
      const appt = line.appointments as unknown as Joined | Joined[] | null;
      return Array.isArray(appt) ? appt[0] : appt;
    })
    .filter((a): a is Joined => Boolean(a?.id))
    .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
  const linkedAppointmentId = upcoming[0]?.id ?? null;

  const values = {
    pet_ids: validPetIds,
    service_ids: [serviceId],
    duration_minutes: durationMinutes,
    linked_appointment_id: linkedAppointmentId,
    date_mode: dateMode,
    days_of_week: days,
    earliest_date: earliest,
    latest_date: latest,
    time_window: timeWindow ?? "any",
    notes: typeof notes === "string" && notes.trim() ? notes.trim().slice(0, 500) : null,
    expires_on: expiresOn,
  };

  // Joining again updates their existing entry instead of adding another.
  const { data: existing } = await supabaseAdmin
    .from("waitlist_entries")
    .select("id")
    .eq("business_id", businessId)
    .eq("customer_id", customerId)
    .eq("status", "active")
    .overlaps("pet_ids", validPetIds)
    .limit(1);

  const existingId = existing?.[0]?.id as string | undefined;
  const { error } = existingId
    ? await supabaseAdmin.from("waitlist_entries").update(values).eq("id", existingId)
    : await supabaseAdmin.from("waitlist_entries").insert({
        ...values,
        business_id: businessId,
        customer_id: customerId,
        source: "online",
        created_by: null,
      });

  if (error) {
    console.error("Online waitlist join failed:", error);
    return NextResponse.json({ error: "Couldn't add you to the waitlist. Please try again." }, { status: 500 });
  }

  await pushWaitlistUpdate({
    businessId,
    title: "New waitlist sign-up",
    body: `${customer.name ?? "A client"} joined the waitlist online${linkedAppointmentId ? " to move their appointment earlier" : ""}.`,
  });

  return NextResponse.json({
    ok: true,
    updated: Boolean(existingId),
    movesEarlier: Boolean(linkedAppointmentId),
    linkedAppointmentAt: upcoming[0]?.scheduled_at ?? null,
  });
}
