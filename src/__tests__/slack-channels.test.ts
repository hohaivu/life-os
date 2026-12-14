import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { mockPostMessage, mockConversationsOpen } = vi.hoisted(() => ({
  mockPostMessage: vi.fn(),
  mockConversationsOpen: vi.fn(),
}));

vi.mock("@slack/web-api", () => ({
  WebClient: class {
    chat = { postMessage: mockPostMessage };
    conversations = { open: mockConversationsOpen };
  },
}));

import { getAppBaseUrl } from "@/lib/slack/blocks";
import { slackChannelIntent } from "@/lib/slack/channels";
import { postSlackMessage } from "@/lib/slack/client";

const ENV_KEYS = [
  "SLACK_TODAY_CHANNEL_ID",
  "SLACK_DUMP_CHANNEL_ID",
  "SLACK_FINANCE_CHANNEL_ID",
  "SLACK_WINS_CHANNEL_ID",
  "SLACK_DEFAULT_CHANNEL_ID",
  "SLACK_ALLOWED_USER_ID",
  "SLACK_BOT_TOKEN",
  "APP_BASE_URL",
  "VERCEL_PROJECT_PRODUCTION_URL",
  "VERCEL_URL",
] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

beforeEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
  vi.clearAllMocks();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

describe("slackChannelIntent", () => {
  it("maps each configured var to its intent, trimming values", () => {
    process.env.SLACK_TODAY_CHANNEL_ID = "C_TODAY";
    process.env.SLACK_DUMP_CHANNEL_ID = " C_DUMP ";
    process.env.SLACK_FINANCE_CHANNEL_ID = "C_FIN";
    process.env.SLACK_WINS_CHANNEL_ID = "C_WINS\n";
    expect(slackChannelIntent("C_TODAY")).toBe("today");
    expect(slackChannelIntent("C_DUMP")).toBe("dump");
    expect(slackChannelIntent("C_FIN")).toBe("finance");
    expect(slackChannelIntent("C_WINS")).toBe("wins");
    expect(slackChannelIntent("C_OTHER")).toBeNull();
    expect(slackChannelIntent("")).toBeNull();
  });

  it("never matches unset or blank vars", () => {
    process.env.SLACK_DUMP_CHANNEL_ID = "   ";
    expect(slackChannelIntent("")).toBeNull();
    expect(slackChannelIntent("D12345")).toBeNull();
  });
});

describe("getAppBaseUrl", () => {
  it("prefers APP_BASE_URL, then the production domain, ignoring VERCEL_URL", () => {
    process.env.VERCEL_URL = "life-os-abc123.vercel.app";
    expect(getAppBaseUrl()).toBe("http://localhost:3000");

    process.env.VERCEL_PROJECT_PRODUCTION_URL = " life.example.com/ ";
    expect(getAppBaseUrl()).toBe("https://life.example.com");

    process.env.APP_BASE_URL = " https://app.example.com// ";
    expect(getAppBaseUrl()).toBe("https://app.example.com");
  });
});

describe("postSlackMessage default channel", () => {
  beforeEach(() => {
    process.env.SLACK_BOT_TOKEN = "xoxb-test";
    process.env.SLACK_ALLOWED_USER_ID = "U_OWNER";
    mockPostMessage.mockResolvedValue({ ok: true, ts: "1.0" });
    mockConversationsOpen.mockResolvedValue({ channel: { id: "D_OWNER" } });
  });

  const postedChannel = () => mockPostMessage.mock.calls.at(-1)?.[0].channel;

  it("uses TODAY, then DEFAULT, then the owner DM; an explicit channel wins", async () => {
    await postSlackMessage({ text: "hi" });
    expect(postedChannel()).toBe("D_OWNER");

    process.env.SLACK_DEFAULT_CHANNEL_ID = "C_DEFAULT";
    await postSlackMessage({ text: "hi" });
    expect(postedChannel()).toBe("C_DEFAULT");

    process.env.SLACK_TODAY_CHANNEL_ID = "C_TODAY";
    await postSlackMessage({ text: "hi" });
    expect(postedChannel()).toBe("C_TODAY");

    await postSlackMessage({ channel: "C_EXPLICIT", text: "hi" });
    expect(postedChannel()).toBe("C_EXPLICIT");
  });
});
