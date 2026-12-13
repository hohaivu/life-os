import { transcribe, type UserContent } from "ai";
import { resolveTranscriptionModel, type ResolvedLanguageModel } from "./provider";

export interface AgentAttachment {
  mediaType: string;
  data: Uint8Array;
  filename?: string;
}

const VOICE_NOTE = "[Tin nhắn thoại: chưa chuyển được thành chữ, hãy nhờ bạn gõ lại]";

async function transcribeVoice(audio: Uint8Array, userId?: string): Promise<string | null> {
  try {
    const model = await resolveTranscriptionModel(userId);
    if (!model) return null;
    const { text } = await transcribe({ model, audio });
    return text.trim() || null;
  } catch {
    return null;
  }
}

// Builds the model's user message from text plus Slack media; `persistedText` is the bytes-free history copy.
export async function buildUserContent(input: {
  text: string;
  attachments: AgentAttachment[];
  provider: ResolvedLanguageModel["provider"];
  userId?: string;
}): Promise<{ content: UserContent; persistedText: string }> {
  const { text, attachments, provider, userId } = input;
  const parts: Exclude<UserContent, string> = [];
  const promptLines = [text];
  const persistedLines = [text];
  let imageCount = 0;

  for (const file of attachments) {
    if (file.mediaType.startsWith("image/")) {
      imageCount++;
      parts.push({ type: "file", data: file.data, mediaType: file.mediaType });
    } else if (provider === "google") {
      parts.push({ type: "file", data: file.data, mediaType: file.mediaType });
      persistedLines.push("[đã gửi 1 tin nhắn thoại]");
    } else {
      const transcript = provider === "openai" ? await transcribeVoice(file.data, userId) : null;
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
