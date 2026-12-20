import { NextResponse } from "next/server";
import {
  CARD_PEOPLE,
  isValidCardCode,
  vcardDownloadPath,
} from "@/lib/business-card";
import { verifyTurnstileToken } from "@/lib/turnstile";

// Hands the business card's phone number and emails to a real person.
// The card page calls this once Cloudflare Turnstile has checked them.
export async function POST(request: Request) {
  let body: { code?: unknown; turnstileToken?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }

  const code = typeof body.code === "string" ? body.code : "";
  const turnstileToken =
    typeof body.turnstileToken === "string" ? body.turnstileToken : "";

  if (!isValidCardCode(code)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const forwardedFor = request.headers.get("x-forwarded-for");
  const remoteIp = forwardedFor?.split(",")[0]?.trim() || null;
  const isHuman = await verifyTurnstileToken(turnstileToken, remoteIp);
  if (!isHuman) {
    return NextResponse.json(
      { error: "We couldn't confirm you're not a bot. Please refresh and try again." },
      { status: 403 }
    );
  }

  return NextResponse.json(
    {
      people: CARD_PEOPLE,
      vcardUrl: vcardDownloadPath(code),
    },
    { headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } }
  );
}
