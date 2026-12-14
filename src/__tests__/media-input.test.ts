import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockTranscribe } = vi.hoisted(() => ({ mockTranscribe: vi.fn() }));

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  transcribe: mockTranscribe,
}));

import type { FilePart, TranscriptionModel } from "ai";
import { buildUserContent } from "@/lib/ai/media-input";

const image: FilePart = { type: "file", mediaType: "image/jpeg", data: new Uint8Array([1]) };
const voice: FilePart = { type: "file", mediaType: "audio/mp4", data: new Uint8Array([2]) };
const whisper = { modelId: "whisper-1" } as TranscriptionModel;
const openai = { provider: "openai" as const, transcriptionModel: whisper };
const VOICE_NOTE = "[Tin nhắn thoại: chưa chuyển được thành chữ, hãy nhờ bạn gõ lại]";

describe("buildUserContent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTranscribe.mockResolvedValue({ text: " cà phê bốn lăm nghìn " });
  });

  it("sends images as parts for any provider and persists a placeholder", async () => {
    const out = await buildUserContent("", [image, image], { provider: "anthropic" });
    expect(out.content).toEqual([
      { type: "file", data: image.data, mediaType: "image/jpeg" },
      { type: "file", data: image.data, mediaType: "image/jpeg" },
    ]);
    expect(out.persistedText).toBe("[đã gửi 2 ảnh]");
  });

  it("sends google audio as a file part", async () => {
    const out = await buildUserContent("nghe nè", [voice], { provider: "google" });
    expect(out.content).toEqual([
      { type: "text", text: "nghe nè" },
      { type: "file", data: voice.data, mediaType: "audio/mp4" },
    ]);
    expect(out.persistedText).toBe("nghe nè\n[đã gửi 1 tin nhắn thoại]");
    expect(mockTranscribe).not.toHaveBeenCalled();
  });

  it("transcribes openai audio into text with no audio part", async () => {
    const out = await buildUserContent("", [voice], openai);
    expect(mockTranscribe).toHaveBeenCalledWith({ model: whisper, audio: voice.data });
    expect(out.content).toEqual([{ type: "text", text: "[Tin nhắn thoại] cà phê bốn lăm nghìn" }]);
    expect(out.persistedText).toBe("[Tin nhắn thoại] cà phê bốn lăm nghìn");
  });

  it("falls back to a note for other providers and on transcription failure", async () => {
    const other = await buildUserContent("", [voice], { provider: "anthropic" });
    expect(other.content).toEqual([{ type: "text", text: VOICE_NOTE }]);
    expect(mockTranscribe).not.toHaveBeenCalled();

    mockTranscribe.mockRejectedValueOnce(new Error("401"));
    const failed = await buildUserContent("", [voice], openai);
    expect(failed.content).toEqual([{ type: "text", text: VOICE_NOTE }]);
    expect(failed.persistedText).toBe(VOICE_NOTE);
  });
});
