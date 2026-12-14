import { z } from "zod";
import type { FilePart } from "ai";
import { getSlackClient } from "./client";

const MAX_FILES = 4;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;

const slackFileSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  mimetype: z.string(),
  filetype: z.string().optional(),
  subtype: z.string().optional(),
  size: z.number().optional(),
  url_private_download: z.string().optional(),
  url_private: z.string().optional(),
});

type SlackFile = z.infer<typeof slackFileSchema>;

function parseFiles(files: unknown): SlackFile[] {
  if (!Array.isArray(files)) return [];
  return files.flatMap((f) => {
    const parsed = slackFileSchema.safeParse(f);
    return parsed.success ? [parsed.data] : [];
  });
}

// Media type to send the model, or null when the file is not an image or voice clip.
function mediaTypeOf(file: SlackFile): string | null {
  if (file.mimetype.startsWith("image/") || file.mimetype.startsWith("audio/")) {
    return file.mimetype;
  }
  // shortcut: Slack voice clips may arrive as video/<x>; mapped to audio/<x>, verify when a real clip arrives.
  if (file.subtype === "slack_audio") return `audio/${file.mimetype.split("/")[1] ?? "mp4"}`;
  return null;
}

export function hasSlackMedia(files: unknown): boolean {
  return parseFiles(files).some((f) => mediaTypeOf(f) !== null);
}

let warnedMissingScope = false;

export async function prepareSlackMediaInput(
  files: unknown,
  text: string,
): Promise<{ userMessage: string; attachments: FilePart[] }> {
  const media = parseFiles(files).flatMap((file) => {
    const mediaType = mediaTypeOf(file);
    return mediaType ? [{ file, mediaType }] : [];
  });
  const token = getSlackClient()?.token;
  const attachments: FilePart[] = [];
  let totalBytes = 0;

  for (const { file, mediaType } of media.slice(0, MAX_FILES)) {
    const url = file.url_private_download ?? file.url_private;
    if (!token || !url || (file.size ?? 0) > MAX_FILE_BYTES) continue;
    if (totalBytes + (file.size ?? 0) > MAX_TOTAL_BYTES) break;

    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) continue;
    if (res.headers.get("content-type")?.toLowerCase().startsWith("text/html")) {
      if (!warnedMissingScope) {
        warnedMissingScope = true;
        console.warn(
          "[slack] File download returned HTML: add the files:read bot scope and reinstall the app.",
        );
      }
      continue;
    }
    const data = new Uint8Array(await res.arrayBuffer());
    const bytes = Math.max(data.byteLength, file.size ?? 0);
    if (bytes > MAX_FILE_BYTES) continue;
    if (totalBytes + bytes > MAX_TOTAL_BYTES) break;
    totalBytes += bytes;
    attachments.push({ type: "file", mediaType, data, filename: file.name });
  }

  const skipped = media.length - attachments.length;
  let userMessage = text;
  if (!text && attachments.length === 0) {
    userMessage = "[Tin nhắn chỉ có tệp nhưng mình không mở được]";
  } else if (skipped > 0) {
    userMessage = [text, `[Không mở được ${skipped} tệp]`].filter(Boolean).join("\n");
  }
  return { userMessage, attachments };
}
