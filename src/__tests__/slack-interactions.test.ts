import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockRunSlackAgentTurn, mockPostSlackMessage, mockItemFindUnique, mockTxDeleteMany } =
  vi.hoisted(() => ({
    mockRunSlackAgentTurn: vi.fn(),
    mockPostSlackMessage: vi.fn(),
    mockItemFindUnique: vi.fn(),
    mockTxDeleteMany: vi.fn(),
  }));

vi.mock("@/lib/slack/agent-turn", () => ({
  runSlackAgentTurn: mockRunSlackAgentTurn,
  postProposalCard: vi.fn(),
}));
vi.mock("@/lib/slack/client", () => ({ postSlackMessage: mockPostSlackMessage }));
vi.mock("@/lib/db", () => ({
  db: {
    item: { findUnique: mockItemFindUnique },
    financeTransaction: { deleteMany: mockTxDeleteMany },
  },
}));

import { Route as SlackInteractionsRoute } from "@/routes/api/slack/interactions";

interface RouteServerHandlers {
  POST?: (ctx: { request: Request }) => Promise<Response>;
}

const TEST_SIGNING_SECRET = "test-slack-interactions-signing-secret";

function post(
  actionId: string,
  user = "U_OWNER",
  message: Record<string, string> = { ts: "100.1" },
) {
  const server = SlackInteractionsRoute.options.server as { handlers?: RouteServerHandlers };
  const handler = server.handlers?.POST;
  if (!handler) throw new Error("SlackInteractionsRoute POST handler is missing");
  const payload = {
    user: { id: user },
    channel: { id: "C_TODAY" },
    message,
    actions: [{ action_id: actionId }],
  };
  const rawBody = `payload=${encodeURIComponent(JSON.stringify(payload))}`;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `v0=${crypto
    .createHmac("sha256", TEST_SIGNING_SECRET)
    .update(`v0:${timestamp}:${rawBody}`, "utf8")
    .digest("hex")}`;
  return handler({
    request: new Request("http://localhost:3000/api/slack/interactions", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "x-slack-request-timestamp": timestamp,
        "x-slack-signature": signature,
      },
      body: rawBody,
    }),
  });
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("Slack #today buttons (/api/slack/interactions)", () => {
  const originalSecret = process.env.SLACK_SIGNING_SECRET;
  const originalAllowed = process.env.SLACK_ALLOWED_USER_ID;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SLACK_SIGNING_SECRET = TEST_SIGNING_SECRET;
    process.env.SLACK_ALLOWED_USER_ID = "U_OWNER";
    mockRunSlackAgentTurn.mockResolvedValue(undefined);
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.SLACK_SIGNING_SECRET;
    else process.env.SLACK_SIGNING_SECRET = originalSecret;
    if (originalAllowed === undefined) delete process.env.SLACK_ALLOWED_USER_ID;
    else process.env.SLACK_ALLOWED_USER_ID = originalAllowed;
  });

  it("runs one agent turn in the briefing thread for a valid energy pick", async () => {
    const res = await post("energy_pick:2", "U_OWNER", { ts: "100.1", thread_ts: "99.0" });
    expect(res.status).toBe(200);
    await flush();
    expect(mockRunSlackAgentTurn).toHaveBeenCalledTimes(1);
    expect(mockRunSlackAgentTurn).toHaveBeenCalledWith({
      channelId: "C_TODAY",
      threadTs: "99.0",
      userMessage: expect.stringContaining("2/3"),
    });
    expect(mockPostSlackMessage).not.toHaveBeenCalled();
  });

  it("ignores energy values outside 1..3", async () => {
    await post("energy_pick:7");
    await post("energy_pick:x");
    await post("energy_pick:1.5");
    await flush();
    expect(mockRunSlackAgentTurn).not.toHaveBeenCalled();
  });

  it("runs one unstick turn with the item title and id, using message.ts as the thread", async () => {
    mockItemFindUnique.mockResolvedValue({ id: "item-1", title: "Viết báo cáo" });
    await post("unstick_me:item-1");
    await flush();
    expect(mockItemFindUnique).toHaveBeenCalledWith({
      where: { id: "item-1" },
      select: { id: true, title: true },
    });
    expect(mockRunSlackAgentTurn).toHaveBeenCalledTimes(1);
    const arg = mockRunSlackAgentTurn.mock.calls[0]?.[0];
    expect(arg).toMatchObject({ channelId: "C_TODAY", threadTs: "100.1" });
    expect(arg.userMessage).toContain("Viết báo cáo");
    expect(arg.userMessage).toContain("item-1");
  });

  it("does nothing when the unstick item is missing", async () => {
    mockItemFindUnique.mockResolvedValue(null);
    await post("unstick_me:gone");
    await flush();
    expect(mockRunSlackAgentTurn).not.toHaveBeenCalled();
    expect(mockPostSlackMessage).not.toHaveBeenCalled();
  });

  it("undoes a logged transaction once and answers a repeat tap without throwing", async () => {
    mockTxDeleteMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await post("tx_undo:tx-1");
    await flush();
    await post("tx_undo:tx-1");
    await flush();
    expect(mockTxDeleteMany).toHaveBeenCalledWith({ where: { id: "tx-1" } });
    expect(mockPostSlackMessage.mock.calls.map((c) => c[0].text)).toEqual([
      "Đã hoàn tác giao dịch này.",
      "Giao dịch này đã được xoá trước đó.",
    ]);
  });

  it.each([
    ["unset", undefined],
    ["blank", "  "],
  ])("never undoes a transaction when SLACK_ALLOWED_USER_ID is %s", async (_label, value) => {
    if (value === undefined) delete process.env.SLACK_ALLOWED_USER_ID;
    else process.env.SLACK_ALLOWED_USER_ID = value;
    await post("tx_undo:tx-1", "U_ANYONE");
    await flush();
    expect(mockTxDeleteMany).not.toHaveBeenCalled();
    expect(mockPostSlackMessage).not.toHaveBeenCalled();
  });

  it("ignores taps from a non-owner", async () => {
    mockItemFindUnique.mockResolvedValue({ id: "item-1", title: "X" });
    const res = await post("energy_pick:2", "U_OTHER");
    expect(await res.json()).toEqual({ ok: true, ignored: "unauthorized_user" });
    await post("unstick_me:item-1", "U_OTHER");
    await flush();
    expect(mockRunSlackAgentTurn).not.toHaveBeenCalled();
  });

  it.each([
    ["unset", undefined],
    ["blank", "  "],
  ])("ignores both AI buttons when the owner ID is %s", async (_label, allowed) => {
    if (allowed === undefined) delete process.env.SLACK_ALLOWED_USER_ID;
    else process.env.SLACK_ALLOWED_USER_ID = allowed;
    mockItemFindUnique.mockResolvedValue({ id: "item-1", title: "X" });
    await post("energy_pick:2", "U_ANYONE");
    await post("unstick_me:item-1", "U_ANYONE");
    await flush();
    expect(mockRunSlackAgentTurn).not.toHaveBeenCalled();
    expect(mockPostSlackMessage).not.toHaveBeenCalled();
  });
});
