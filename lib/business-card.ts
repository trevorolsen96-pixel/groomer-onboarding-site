// Wagzly's digital business card (/card/<code>).
//
// The card is unlisted: it's only reachable through a link we hand out,
// it isn't in the sitemap, and search engines are told not to index it.
// The phone number and emails are never in the page's HTML -- the page
// asks /api/card/reveal for them after Cloudflare Turnstile confirms a
// real person is looking, so bots that scrape pages get nothing.
//
// To retire a link (say it ends up somewhere it shouldn't): add a new code
// to the front of CARD_CODES, share that one, and remove the old code once
// people have the new link. Removing a code makes its link show a 404.

import fs from "node:fs";
import path from "node:path";
import { createHmac, timingSafeEqual } from "node:crypto";

export const CARD_CODES = ["epqi86jm"];

export const CARD_BASE_URL = "https://www.wagzly.com/card";

export function isValidCardCode(code: string | undefined | null): boolean {
  return Boolean(code) && CARD_CODES.includes(code as string);
}

export function cardUrl(code: string = CARD_CODES[0]): string {
  return `${CARD_BASE_URL}/${code}`;
}

export type CardPerson = {
  key: string;
  name: string;
  phone?: { e164: string; display: string };
  email: string;
};

// Only sent to the browser after the human check passes.
export const CARD_PEOPLE: CardPerson[] = [
  {
    key: "danielle",
    name: "Danielle",
    phone: { e164: "+19513731684", display: "(951) 373-1684" },
    email: "danielle@wagzly.com",
  },
  {
    key: "trevor",
    name: "Trevor",
    email: "trevor@wagzly.com",
  },
  {
    key: "support",
    name: "Wagzly Support",
    email: "support@wagzly.com",
  },
];

// Safe to show before the check: no contact details.
export const CARD_PUBLIC_PEOPLE = CARD_PEOPLE.map(({ key, name, phone }) => ({
  key,
  name,
  hasPhone: Boolean(phone),
}));

// --- Signed, short-lived link for the contact file -------------------------
// /api/card/reveal hands one out after the human check; /api/card/vcard only
// serves the file with a valid, unexpired signature, so the file can't be
// fetched by a bot that skips the check.

// Long enough that a card left open in a tab still saves.
const VCARD_LINK_TTL_MS = 12 * 60 * 60 * 1000;

function signingKey(): string {
  return `wagzly-card:${process.env.CARD_SIGNING_SECRET ?? process.env.TURNSTILE_SECRET_KEY ?? ""}`;
}

function sign(code: string, expires: number): string {
  return createHmac("sha256", signingKey())
    .update(`${code}.${expires}`)
    .digest("base64url");
}

export function vcardDownloadPath(code: string): string {
  const expires = Date.now() + VCARD_LINK_TTL_MS;
  const params = new URLSearchParams({
    code,
    expires: String(expires),
    sig: sign(code, expires),
  });
  return `/api/card/vcard?${params.toString()}`;
}

export function isValidVcardSignature(
  code: string | null,
  expiresRaw: string | null,
  sig: string | null
): boolean {
  if (!code || !expiresRaw || !sig || !isValidCardCode(code)) return false;
  const expires = Number(expiresRaw);
  if (!Number.isFinite(expires) || expires < Date.now()) return false;
  const expected = Buffer.from(sign(code, expires));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

// --- Contact file -------------------------------------------------------------

function escapeVcard(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

// vCard lines must be folded at 75 characters (continuation lines start
// with a space). Matters for the base64 photo.
function fold(line: string): string {
  if (line.length <= 75) return line;
  const parts = [line.slice(0, 75)];
  for (let i = 75; i < line.length; i += 74) {
    parts.push(" " + line.slice(i, i + 74));
  }
  return parts.join("\r\n");
}

let cachedPhoto: string | null | undefined;

function logoBase64(): string | null {
  if (cachedPhoto !== undefined) return cachedPhoto;
  try {
    cachedPhoto = fs
      .readFileSync(path.join(process.cwd(), "public/images/card/contact-photo.png"))
      .toString("base64");
  } catch {
    cachedPhoto = null;
  }
  return cachedPhoto;
}

/**
 * One contact, "Danielle" at Wagzly, holding every way to reach us:
 * Danielle's phone and email, plus Trevor's and Support's emails under
 * their own labels, and the website.
 */
export function buildVcard(): string {
  const danielle = CARD_PEOPLE.find((p) => p.key === "danielle")!;
  const others = CARD_PEOPLE.filter((p) => p.key !== "danielle");

  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `N:;${escapeVcard(danielle.name)};;;`,
    `FN:${escapeVcard(danielle.name)}`,
    "ORG:Wagzly",
  ];

  if (danielle.phone) {
    lines.push(`TEL;TYPE=CELL,VOICE:${danielle.phone.e164}`);
  }
  lines.push(`EMAIL;TYPE=INTERNET,WORK:${danielle.email}`);

  // itemN.X-ABLabel gives each extra email its own label in iPhone Contacts.
  others.forEach((person, index) => {
    const item = `item${index + 1}`;
    lines.push(`${item}.EMAIL;TYPE=INTERNET:${person.email}`);
    lines.push(`${item}.X-ABLabel:${escapeVcard(person.name)}`);
  });

  lines.push("URL;TYPE=WORK:https://www.wagzly.com");
  lines.push(
    `NOTE:${escapeVcard("Wagzly: mobile grooming software. Get the app at wagzly.com")}`
  );

  const photo = logoBase64();
  if (photo) lines.push(`PHOTO;ENCODING=b;TYPE=PNG:${photo}`);

  lines.push("END:VCARD");
  return lines.map(fold).join("\r\n") + "\r\n";
}
