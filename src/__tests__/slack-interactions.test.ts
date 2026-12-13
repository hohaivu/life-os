import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockObserveMemory, mockPostSlackMessage } = vi.hoisted(() => ({
  mockObserveMemory: vi.fn(),
  mockPostSlackMessage: vi.fn(),
}));

vi.mock("@/lib/services/user-memory", () => ({ observeMemory: mockObserveMemory }));
vi.mock("@/lib/slack/client", () => ({ postSlackMessage: mockPostSlackMessage }));
vi.mock("@/lib/db", () => ({ db: {} }));

import { Route as SlackInteractionsRoute } from "@/routes/api/slack/interactions";

const SECRET = "test-slack-interactions-secret";

function makeSignedRequest(payload: Record<string, unknown>): Request {
  const rawBody = new URLSearchParams({ payload: JSON.stringify(payload) }).toString();
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `v0=${crypto
    .createHmac("sha256", SECRET)
    .update(`v0:${timestamp}:${rawBody}`, "utf8")
    .digest("hex")}`;
  return new Request("http://localhost:3000/api/slack/interactions", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": signature,
    },
    body: rawBody,
  });
}

describe("Slack interactions slip_reason button", () => {
  const originalSecret = process.env.SLACK_SIGNING_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SLACK_SIGNING_SECRET = SECRET;
    mockPostSlackMessage.mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.SLACK_SIGNING_SECRET;
    else process.env.SLACK_SIGNING_SECRET = originalSecret;
  });

  it("records a slip:<code> slip_event memory and keeps the reply", async () => {
    const post = (
      SlackInteractionsRoute.options.server as {
        handlers: { POST: (ctx: { request: Request }) => Promise<Response> };
      }
    ).handlers.POST;

    const res = await post({
      request: makeSignedRequest({
        user: { id: "U1" },
        channel: { id: "D1" },
        message: { ts: "1765400000.000100" },
        actions: [{ action_id: "slip_reason:too_big" }],
      }),
    });
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(mockPostSlackMessage).toHaveBeenCalled());

    expect(mockObserveMemory).toHaveBeenCalledWith({
      key: "slip:too_big",
      category: "slip_pattern",
      value: "Đầu việc hơi lớn / chưa đủ rõ bước đầu",
      source: "slip_event",
    });
    expect(mockPostSlackMessage.mock.calls[0]?.[0].text).toContain("Cảm ơn bạn đã chia sẻ");
  });
});
