// Videos texted to a business often arrive as 3GP, an old phone format the
// iPhone's player refuses ("format error", a black screen). This makes an
// MP4 copy that plays everywhere. The original file is never changed.

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import { ATTACHMENT_BUCKET } from "./message-attachments";
import { supabaseAdmin } from "./supabase-admin";

const run = promisify(execFile);

export function playableVideoPath(path: string) {
  return `${path}.play.mp4`;
}

export async function convertToMp4(video: Buffer): Promise<Buffer> {
  if (!ffmpegPath) throw new Error("Video converter is not available.");

  const dir = await mkdtemp(join(tmpdir(), "wagzly-video-"));
  try {
    const input = join(dir, "in");
    const output = join(dir, "out.mp4");
    await writeFile(input, video);
    await run(
      ffmpegPath,
      [
        "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        // Only ever read the one local file, whatever it claims to contain.
        "-protocol_whitelist", "file",
        "-i", input,
        "-map", "0:v:0", "-map", "0:a:0?",
        // H.264 needs even dimensions.
        "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-ar", "44100", "-b:a", "96k",
        "-movflags", "+faststart",
        output,
      ],
      { timeout: 45_000, maxBuffer: 1024 * 1024 }
    );
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Makes the MP4 copy if there isn't one yet. Returns its path. */
export async function ensurePlayableVideo(path: string): Promise<string> {
  const bucket = supabaseAdmin.storage.from(ATTACHMENT_BUCKET);
  const target = playableVideoPath(path);

  const { data: existing } = await bucket.exists(target);
  if (existing) return target;

  const { data: original, error } = await bucket.download(path);
  if (error || !original) throw new Error("Couldn't read the video.");

  const mp4 = await convertToMp4(Buffer.from(await original.arrayBuffer()));

  // upsert: two people can open the same video at the same moment.
  const { error: uploadError } = await bucket.upload(target, mp4, {
    contentType: "video/mp4",
    upsert: true,
  });
  if (uploadError) throw new Error(uploadError.message);

  return target;
}
