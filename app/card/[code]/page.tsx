import type { Metadata } from "next";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import {
  CARD_PUBLIC_PEOPLE,
  cardUrl,
  isValidCardCode,
} from "@/lib/business-card";
import BusinessCard from "./BusinessCard";

// Wagzly's digital business card. Unlisted: only reachable through the link
// we hand out (see lib/business-card.ts), never indexed.

const title = "Wagzly · Contact card";
const description =
  "Save Wagzly's contact info, get in touch, or pass this card along.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: { index: false, follow: false },
  },
  openGraph: {
    title: "Wagzly",
    description: "Tap to save our contact info.",
    siteName: "Wagzly",
    type: "profile",
  },
  twitter: {
    card: "summary_large_image",
    title: "Wagzly",
    description: "Tap to save our contact info.",
  },
};

export default async function CardPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  if (!isValidCardCode(code)) notFound();

  const url = cardUrl(code);
  const qrSvg = await QRCode.toString(url, {
    type: "svg",
    margin: 0,
    errorCorrectionLevel: "M",
    color: { dark: "#2e2430", light: "#ffffff" },
  });

  return (
    <BusinessCard
      code={code}
      cardUrl={url}
      qrSvg={qrSvg}
      people={CARD_PUBLIC_PEOPLE}
      turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? ""}
    />
  );
}
