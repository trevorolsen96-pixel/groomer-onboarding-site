import { NextResponse } from "next/server";
import { supabaseAdmin } from "../../../../lib/supabase-admin";
import { verifyCronRequest } from "../../../../lib/cron-auth";
import {
  resolveAdminProfileIds,
  sendPushToProfilesAsync,
} from "../../../../lib/push-notification";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Runs every hour on the hour (vercel.json). Each business is alerted once,
// in the hour starting at SEND_HOUR in its own time zone, about every active
// pet (of an active client) whose birthday is today there.
const SEND_HOUR = 8;
const DEFAULT_TIMEZONE = "America/Los_Angeles";

function localDate(timezone: string, now: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour") };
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

export async function GET(request: Request) {
  const unauthorized = verifyCronRequest(request);
  if (unauthorized) return unauthorized;

  try {
    // Only businesses with a phone signed in can get an alert.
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
    let businessesInWindow = 0;
    let alertsSent = 0;

    for (const businessId of businessIds) {
      let today;
      try {
        today = localDate(timezoneByBusiness.get(businessId) || DEFAULT_TIMEZONE, now);
      } catch {
        today = localDate(DEFAULT_TIMEZONE, now);
      }
      if (today.hour !== SEND_HOUR) continue;
      businessesInWindow++;

      const { data: pets, error: petsError } = await supabaseAdmin
        .from("pets")
        .select("id, name, birthday, customer_id, customers!inner(name, is_active, deleted)")
        .eq("business_id", businessId)
        .eq("is_active", true)
        .eq("deleted", false)
        .not("birthday", "is", null)
        .eq("customers.is_active", true)
        .eq("customers.deleted", false);
      if (petsError) {
        console.error("[pet-birthdays] pets query failed:", businessId, petsError.message);
        continue;
      }

      const birthdayPets: BirthdayPet[] = (pets ?? [])
        .filter((pet) =>
          isBirthdayOn(String(pet.birthday), today.year, today.month, today.day)
        )
        .map((pet) => {
          const customer = (Array.isArray(pet.customers) ? pet.customers[0] : pet.customers) as
            | { name?: string | null }
            | null;
          const bornYear = Number(String(pet.birthday).slice(0, 4));
          const turns = today.year - bornYear;
          return {
            id: String(pet.id),
            name: String(pet.name ?? "").trim() || "A pet",
            customerId: String(pet.customer_id),
            clientName: String(customer?.name ?? "").trim(),
            turns: turns > 0 ? turns : null,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));

      if (!birthdayPets.length) continue;

      // Birthdays are for whoever runs the business, not every groomer.
      const profileIds = await resolveAdminProfileIds(businessId);
      if (!profileIds.length) continue;

      const alert = buildAlert(birthdayPets);
      await sendPushToProfilesAsync({ businessId, profileIds, ...alert });
      alertsSent++;
    }

    return NextResponse.json({
      ok: true,
      businessesChecked: businessIds.length,
      businessesInWindow,
      alertsSent,
    });
  } catch (error) {
    console.error("[pet-birthdays] failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed." },
      { status: 500 }
    );
  }
}
