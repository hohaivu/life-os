import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { hasSlackMedia, prepareSlackMediaInput } from "@/lib/slack/files";

const MB = 1024 * 1024;
const fetchMock = vi.fn();

function file(id: string, mimetype: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    mimetype,
    size: 1000,
    url_private_download: `https://files.slack.com/${id}`,
    ...extra,
  };
}

function okResponse(contentType = "image/png", bytes = 3) {
  return new Response(new Uint8Array(bytes), { headers: { "content-type": contentType } });
}

describe("Slack media input", () => {
  beforeEach(() => {
    process.env.SLACK_BOT_TOKEN = "xoxb-test";
    fetchMock.mockReset().mockImplementation(async () => okResponse());
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.SLACK_BOT_TOKEN;
  });

  it("detects only image/audio/slack_audio files and ignores malformed entries", () => {
    expect(hasSlackMedia([file("F1", "application/pdf")])).toBe(false);
    expect(hasSlackMedia([{ id: "F1" }, "x"])).toBe(false);
    expect(hasSlackMedia(undefined)).toBe(false);
    expect(hasSlackMedia([file("F1", "image/jpeg")])).toBe(true);
    expect(hasSlackMedia([file("F1", "audio/webm")])).toBe(true);
    expect(hasSlackMedia([file("F1", "video/mp4", { subtype: "slack_audio" })])).toBe(true);
  });

  it("downloads media with the bot token, never fetches non-media, and maps slack_audio", async () => {
    const result = await prepareSlackMediaInput(
      [
        file("F1", "application/pdf"),
        file("F2", "image/png", { name: "receipt.png" }),
        file("F3", "video/mp4", { subtype: "slack_audio" }),
      ],
      "hóa đơn",
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledWith("https://files.slack.com/F2", {
      headers: { Authorization: "Bearer xoxb-test" },
    });
    expect(result.userMessage).toBe("hóa đơn");
    expect(result.attachments.map((a) => [a.mediaType, a.filename])).toEqual([
      ["image/png", "receipt.png"],
      ["audio/mp4", undefined],
    ]);
    expect(result.attachments[0]?.data).toBeInstanceOf(Uint8Array);
  });

  it("caps at 4 files, skips files over 10 MB and stops at 20 MB total", async () => {
    const many = ["F1", "F2", "F3", "F4", "F5"].map((id) => file(id, "image/png"));
    const capped = await prepareSlackMediaInput(many, "x");
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(capped.attachments).toHaveLength(4);
    expect(capped.userMessage).toBe("x\n[Không mở được 1 tệp]");

    fetchMock.mockClear();
    const sized = await prepareSlackMediaInput(
      [
        file("BIG", "image/png", { size: 11 * MB }),
        file("A", "image/png", { size: 9 * MB }),
        file("B", "image/png", { size: 9 * MB }),
        file("C", "image/png", { size: 9 * MB }),
      ],
      "",
    );
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://files.slack.com/A",
      "https://files.slack.com/B",
    ]);
    expect(sized.attachments).toHaveLength(2);
    expect(sized.userMessage).toBe("[Không mở được 2 tệp]");
  });

  it("never attaches HTML or non-OK responses and uses the placeholder when nothing opens", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock
      .mockResolvedValueOnce(okResponse("text/html; charset=utf-8"))
      .mockResolvedValueOnce(okResponse("Text/HTML; charset=utf-8"))
      .mockResolvedValueOnce(new Response("nope", { status: 403 }));
    const result = await prepareSlackMediaInput(
      [file("F1", "image/png"), file("F3", "image/jpeg"), file("F2", "audio/mp4")],
      "",
    );
    expect(result.attachments).toEqual([]);
    expect(result.userMessage).toBe("[Tin nhắn chỉ có tệp nhưng mình không mở được]");
    expect(warn.mock.calls.flat().join(" ")).not.toContain("xoxb-test");
    warn.mockRestore();
  });
});
