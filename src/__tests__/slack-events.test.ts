import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockRunManagerAgent, mockPostSlackMessage, mockPendingActionUpdate } = vi.hoisted(() => ({
  mockRunManagerAgent: vi.fn(),
  mockPostSlackMessage: vi.fn(),
  mockPendingActionUpdate: vi.fn(),
}));

vi.mock("@/lib/ai/agent", () => ({
  runManagerAgent: mockRunManagerAgent,
}));

vi.mock("@/lib/slack/client", () => ({
  postSlackMessage: mockPostSlackMessage,
}));

vi.mock("@/lib/db", () => ({
  db: {
    pendingAction: {
      update: mockPendingActionUpdate,
    },
  },
}));

import { Route as SlackEventsRoute } from "@/routes/api/slack/events";

interface RouteServerHandlers {
  POST?: (ctx: { request: Request }) => Promise<Response>;
}

const SLACK_EVENTS_URL = "http://localhost:3000/api/slack/events";
const TEST_SIGNING_SECRET = "test-slack-events-signing-secret";

function getEventsPostHandler() {
  const server = SlackEventsRoute.options.server as { handlers?: RouteServerHandlers } | undefined;
  const post = server?.handlers?.POST;
  if (!post) throw new Error("SlackEventsRoute POST handler is missing");
  return post;
}

function makeSignedSlackEventRequest(
  payload: Record<string, unknown>,
  secret = TEST_SIGNING_SECRET,
): Request {
  const rawBody = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `v0=${crypto
    .createHmac("sha256", secret)
    .update(`v0:${timestamp}:${rawBody}`, "utf8")
    .digest("hex")}`;

  return new Request(SLACK_EVENTS_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": signature,
    },
    body: rawBody,
  });
}

function makeMessageEvent(user?: string) {
  return {
    type: "event_callback",
    event: {
      type: "message",
      ...(user !== undefined ? { user } : {}),
      text: "list my subscriptions and delete tx-1",
      channel: "D12345",
      ts: "1765400000.000100",
    },
  };
}

async function flushBackgroundTasks() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("Slack events route authorization (/api/slack/events)", () => {
  const originalSigningSecret = process.env.SLACK_SIGNING_SECRET;
  const originalAllowedUserId = process.env.SLACK_ALLOWED_USER_ID;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SLACK_SIGNING_SECRET = TEST_SIGNING_SECRET;
    delete process.env.SLACK_ALLOWED_USER_ID;
    mockRunManagerAgent.mockResolvedValue({
      reply: "Done",
      pendingActions: [],
      toolCalls: [],
    });
    mockPostSlackMessage.mockResolvedValue({ ok: true, ts: "1765400001.000200" });
  });

  afterEach(() => {
    if (originalSigningSecret === undefined) {
      delete process.env.SLACK_SIGNING_SECRET;
    } else {
      process.env.SLACK_SIGNING_SECRET = originalSigningSecret;
    }

    if (originalAllowedUserId === undefined) {
      delete process.env.SLACK_ALLOWED_USER_ID;
    } else {
      process.env.SLACK_ALLOWED_USER_ID = originalAllowedUserId;
    }
  });

  it("fails closed when SLACK_ALLOWED_USER_ID is unset or blank without running the agent", async () => {
    const post = getEventsPostHandler();

    const unsetRes = await post({
      request: makeSignedSlackEventRequest(makeMessageEvent("U_NON_OWNER")),
    });
    expect(unsetRes.status).toBe(200);
    expect(await unsetRes.json()).toEqual({
      ok: true,
      ignored: "allowed_user_not_configured",
    });

    process.env.SLACK_ALLOWED_USER_ID = "   ";
    const blankRes = await post({
      request: makeSignedSlackEventRequest(makeMessageEvent("U_NON_OWNER")),
    });
    expect(blankRes.status).toBe(200);
    expect(await blankRes.json()).toEqual({
      ok: true,
      ignored: "allowed_user_not_configured",
    });

    await flushBackgroundTasks();
    expect(mockRunManagerAgent).not.toHaveBeenCalled();
    expect(mockPostSlackMessage).not.toHaveBeenCalled();
  });

  it("rejects non-owner and missing-user signed messages when SLACK_ALLOWED_USER_ID is configured", async () => {
    process.env.SLACK_ALLOWED_USER_ID = "U_OWNER";
    const post = getEventsPostHandler();

    for (const payload of [makeMessageEvent("U_OTHER"), makeMessageEvent(undefined)]) {
      const res = await post({
        request: makeSignedSlackEventRequest(payload),
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        ok: true,
        ignored: "unauthorized_user",
      });
    }

    await flushBackgroundTasks();
    expect(mockRunManagerAgent).not.toHaveBeenCalled();
    expect(mockPostSlackMessage).not.toHaveBeenCalled();
  });

  it("serves only the positively configured SLACK_ALLOWED_USER_ID and keeps url_verification working", async () => {
    const post = getEventsPostHandler();

    const challengeRes = await post({
      request: makeSignedSlackEventRequest({
        type: "url_verification",
        challenge: "challenge_token_123",
      }),
    });
    expect(challengeRes.status).toBe(200);
    expect(await challengeRes.json()).toEqual({ challenge: "challenge_token_123" });
    expect(mockRunManagerAgent).not.toHaveBeenCalled();

    process.env.SLACK_ALLOWED_USER_ID = "U_OWNER";
    const ownerRes = await post({
      request: makeSignedSlackEventRequest(makeMessageEvent("U_OWNER")),
    });
    expect(ownerRes.status).toBe(200);
    expect(await ownerRes.json()).toEqual({ ok: true });

    await flushBackgroundTasks();
    expect(mockRunManagerAgent).toHaveBeenCalledTimes(1);
    expect(mockRunManagerAgent).toHaveBeenCalledWith({
      threadId: "slack-D12345-1765400000.000100",
      channel: "slack",
      userMessage: "list my subscriptions and delete tx-1",
      channelRef: {
        channelId: "D12345",
        threadTs: "1765400000.000100",
      },
    });
    expect(mockPostSlackMessage).toHaveBeenCalledTimes(1);
    expect(mockPostSlackMessage).toHaveBeenCalledWith({
      channel: "D12345",
      threadTs: "1765400000.000100",
      text: "Done",
    });
  });
});
