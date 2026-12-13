import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockTranscribe, mockResolveTranscriptionModel } = vi.hoisted(() => ({
  mockTranscribe: vi.fn(),
  mockResolveTranscriptionModel: vi.fn(),
}));

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  transcribe: mockTranscribe,
}));
vi.mock("@/lib/ai/provider", () => ({ resolveTranscriptionModel: mockResolveTranscriptionModel }));

import { buildUserContent } from "@/lib/ai/media-input";

const image = { mediaType: "image/jpeg", data: new Uint8Array([1]) };
const voice = { mediaType: "audio/mp4", data: new Uint8Array([2]) };
const VOICE_NOTE = "[Tin nhắn thoại: chưa chuyển được thành chữ, hãy nhờ bạn gõ lại]";

describe("buildUserContent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveTranscriptionModel.mockResolvedValue({ modelId: "whisper-1" });
    mockTranscribe.mockResolvedValue({ text: " cà phê bốn lăm nghìn " });
  });

  it("sends images as parts for any provider and persists a placeholder", async () => {
    const out = await buildUserContent({
      text: "",
      attachments: [image, image],
      provider: "anthropic",
    });
    expect(out.content).toEqual([
      { type: "file", data: image.data, mediaType: "image/jpeg" },
      { type: "file", data: image.data, mediaType: "image/jpeg" },
    ]);
    expect(out.persistedText).toBe("[đã gửi 2 ảnh]");
  });

  it("sends google audio as a file part", async () => {
    const out = await buildUserContent({
      text: "nghe nè",
      attachments: [voice],
      provider: "google",
    });
    expect(out.content).toEqual([
      { type: "text", text: "nghe nè" },
      { type: "file", data: voice.data, mediaType: "audio/mp4" },
    ]);
    expect(out.persistedText).toBe("nghe nè\n[đã gửi 1 tin nhắn thoại]");
    expect(mockTranscribe).not.toHaveBeenCalled();
  });

  it("transcribes openai audio into text with no audio part", async () => {
    const out = await buildUserContent({ text: "", attachments: [voice], provider: "openai" });
    expect(mockTranscribe).toHaveBeenCalledWith({
      model: { modelId: "whisper-1" },
      audio: voice.data,
    });
    expect(out.content).toEqual([{ type: "text", text: "[Tin nhắn thoại] cà phê bốn lăm nghìn" }]);
    expect(out.persistedText).toBe("[Tin nhắn thoại] cà phê bốn lăm nghìn");
  });

  it("falls back to a note for other providers and on transcription failure", async () => {
    const other = await buildUserContent({ text: "", attachments: [voice], provider: "anthropic" });
    expect(other.content).toEqual([{ type: "text", text: VOICE_NOTE }]);
    expect(mockResolveTranscriptionModel).not.toHaveBeenCalled();

    mockTranscribe.mockRejectedValueOnce(new Error("401"));
    const failed = await buildUserContent({ text: "", attachments: [voice], provider: "openai" });
    expect(failed.content).toEqual([{ type: "text", text: VOICE_NOTE }]);
    expect(failed.persistedText).toBe(VOICE_NOTE);
  });
});
