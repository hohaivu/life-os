import { transcribe, type FilePart, type TranscriptionModel, type UserContent } from "ai";
import type { ResolvedLanguageModel } from "./provider";

const VOICE_NOTE = "[Tin nhắn thoại: chưa chuyển được thành chữ, hãy nhờ bạn gõ lại]";

async function transcribeVoice(
  audio: Uint8Array,
  model?: TranscriptionModel,
): Promise<string | null> {
  if (!model) return null;
  try {
    const { text } = await transcribe({ model, audio });
    return text.trim() || null;
  } catch {
    return null;
  }
}

// Builds the model's user message from text plus Slack media; `persistedText` is the bytes-free history copy.
export async function buildUserContent(
  text: string,
  attachments: FilePart[],
  { provider, transcriptionModel }: Pick<ResolvedLanguageModel, "provider" | "transcriptionModel">,
): Promise<{ content: UserContent; persistedText: string }> {
  const parts: FilePart[] = [];
  const promptLines = [text];
  const persistedLines = [text];
  let imageCount = 0;

  for (const file of attachments) {
    if (file.mediaType.startsWith("image/")) {
      imageCount++;
      parts.push(file);
    } else if (provider === "google") {
      parts.push(file);
      persistedLines.push("[đã gửi 1 tin nhắn thoại]");
    } else {
      // Slack downloads are always bytes; other FilePart data shapes get the note.
      const transcript =
        file.data instanceof Uint8Array
          ? await transcribeVoice(file.data, transcriptionModel)
          : null;
      const line = transcript ? `[Tin nhắn thoại] ${transcript}` : VOICE_NOTE;
      promptLines.push(line);
      persistedLines.push(line);
    }
  }
  if (imageCount > 0) persistedLines.push(`[đã gửi ${imageCount} ảnh]`);

  const promptText = promptLines.filter(Boolean).join("\n");
  return {
    content: promptText ? [{ type: "text", text: promptText }, ...parts] : parts,
    persistedText: persistedLines.filter(Boolean).join("\n"),
  };
}
