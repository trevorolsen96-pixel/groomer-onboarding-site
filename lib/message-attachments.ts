// Shared by everything that puts a file in the private message-attachments
// bucket: 1:1 photo sends, mass message pictures, and incoming MMS media.

import sharp from "sharp";
import { supabaseAdmin } from "./supabase-admin";
import { smsSegments, normalizeSmsText } from "./sms-text";

export const ATTACHMENT_BUCKET = "message-attachments";
const ATTACHMENT_LINK_TTL_SECONDS = 72 * 60 * 60; // 72 hours

const MAX_PHOTO_DIMENSION = 1600;
const PHOTO_LINK_BASE = "https://www.wagzly.com/p/";

export const PHOTO_CAPTION_TOO_LONG =
  "Your photo caption is too long to send. Please shorten it and try again.";

// ── Outgoing photos ──────────────────────────────────────────────────

function extensionForFileName(fileName: string) {
  const match = /\.([a-zA-Z0-9]+)$/.exec(fileName);
  const ext = (match?.[1] ?? "jpg").toLowerCase();
  return ext === "jpeg" ? "jpg" : ext;
}

function contentTypeForExtension(ext: string) {
  switch (ext) {
    case "png":
      return "image/png";
    case "heic":
      return "image/heic";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    default:
      return "image/jpeg";
  }
}

/**
 * Turns PNG/WebP pictures (and anything oversized) into a reasonably sized
 * JPEG. The app compresses JPEGs before upload, but a PNG -- which is what
 * most holiday cards and flyers are -- skips that and lands at 2-3 MB.
 * GIFs are left alone so they keep moving. If the picture can't be read,
 * the original is kept: a big photo beats a failed send.
 */
export async function shrinkPhoto(
  bytes: Buffer,
  ext: string
): Promise<{ bytes: Buffer; ext: string }> {
  if (ext === "gif") return { bytes, ext };

  try {
    const meta = await sharp(bytes).metadata();
    if (meta.format === "gif") return { bytes, ext: "gif" };

    const oversized =
      Math.max(meta.width ?? 0, meta.height ?? 0) > MAX_PHOTO_DIMENSION;
    if (meta.format === "jpeg" && !oversized) return { bytes, ext: "jpg" };

    const jpeg = await sharp(bytes)
      .rotate() // bake in the camera orientation, which re-encoding drops
      .resize({
        width: MAX_PHOTO_DIMENSION,
        height: MAX_PHOTO_DIMENSION,
        fit: "inside",
        withoutEnlargement: true,
      })
      .flatten({ background: "#ffffff" }) // JPEG has no transparency
      .jpeg({ quality: 82 })
      .toBuffer();

    return { bytes: jpeg, ext: "jpg" };
  } catch (error) {
    console.error("Couldn't shrink photo, keeping the original:", error);
    return { bytes, ext };
  }
}

// `folder` is the conversation id for a 1:1 photo, "broadcasts" for a mass
// message (one stored copy shared by every recipient). Paths always start
// with the business id -- /api/messages/attachment-url relies on that.
export async function uploadMessagePhoto({
  businessId,
  folder,
  imageBase64,
  imageFileName,
}: {
  businessId: string;
  folder: string;
  imageBase64: string;
  imageFileName: string;
}): Promise<{ path: string }> {
  const { bytes, ext } = await shrinkPhoto(
    Buffer.from(imageBase64, "base64"),
    extensionForFileName(imageFileName || "photo.jpg")
  );

  const path = `${businessId}/${folder}/${uniqueFileName(ext)}`;

  const { error: uploadError } = await supabaseAdmin.storage
    .from(ATTACHMENT_BUCKET)
    .upload(path, bytes, {
      contentType: contentTypeForExtension(ext),
      upsert: false,
    });

  if (uploadError) {
    throw new Error(`Unable to upload photo: ${uploadError.message}`);
  }

  return { path };
}

function uniqueFileName(ext: string) {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
}

const SHORT_ID_ALPHABET =
  "23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ"; // no 0/O/1/l/i — avoids ambiguous characters if anyone types it manually
const SHORT_ID_LENGTH = 8;

function randomShortId(): string {
  let id = "";
  for (let i = 0; i < SHORT_ID_LENGTH; i++) {
    id += SHORT_ID_ALPHABET[
      Math.floor(Math.random() * SHORT_ID_ALPHABET.length)
    ];
  }
  return id;
}

// Wraps a private storage path in a short, branded wagzly.com/p/<id> link
// that shows the file on each click — see app/p/[id]/route.ts. "https://www.wagzly.com/p/" + 8 chars is ~34
// characters total, comfortably inside one 160-character SMS segment even
// with a caption in front of it.
export async function createShortLink({
  businessId,
  attachmentPath,
  ttlSeconds = ATTACHMENT_LINK_TTL_SECONDS,
}: {
  businessId: string;
  attachmentPath: string;
  ttlSeconds?: number;
}): Promise<{ url: string; expiresAt: string }> {
  const expiresAt = new Date(
    Date.now() + ttlSeconds * 1000
  ).toISOString();

  // Astronomically unlikely to collide (56^8 ids), but guard against it
  // anyway rather than silently overwriting someone else's link.
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = randomShortId();

    const { error } = await supabaseAdmin.from("message_attachment_links").insert({
      id,
      business_id: businessId,
      attachment_path: attachmentPath,
      expires_at: expiresAt,
    });

    if (!error) {
      return { url: `${PHOTO_LINK_BASE}${id}`, expiresAt };
    }

    if (error.code !== "23505") {
      // Not a unique-violation — no point retrying.
      throw new Error(`Unable to create photo link: ${error.message}`);
    }
  }

  throw new Error("Unable to create photo link: too many collisions.");
}

/** The literal text sent for a photo: caption, then the link. */
export function photoMessageText(caption: string, url: string) {
  const clean = normalizeSmsText(caption).trim();
  return clean ? `${clean}\n${url}` : `Photo: ${url}`;
}

/** Same length as a real link, for pricing a message before it's sent. */
export const PLACEHOLDER_PHOTO_LINK = `${PHOTO_LINK_BASE}${"x".repeat(SHORT_ID_LENGTH)}`;

export function photoMessageSegments(caption: string) {
  return smsSegments(photoMessageText(caption, PLACEHOLDER_PHOTO_LINK));
}

const PHOTO_MESSAGE_PATTERN =
  /^(?:Photo: |([\s\S]*)\n)https:\/\/www\.wagzly\.com\/p\/([A-Za-z0-9]{8})$/;

/** Splits photoMessageText() back into caption and link id. */
export function parsePhotoMessageText(
  text: string
): { caption: string | null; linkId: string } | null {
  const match = PHOTO_MESSAGE_PATTERN.exec(text);
  return match ? { caption: match[1] || null, linkId: match[2] } : null;
}

/**
 * The attachment fields for a queued photo text, so a mass message picture
 * shows as a picture in each client's thread instead of a bare link.
 */
export async function attachmentFieldsForText(businessId: string, text: string) {
  const parsed = parsePhotoMessageText(text);
  if (!parsed) return null;

  const { data: link } = await supabaseAdmin
    .from("message_attachment_links")
    .select("attachment_path, expires_at")
    .eq("id", parsed.linkId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (!link) return null;

  return {
    attachment_path: link.attachment_path as string,
    attachment_expires_at: link.expires_at as string,
    attachment_caption: parsed.caption,
  };
}

// ── Incoming media ───────────────────────────────────────────────────

export type TelnyxMedia = { url?: string; content_type?: string };
export type StoredMedia = { path: string; label: string };

const INBOUND_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heic",
  "image/gif": "gif",
  "video/3gpp": "3gp",
  "video/3gpp2": "3g2",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "audio/amr": "amr",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "text/vcard": "vcf",
  "text/x-vcard": "vcf",
  "application/pdf": "pdf",
};

function mimeOnly(contentType: string) {
  return contentType.split(";")[0].trim().toLowerCase();
}

export function extensionForInbound(contentType: string) {
  const mime = mimeOnly(contentType);
  return (
    INBOUND_EXTENSIONS[mime] ??
    (mime.startsWith("image/") ? "jpg" : mime.startsWith("video/") ? "mp4" : "bin")
  );
}

/** What stands in for the text when a file arrives with no caption. */
export function labelForInbound(contentType: string) {
  const mime = mimeOnly(contentType);
  if (mime.startsWith("image/")) return "📷 Photo";
  if (mime.startsWith("video/")) return "🎥 Video";
  return "📎 Attachment";
}

// Phones wrap an MMS in layout instructions, and sometimes repeat the text
// as a file. Neither is something the client meant to send.
export function isRealAttachment(item: TelnyxMedia) {
  const mime = mimeOnly(item?.content_type ?? "");
  return (
    (item?.url ?? "").trim().length > 0 &&
    mime !== "application/smil" &&
    mime !== "text/plain"
  );
}

const MAX_INBOUND_FILES = 10;

// Telnyx hosts inbound MMS media at a temporary URL that isn't guaranteed to
// stay available indefinitely, so we pull it down immediately and re-host it
// in our own private bucket. Every file is kept, in the order sent; one that
// can't be fetched is skipped rather than losing the others.
export async function storeInboundMedia({
  businessId,
  conversationId,
  media,
}: {
  businessId: string;
  conversationId: string;
  media: TelnyxMedia[];
}): Promise<StoredMedia[]> {
  const files = media.filter(isRealAttachment).slice(0, MAX_INBOUND_FILES);

  const stored = await Promise.all(
    files.map(async (item): Promise<StoredMedia | null> => {
      try {
        const res = await fetch(item.url as string);
        if (!res.ok) {
          console.error("Inbound MMS media returned", res.status);
          return null;
        }

        const bytes = Buffer.from(await res.arrayBuffer());
        const contentType =
          mimeOnly(item.content_type || res.headers.get("content-type") || "") ||
          "image/jpeg";
        const path = `${businessId}/${conversationId}/${uniqueFileName(
          extensionForInbound(contentType)
        )}`;

        const { error } = await supabaseAdmin.storage
          .from(ATTACHMENT_BUCKET)
          .upload(path, bytes, { contentType, upsert: false });

        if (error) {
          console.error("Failed to store inbound MMS media:", error.message);
          return null;
        }

        return { path, label: labelForInbound(contentType) };
      } catch (error) {
        console.error("Failed to download inbound MMS media:", error);
        return null;
      }
    })
  );

  return stored.filter((item): item is StoredMedia => item !== null);
}
