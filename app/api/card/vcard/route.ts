import { NextResponse } from "next/server";
import { buildVcard, isValidVcardSignature } from "@/lib/business-card";

// The business card's contact file. Only served with the short-lived signed
// link that /api/card/reveal hands out after the human check.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const ok = isValidVcardSignature(
    url.searchParams.get("code"),
    url.searchParams.get("expires"),
    url.searchParams.get("sig")
  );

  if (!ok) {
    return NextResponse.json(
      { error: "This link has expired. Open the card again and tap Save contact." },
      { status: 403 }
    );
  }

  // iPhones open a contact file shown "inline" straight into the
  // "Create New Contact" sheet; other browsers download it.
  const userAgent = request.headers.get("user-agent") ?? "";
  const isApple = /iPhone|iPad|iPod/i.test(userAgent);

  return new NextResponse(buildVcard(), {
    headers: {
      "Content-Type": "text/vcard; charset=utf-8",
      "Content-Disposition": `${isApple ? "inline" : "attachment"}; filename="Danielle - Wagzly.vcf"`,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
