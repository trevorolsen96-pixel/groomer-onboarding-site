import { NextResponse } from "next/server";
import { supabaseAdmin } from "../../../../lib/supabase-admin";
import { verifyCronRequest } from "../../../../lib/cron-auth";
import {
  resolveAdminProfileIds,
  sendPushToProfilesAsync,
} from "../../../../lib/push-notification";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Runs every 15 minutes (vercel.json). Each admin gets one alert a day at
// the time they picked in the app (default 8:00 AM), in the business's time
// zone, listing every active pet (of an active client) with a birthday that
// day. Admins can turn it off. pet_birthday_alert_runs makes sure nobody gets
// the same day twice; a missed run is made up later, but never more than
// CATCH_UP_MINUTES after the chosen time.
const DEFAULT_TIME = "08:00";
const DEFAULT_TIMEZONE = "America/Los_Angeles";
const CATCH_UP_MINUTES = 120;

function timeToMinutes(value: string | null | undefined) {
  const [h, m] = String(value || DEFAULT_TIME).split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 8 * 60;
  return h * 60 + m;
}

function localDate(timezone: string, now: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    minutes: get("hour") * 60 + get("minute"),
  };
}

function isLeapYear(year: number) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

// A Feb 29 birthday is celebrated on Feb 28 in other years (same as the app).
function isBirthdayOn(birthday: string, year: number, month: number, day: number) {
  const [, m, d] = birthday.split("-").map(Number);
  if (!m || !d) return false;
  const celebrated = m === 2 && d === 29 && !isLeapYear(year) ? 28 : d;
  return m === month && celebrated === day;
}

type BirthdayPet = {
  id: string;
  name: string;
  customerId: string;
  clientName: string;
  turns: number | null;
};

function joinNames(names: string[]) {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
}

function buildAlert(pets: BirthdayPet[]): {
  title: string;
  body: string;
  data: Record<string, string>;
} {
  if (pets.length === 1) {
    const pet = pets[0];
    const owner = pet.clientName ? `${pet.clientName}'s ` : "";
    const age = pet.turns ? ` turns ${pet.turns}` : " has a birthday";
    return {
      title: `🎂 ${pet.name}'s Birthday`,
      body: `${owner}${pet.name}${age} today.`,
      data: {
        type: "pet_birthday",
        route: "birthdays",
        petId: pet.id,
        customerId: pet.customerId,
      },
    };
  }
  return {
    title: `🎂 ${pets.length} Pet Birthdays Today`,
    body: `${joinNames(pets.map((p) => p.name))} have birthdays today.`,
    data: { type: "pet_birthday", route: "birthdays" },
  };
}

async function birthdaysToday(
  businessId: string,
  today: { year: number; month: number; day: number }
): Promise<BirthdayPet[] | null> {
  const { data: pets, error } = await supabaseAdmin
    .from("pets")
    .select("id, name, birthday, customer_id, customers!inner(name, is_active, deleted)")
    .eq("business_id", businessId)
    .eq("is_active", true)
    .eq("deleted", false)
    .not("birthday", "is", null)
    .eq("customers.is_active", true)
    .eq("customers.deleted", false);
  if (error) {
    console.error("[pet-birthdays] pets query failed:", businessId, error.message);
    return null;
  }

  return (pets ?? [])
    .filter((pet) => isBirthdayOn(String(pet.birthday), today.year, today.month, today.day))
    .map((pet) => {
      const customer = (Array.isArray(pet.customers) ? pet.customers[0] : pet.customers) as
        | { name?: string | null }
        | null;
      const turns = today.year - Number(String(pet.birthday).slice(0, 4));
      return {
        id: String(pet.id),
        name: String(pet.name ?? "").trim() || "A pet",
        customerId: String(pet.customer_id),
        clientName: String(customer?.name ?? "").trim(),
        turns: turns > 0 ? turns : null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function GET(request: Request) {
  const unauthorized = verifyCronRequest(request);
  if (unauthorized) return unauthorized;

  try {
    // Only admins with a phone signed in can get an alert.
    const { data: tokenRows, error: tokenError } = await supabaseAdmin
      .from("user_push_tokens")
      .select("business_id");
    if (tokenError) throw new Error(tokenError.message);

    const businessIds = Array.from(
      new Set(
        (tokenRows ?? [])
          .map((row) => String(row.business_id ?? "").trim())
          .filter(Boolean)
      )
    );

    const { data: settingsRows } = businessIds.length
      ? await supabaseAdmin
          .from("business_settings")
          .select("business_id, sms_timezone")
          .in("business_id", businessIds)
      : { data: [] as { business_id: string; sms_timezone: string | null }[] };

    const timezoneByBusiness = new Map<string, string>();
    for (const row of settingsRows ?? []) {
      const tz = String(row.sms_timezone ?? "").trim();
      if (tz) timezoneByBusiness.set(String(row.business_id), tz);
    }

    const now = new Date();
    let alertsSent = 0;

    for (const businessId of businessIds) {
      let today;
      try {
        today = localDate(timezoneByBusiness.get(businessId) || DEFAULT_TIMEZONE, now);
      } catch {
        today = localDate(DEFAULT_TIMEZONE, now);
      }
      const localDay = `${today.year}-${String(today.month).padStart(2, "0")}-${String(
        today.day
      ).padStart(2, "0")}`;

      // Birthdays are for whoever runs the business, not every groomer.
      const adminIds = await resolveAdminProfileIds(businessId);
      if (!adminIds.length) continue;

      const { data: prefRows, error: prefError } = await supabaseAdmin
        .from("notification_preferences")
        .select("profile_id, pet_birthday_alerts, pet_birthday_alert_time")
        .in("profile_id", adminIds);
      if (prefError) {
        console.error("[pet-birthdays] preferences query failed:", businessId, prefError.message);
        continue;
      }
      const prefByProfile = new Map((prefRows ?? []).map((row) => [String(row.profile_id), row]));

      const due = adminIds.filter((profileId) => {
        const pref = prefByProfile.get(profileId);
        if (pref && pref.pet_birthday_alerts === false) return false;
        const late = today.minutes - timeToMinutes(pref?.pet_birthday_alert_time);
        return late >= 0 && late < CATCH_UP_MINUTES;
      });
      if (!due.length) continue;

      const { data: doneRows } = await supabaseAdmin
        .from("pet_birthday_alert_runs")
        .select("profile_id")
        .eq("local_date", localDay)
        .in("profile_id", due);
      const done = new Set((doneRows ?? []).map((row) => String(row.profile_id)));
      const pending = due.filter((profileId) => !done.has(profileId));
      if (!pending.length) continue;

      const pets = await birthdaysToday(businessId, today);
      if (pets === null) continue;

      for (const profileId of pending) {
        // Claim the day first; a duplicate key means another run already sent it.
        const { error: claimError } = await supabaseAdmin
          .from("pet_birthday_alert_runs")
          .insert({ profile_id: profileId, local_date: localDay });
        if (claimError) continue;
        if (!pets.length) continue;

        await sendPushToProfilesAsync({ businessId, profileIds: [profileId], ...buildAlert(pets) });
        alertsSent++;
      }
    }

    return NextResponse.json({ ok: true, businessesChecked: businessIds.length, alertsSent });
  } catch (error) {
    console.error("[pet-birthdays] failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed." },
      { status: 500 }
    );
  }
}
