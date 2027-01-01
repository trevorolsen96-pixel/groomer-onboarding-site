// When a new signup's free trial ends and their first charge happens:
// 12:00 AM in their own time zone, on the first midnight after a full 14
// days. Stripe then bills at that same time every month.

const TRIAL_DAYS = 14;
const DEFAULT_TIME_ZONE = "America/Los_Angeles";

function validTimeZone(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value.trim() });
    return value.trim();
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

// How far the time zone's clock is ahead of UTC at that moment, in ms.
function offsetAt(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(ms);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const local = Date.UTC(
    get("year"), get("month") - 1, get("day"),
    get("hour"), get("minute"), get("second")
  );
  return local - Math.floor(ms / 1000) * 1000;
}

/** Unix seconds, for Stripe's `trial_end`. */
export function trialEndAtMidnight(timeZoneInput: unknown, now = Date.now()): number {
  const timeZone = validTimeZone(timeZoneInput);
  const fullTrial = now + TRIAL_DAYS * 24 * 60 * 60 * 1000;

  const local = new Date(fullTrial + offsetAt(fullTrial, timeZone));
  const nextMidnight = Date.UTC(
    local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1
  );

  // The clocks may change between then and midnight, so use the offset in
  // effect at midnight itself.
  let end = nextMidnight - offsetAt(fullTrial, timeZone);
  end = nextMidnight - offsetAt(end, timeZone);
  return Math.floor(end / 1000);
}
