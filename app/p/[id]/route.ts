import { NextRequest, NextResponse } from "next/server";
import { ATTACHMENT_BUCKET } from "../../../lib/message-attachments";
import { ensurePlayableVideo, playableVideoPath } from "../../../lib/playable-video";
import { supabaseAdmin } from "../../../lib/supabase-admin";

// The first time a video is opened it may need converting.
export const maxDuration = 60;

// Only has to last for the one fetch below. The file is passed through this
// route, so the storage address never reaches the person's browser.
const SIGNED_URL_TTL_SECONDS = 5 * 60;

// Shown in the browser as they are. Anything else is only ever offered as a
// download: these files come from strangers' phones, and a web page or SVG
// among them must not run as part of wagzly.com.
const VIEWABLE = /^(image\/(jpeg|png|gif|webp|heic|heif|bmp)|video\/[\w.+-]+|audio\/[\w.+-]+|application\/pdf)$/;

function page(title: string, body: string, status = 200) {
  return new NextResponse(
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>${title}</title>
    <style>
      body { font-family: -apple-system, sans-serif; background: #FBF7F8; color: #2E2430; display: flex; align-items: center; justify-content: center; min-height: 100vh; min-height: 100dvh; margin: 0; text-align: center; padding: 24px; box-sizing: border-box; }
      div { max-width: 320px; }
      h1 { font-size: 20px; margin-bottom: 8px; }
      p { color: #7A6B74; line-height: 1.4; }
      video { width: 420px; max-width: 100%; max-height: 85vh; border-radius: 16px; background: #000; }
      [hidden] { display: none; }
    </style>
  </head>
  <body>${body}</body>
</html>`,
    {
      status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    }
  );
}

function expiredPage() {
  return page(
    "Link expired",
    `<div>
      <h1>This link has expired</h1>
      <p>Links only work for a limited time. Please ask for a new one.</p>
    </div>`,
    410
  );
}

// Converts first, then plays, so the wait shows a message, not a black box.
const VIDEO_BODY = `<div id="note"><h1>Getting the video ready…</h1><p>This can take a few seconds.</p></div>
    <video id="video" controls playsinline hidden></video>
    <script>
      const note = document.getElementById("note");
      const video = document.getElementById("video");
      function fail() {
        video.hidden = true;
        note.hidden = false;
        note.innerHTML = "<h1>This video can't be played</h1><p>Please ask for it to be sent again.</p>";
      }
      video.addEventListener("error", fail);
      fetch("?prepare=1").then((r) => {
        if (!r.ok) return fail();
        video.src = "?file=1";
        note.hidden = true;
        video.hidden = false;
      }).catch(fail);
    </script>`;

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;

  const { data: link, error } = await supabaseAdmin
    .from("message_attachment_links")
    .select("attachment_path, expires_at")
    .eq("id", id)
    .maybeSingle();

  if (error || !link || new Date(link.expires_at).getTime() <= Date.now()) {
    return expiredPage();
  }

  const bucket = supabaseAdmin.storage.from(ATTACHMENT_BUCKET);
  const { data: info } = await bucket.info(link.attachment_path);
  const isVideo = (info?.contentType ?? "").startsWith("video/");
  const params = req.nextUrl.searchParams;

  if (isVideo && params.has("prepare")) {
    try {
      await ensurePlayableVideo(link.attachment_path);
      return NextResponse.json({ ok: true });
    } catch (convertError) {
      console.error("[p] video conversion failed:", convertError);
      return NextResponse.json({ ok: false }, { status: 422 });
    }
  }

  if (isVideo && !params.has("file")) return page("Video", VIDEO_BODY);

  const { data: signed } = await bucket.createSignedUrl(
    isVideo ? playableVideoPath(link.attachment_path) : link.attachment_path,
    SIGNED_URL_TTL_SECONDS
  );
  if (!signed?.signedUrl) return expiredPage();

  // iPhones only play video from servers that honor Range requests.
  const range = req.headers.get("range");
  const file = await fetch(signed.signedUrl, {
    // Uncompressed, so the length passed along below is the real one.
    headers: { "accept-encoding": "identity", ...(range ? { range } : {}) },
    cache: "no-store",
  });
  if (file.status === 416) return new NextResponse(null, { status: 416 });
  if (!file.ok || !file.body) return expiredPage();

  const type = (file.headers.get("content-type") ?? "").split(";")[0].trim();
  const viewable = VIEWABLE.test(type);
  const headers = new Headers({
    "content-type": viewable ? type : "application/octet-stream",
    "content-disposition": viewable ? "inline" : "attachment",
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex",
    "cache-control": "private, max-age=300",
    "accept-ranges": "bytes",
  });
  for (const name of ["content-length", "content-range"]) {
    const value = file.headers.get(name);
    if (value) headers.set(name, value);
  }

  return new NextResponse(file.body, { status: file.status, headers });
}
