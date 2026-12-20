import fs from "node:fs";
import path from "node:path";
import { isValidCardCode } from "@/lib/business-card";
import {
  OG_IMAGE_SIZE,
  renderBusinessLogoOgImage,
  renderGenericOgImage,
} from "@/lib/og-image";

// The preview shown when the card's link is texted or posted.

export const runtime = "nodejs";
export const alt = "Wagzly contact card";
export const size = OG_IMAGE_SIZE;
export const contentType = "image/png";

export default async function Image({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  if (!isValidCardCode(code)) return renderGenericOgImage();

  const logo = fs
    .readFileSync(path.join(process.cwd(), "public/images/logo/WagzlyCompact1.png"))
    .toString("base64");

  return renderBusinessLogoOgImage(
    "Wagzly",
    `data:image/png;base64,${logo}`,
    "Contact card · Tap to save our info"
  );
}
