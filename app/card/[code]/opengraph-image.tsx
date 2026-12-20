import fs from "node:fs";
import path from "node:path";
import { ImageResponse } from "next/og";
import { isValidCardCode } from "@/lib/business-card";
import { OG_IMAGE_SIZE, renderGenericOgImage } from "@/lib/og-image";

// The preview shown when the card's link is texted or posted: a bold
// "business card" on a rose background, readable even as a small thumbnail.

export const runtime = "nodejs";
export const alt = "Wagzly contact card";
export const size = OG_IMAGE_SIZE;
export const contentType = "image/png";

type FontWeight = 600 | 800;

// The site's font (Plus Jakarta Sans), fetched from Google Fonts. Satori
// needs TTF, which the CSS API serves when no browser user agent is sent.
// If the fetch fails the image still renders in the built-in font.
async function loadFont(weight: FontWeight): Promise<ArrayBuffer | null> {
  try {
    const css = await (
      await fetch(
        `https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@${weight}&display=swap`
      )
    ).text();
    const url = css.match(/src: url\((.+?)\) format\('(?:truetype|opentype)'\)/)?.[1];
    if (!url) return null;
    const response = await fetch(url);
    return response.ok ? await response.arrayBuffer() : null;
  } catch {
    return null;
  }
}

function Chip({ label, last = false }: { label: string; last?: boolean }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        height: 60,
        padding: "0 30px",
        marginRight: last ? 0 : 14,
        borderRadius: 9999,
        background: "#f6eef1",
        color: "#a96f84",
        fontSize: 28,
        fontWeight: 800,
      }}
    >
      {label}
    </div>
  );
}

export default async function Image({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  if (!isValidCardCode(code)) return renderGenericOgImage();

  const logo = `data:image/png;base64,${fs
    .readFileSync(path.join(process.cwd(), "public/images/logo/WagzlyCompact1.png"))
    .toString("base64")}`;

  const [semibold, extrabold] = await Promise.all([loadFont(600), loadFont(800)]);
  const fonts: {
    name: string;
    data: ArrayBuffer;
    weight: FontWeight;
    style: "normal";
  }[] = [];
  if (semibold) fonts.push({ name: "Jakarta", data: semibold, weight: 600, style: "normal" });
  if (extrabold) fonts.push({ name: "Jakarta", data: extrabold, weight: 800, style: "normal" });

  return new ImageResponse(
    (
      <div
        style={{
          height: "100%",
          width: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          position: "relative",
          fontFamily: fonts.length ? "Jakarta" : undefined,
          background: "linear-gradient(135deg, #d9a8b9 0%, #c58fa1 45%, #a96f84 100%)",
        }}
      >
        {/* Soft background shapes */}
        <div
          style={{
            position: "absolute",
            top: -160,
            left: -120,
            width: 480,
            height: 480,
            borderRadius: 9999,
            background: "#ffffff",
            opacity: 0.14,
            display: "flex",
          }}
        />
        <div
          style={{
            position: "absolute",
            bottom: -200,
            right: -140,
            width: 560,
            height: 560,
            borderRadius: 9999,
            background: "#b9a6c8",
            opacity: 0.35,
            display: "flex",
          }}
        />

        {/* The card */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            width: 1000,
            height: 430,
            padding: "0 56px",
            borderRadius: 44,
            background: "#ffffff",
            boxShadow: "0 40px 90px rgba(46, 36, 48, 0.35)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 300,
              height: 300,
              borderRadius: 40,
              background: "#ffffff",
              border: "2px solid #e9dce2",
              flexShrink: 0,
            }}
          >
            <img src={logo} alt="" width={260} height={260} style={{ display: "flex" }} />
          </div>

          <div style={{ display: "flex", flexDirection: "column", marginLeft: 56 }}>
            <div
              style={{
                display: "flex",
                fontSize: 30,
                fontWeight: 800,
                letterSpacing: 4,
                color: "#a96f84",
                textTransform: "uppercase",
              }}
            >
              Contact card
            </div>
            <div
              style={{
                display: "flex",
                marginTop: 6,
                fontSize: 104,
                fontWeight: 800,
                letterSpacing: -3,
                lineHeight: 1.05,
                color: "#2e2430",
              }}
            >
              Wagzly
            </div>
            <div
              style={{
                display: "flex",
                marginTop: 8,
                fontSize: 36,
                fontWeight: 600,
                color: "#7a6b74",
              }}
            >
              Mobile grooming software
            </div>
            <div style={{ display: "flex", marginTop: 34 }}>
              <Chip label="Call" />
              <Chip label="Text" />
              <Chip label="Email" />
              <Chip label="Save" last />
            </div>
          </div>
        </div>
      </div>
    ),
    { ...OG_IMAGE_SIZE, fonts }
  );
}
