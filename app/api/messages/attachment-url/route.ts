import { NextResponse } from "next/server";
import { createShortLink } from "../../../../lib/message-attachments";
import { supabaseAdmin } from "../../../../lib/supabase-admin";

const ATTACHMENT_BUCKET = "message-attachments";
// Short-lived on purpose — this is only used to render the image inline in
// the app's own message history right now, not to hand out a long-lived
// link. The customer-facing link sent by SMS has its own separate 72-hour
// expiry set at send time in /api/messages/send.
const VIEW_LINK_TTL_SECONDS = 60 * 60; // 1 hour

function cleanText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export async function GET(request: Request) {
  try {
    const authHeader = request.headers.get("authorization") ?? "";
    const token = authHeader.replace("Bearer ", "").trim();

    if (!token) {
      return NextResponse.json({ error: "Not signed in." }, { status: 401 });
    }

    const { data: userData, error: userError } =
      await supabaseAdmin.auth.getUser(token);

    if (userError || !userData.user) {
      return NextResponse.json({ error: "Not signed in." }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const businessId = cleanText(searchParams.get("businessId"));
    const path = cleanText(searchParams.get("path"));

    if (!businessId || !path) {
      return NextResponse.json(
        { error: "Missing businessId or path." },
        { status: 400 }
      );
    }

    const { data: profile, error: profileError } = await supabaseAdmin
      .from("profiles")
      .select("business_id")
      .eq("id", userData.user.id)
      .maybeSingle();

    if (profileError || !profile || profile.business_id !== businessId) {
      return NextResponse.json({ error: "Not authorized." }, { status: 403 });
    }

    // Every attachment path is namespaced as `{businessId}/...` at upload
    // time — this stops one business from requesting a signed link for
    // another business's photo just by guessing/passing a different path.
    if (!path.startsWith(`${businessId}/`)) {
      return NextResponse.json({ error: "Not authorized." }, { status: 403 });
    }

    // The type is read from the stored file, not its name: videos received
    // before 2026-12-29 were all saved as ".jpg".
    const bucket = supabaseAdmin.storage.from(ATTACHMENT_BUCKET);
    const [{ data: signedData, error: signError }, { data: info }] =
      await Promise.all([
        bucket.createSignedUrl(path, VIEW_LINK_TTL_SECONDS),
        bucket.info(path),
      ]);

    if (signError || !signedData?.signedUrl) {
      return NextResponse.json(
        { error: signError?.message ?? "Unable to load photo." },
        { status: 400 }
      );
    }

    const contentType = info?.contentType ?? null;

    // Pictures are drawn inside the app. Anything else opens in a browser
    // view, so it gets a wagzly.com page (which also converts videos phones
    // can't play) instead of a raw storage address.
    if (contentType && !contentType.startsWith("image/")) {
      const link = await createShortLink({
        businessId,
        attachmentPath: path,
        ttlSeconds: VIEW_LINK_TTL_SECONDS,
      });
      return NextResponse.json({ ok: true, url: link.url, contentType });
    }

    return NextResponse.json({
      ok: true,
      url: signedData.signedUrl,
      contentType,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Unable to load photo.",
      },
      { status: 400 }
    );
  }
}
