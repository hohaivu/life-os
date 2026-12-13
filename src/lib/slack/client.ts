import { WebClient, type ChatPostMessageArguments } from "@slack/web-api";
import { buildResolvedProposalBlocks, getAppBaseUrl, type SlackBlock } from "./blocks";
import { getSlackChannelId } from "./channels";

let cachedClient: { token: string; client: WebClient } | null = null;

export function isSlackConfigured(): boolean {
  return Boolean(process.env.SLACK_BOT_TOKEN?.trim() && process.env.SLACK_SIGNING_SECRET?.trim());
}

export function getSlackStatus(baseUrlOverride?: string) {
  const baseUrl = (baseUrlOverride || getAppBaseUrl()).replace(/\/+$/, "");
  const hasBotToken = Boolean(process.env.SLACK_BOT_TOKEN?.trim());
  const hasSigningSecret = Boolean(process.env.SLACK_SIGNING_SECRET?.trim());
  const hasAllowedUser = Boolean(process.env.SLACK_ALLOWED_USER_ID?.trim());
  return {
    configured: hasBotToken && hasSigningSecret,
    hasBotToken,
    hasSigningSecret,
    hasAllowedUser,
    eventsUrl: `${baseUrl}/api/slack/events`,
    interactionsUrl: `${baseUrl}/api/slack/interactions`,
  };
}

export function getSlackClient(): WebClient | null {
  const token = process.env.SLACK_BOT_TOKEN?.trim();
  if (!token) return null;
  if (!cachedClient || cachedClient.token !== token) {
    cachedClient = { token, client: new WebClient(token) };
  }
  return cachedClient.client;
}

async function resolveDefaultChannel(client: WebClient): Promise<string | null> {
  const explicitChannel =
    getSlackChannelId("today") || process.env.SLACK_DEFAULT_CHANNEL_ID?.trim();
  if (explicitChannel) return explicitChannel;

  const allowedUser = process.env.SLACK_ALLOWED_USER_ID?.trim();
  if (!allowedUser) return null;

  try {
    const dm = await client.conversations.open({ users: allowedUser });
    return dm.channel?.id ?? null;
  } catch (err) {
    console.warn("[slack] Failed to open DM channel with SLACK_ALLOWED_USER_ID:", err);
    return null;
  }
}

export async function postSlackMessage(input: {
  channel?: string;
  text: string;
  blocks?: SlackBlock[];
  threadTs?: string;
}): Promise<{ ok: boolean; ts?: string; channel?: string } | null> {
  const client = getSlackClient();
  if (!client) return null;

  const targetChannel = input.channel?.trim() || (await resolveDefaultChannel(client));
  if (!targetChannel) {
    console.warn(
      "[slack] No target Slack channel configured (SLACK_TODAY_CHANNEL_ID, SLACK_DEFAULT_CHANNEL_ID or SLACK_ALLOWED_USER_ID)",
    );
    return null;
  }

  const args: ChatPostMessageArguments = {
    channel: targetChannel,
    text: input.text,
    ...(input.blocks ? { blocks: input.blocks } : {}),
    ...(input.threadTs ? { thread_ts: input.threadTs } : {}),
  };

  const res = await client.chat.postMessage(args);
  return {
    ok: Boolean(res.ok),
    ts: res.ts,
    channel: res.channel ?? targetChannel,
  };
}

export async function updateSlackProposalMessage(input: {
  channelId: string;
  messageTs: string;
  actionId: string;
  summary: string;
  status: string;
  resolvedBy?: string | null;
  error?: string | null;
}): Promise<void> {
  const client = getSlackClient();
  if (!client || !input.channelId || !input.messageTs) return;

  try {
    const blocks = buildResolvedProposalBlocks({
      actionId: input.actionId,
      summary: input.summary,
      status: input.status,
      resolvedBy: input.resolvedBy,
      error: input.error,
    });

    await client.chat.update({
      channel: input.channelId,
      ts: input.messageTs,
      text: `${input.status.toUpperCase()}: ${input.summary}`,
      blocks,
    });
  } catch (err) {
    console.warn("[slack] Best-effort proposal message update failed:", err);
  }
}
