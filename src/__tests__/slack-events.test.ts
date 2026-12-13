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
  getSlackClient: () => ({ token: process.env.SLACK_BOT_TOKEN }),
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
      loggedTransactions: [],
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
    delete process.env.SLACK_DUMP_CHANNEL_ID;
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

  it("posts each proposal card in the source thread and records its message ts", async () => {
    process.env.SLACK_ALLOWED_USER_ID = "U_OWNER";
    mockRunManagerAgent.mockResolvedValue({
      reply: "Done",
      pendingActions: [{ id: "pa-1", actionType: "reschedule", summary: "Dời việc", payload: {} }],
      toolCalls: [],
      loggedTransactions: [],
    });
    const post = getEventsPostHandler();

    await post({ request: makeSignedSlackEventRequest(makeMessageEvent("U_OWNER")) });
    await flushBackgroundTasks();

    expect(mockPostSlackMessage).toHaveBeenCalledTimes(2);
    expect(mockPostSlackMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        channel: "D12345",
        threadTs: "1765400000.000100",
        text: "Dời việc",
      }),
    );
    expect(mockPendingActionUpdate).toHaveBeenCalledWith({
      where: { id: "pa-1" },
      data: {
        channelRef: {
          channelId: "D12345",
          messageTs: "1765400001.000200",
          threadTs: "1765400000.000100",
        },
      },
    });
  });

  it("posts one undo message per run with a neutral Hoàn tác button per logged transaction", async () => {
    process.env.SLACK_ALLOWED_USER_ID = "U_OWNER";
    mockRunManagerAgent.mockResolvedValue({
      reply: "Đã ghi cà phê 45.000 ₫",
      pendingActions: [],
      toolCalls: [],
      loggedTransactions: [
        { id: "tx-1", kind: "expense", amount: 45000, currency: "VND", category: "Cà phê" },
        { id: "tx-2", kind: "expense", amount: 300000, currency: "VND", category: "Ăn uống" },
      ],
    });
    const post = getEventsPostHandler();

    await post({ request: makeSignedSlackEventRequest(makeMessageEvent("U_OWNER")) });
    await flushBackgroundTasks();

    expect(mockPostSlackMessage).toHaveBeenCalledTimes(2);
    const undo = mockPostSlackMessage.mock.calls[1]?.[0];
    expect(undo).toMatchObject({
      channel: "D12345",
      threadTs: "1765400000.000100",
      text: "Đã ghi 2 giao dịch",
    });
    const buttons = undo.blocks.map((b: { accessory: Record<string, unknown> }) => b.accessory);
    expect(buttons.map((b: Record<string, unknown>) => b.action_id)).toEqual([
      "tx_undo:tx-1",
      "tx_undo:tx-2",
    ]);
    for (const b of buttons) {
      expect(b).not.toHaveProperty("style");
      expect(b).toMatchObject({ text: { text: "Hoàn tác" } });
    }
  });

  it("adds the intent note for a configured channel and none for other channels", async () => {
    process.env.SLACK_ALLOWED_USER_ID = "U_OWNER";
    process.env.SLACK_DUMP_CHANNEL_ID = " C_DUMP ";
    const post = getEventsPostHandler();

    const dumpEvent = makeMessageEvent("U_OWNER");
    dumpEvent.event.channel = "C_DUMP";
    await post({ request: makeSignedSlackEventRequest(dumpEvent) });
    await flushBackgroundTasks();
    expect(mockRunManagerAgent).toHaveBeenCalledWith({
      threadId: "slack-C_DUMP-1765400000.000100",
      channel: "slack",
      userMessage: "list my subscriptions and delete tx-1",
      channelRef: { channelId: "C_DUMP", threadTs: "1765400000.000100" },
      channelNote: expect.stringContaining("#dump"),
    });

    mockRunManagerAgent.mockClear();
    await post({ request: makeSignedSlackEventRequest(makeMessageEvent("U_OWNER")) });
    await flushBackgroundTasks();
    expect(mockRunManagerAgent).toHaveBeenCalledTimes(1);
    expect(mockRunManagerAgent.mock.calls[0]?.[0]).toHaveProperty("channelNote", undefined);
  });

  it("ignores app_mention only in configured intent channels", async () => {
    process.env.SLACK_ALLOWED_USER_ID = "U_OWNER";
    process.env.SLACK_DUMP_CHANNEL_ID = "C_DUMP";
    const post = getEventsPostHandler();

    const mention = (channel: string) => {
      const payload = makeMessageEvent("U_OWNER");
      payload.event.type = "app_mention";
      payload.event.channel = channel;
      payload.event.text = "<@UBOT> cf 45k";
      return makeSignedSlackEventRequest(payload);
    };

    const ignoredRes = await post({ request: mention("C_DUMP") });
    expect(await ignoredRes.json()).toEqual({ ok: true, ignored: "duplicate_mention" });
    await flushBackgroundTasks();
    expect(mockRunManagerAgent).not.toHaveBeenCalled();

    await post({ request: mention("C_OTHER") });
    await flushBackgroundTasks();
    expect(mockRunManagerAgent).toHaveBeenCalledTimes(1);
    expect(mockRunManagerAgent.mock.calls[0]?.[0]).toMatchObject({
      threadId: "slack-C_OTHER-1765400000.000100",
      userMessage: "cf 45k",
    });
  });

  describe("file_share media", () => {
    const imageFile = {
      id: "F1",
      mimetype: "image/png",
      size: 3,
      url_private_download: "https://files.slack.com/F1",
    };
    const fetchMock = vi.fn();

    beforeEach(() => {
      process.env.SLACK_ALLOWED_USER_ID = "U_OWNER";
      process.env.SLACK_BOT_TOKEN = "xoxb-test";
      fetchMock
        .mockReset()
        .mockImplementation(
          async () => new Response(new Uint8Array(3), { headers: { "content-type": "image/png" } }),
        );
      vi.stubGlobal("fetch", fetchMock);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      delete process.env.SLACK_BOT_TOKEN;
    });

    function fileShare(text: string, files?: unknown[]) {
      const payload = makeMessageEvent("U_OWNER");
      return {
        ...payload,
        event: { ...payload.event, subtype: "file_share", text, ...(files ? { files } : {}) },
      };
    }

    it("passes an image-only message to the agent as one attachment", async () => {
      const post = getEventsPostHandler();
      const res = await post({ request: makeSignedSlackEventRequest(fileShare("", [imageFile])) });
      expect(await res.json()).toEqual({ ok: true });
      await vi.waitFor(() => expect(mockRunManagerAgent).toHaveBeenCalledTimes(1));

      const args = mockRunManagerAgent.mock.calls[0]?.[0];
      expect(args).toMatchObject({ threadId: "slack-D12345-1765400000.000100", userMessage: "" });
      expect(args.attachments).toEqual([
        { type: "file", mediaType: "image/png", data: new Uint8Array(3), filename: undefined },
      ]);
      expect(fetchMock).toHaveBeenCalledWith("https://files.slack.com/F1", {
        headers: { Authorization: "Bearer xoxb-test" },
      });
    });

    it("still drops a message with neither text nor media", async () => {
      const post = getEventsPostHandler();
      const pdf = { ...imageFile, mimetype: "application/pdf" };
      for (const payload of [fileShare(""), fileShare("  ", [pdf])]) {
        expect(
          await (await post({ request: makeSignedSlackEventRequest(payload) })).json(),
        ).toEqual({
          ok: true,
        });
      }
      await flushBackgroundTasks();
      expect(mockRunManagerAgent).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("ignores an app_mention with an image in an intent channel", async () => {
      process.env.SLACK_DUMP_CHANNEL_ID = "C_DUMP";
      const payload = fileShare("<@UBOT>", [imageFile]);
      payload.event = { ...payload.event, type: "app_mention", channel: "C_DUMP" };
      const res = await getEventsPostHandler()({ request: makeSignedSlackEventRequest(payload) });
      expect(await res.json()).toEqual({ ok: true, ignored: "duplicate_mention" });
      await flushBackgroundTasks();
      expect(mockRunManagerAgent).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
