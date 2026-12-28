import { slackApi, SlackError } from "@/lib/slack";

// Slack IDs are upper-case and always contain a digit; requiring both keeps a
// channel name like "general" or "GAMEDEV" from passing as an ID.
const CHANNEL_ID = /^[CG](?=[A-Z0-9]*\d)[A-Z0-9]{8,}$/;

export type ParsedChannel =
  | { ok: true; channelId: string | null }
  | { ok: false };

// Accepts a bare channel ID or a link copied from Slack, e.g.
// https://hackclub.slack.com/archives/C0123ABCD or
// https://app.slack.com/client/T0123/C0123ABCD. Empty means no channel.
export function parseSlackChannel(input: string): ParsedChannel {
  const value = input.trim();
  if (!value) return { ok: true, channelId: null };
  if (CHANNEL_ID.test(value)) return { ok: true, channelId: value };

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false };
  }
  const host = url.hostname;
  if (url.protocol !== "https:") return { ok: false };
  if (host !== "slack.com" && !host.endsWith(".slack.com")) return { ok: false };

  const segments = url.pathname.split("/").filter(Boolean);
  const at = segments.findIndex((s) => s === "archives" || s === "client");
  if (at === -1) return { ok: false };
  const candidates =
    segments[at] === "archives"
      ? segments.slice(at + 1, at + 2)
      : segments.slice(at + 2, at + 3);
  const id = candidates[0];
  return id && CHANNEL_ID.test(id) ? { ok: true, channelId: id } : { ok: false };
}

export type ChannelCheck =
  | "ok"
  | "not_found"
  | "not_member"
  | "not_yours"
  | "archived"
  | "unavailable";

type ConversationsInfo = {
  channel?: { is_member?: boolean; is_archived?: boolean; is_private?: boolean };
};

export type ChannelApi = (
  method: string,
  body: Record<string, unknown>,
) => Promise<unknown>;

async function isInChannel(
  channelId: string,
  slackId: string,
  api: ChannelApi,
): Promise<boolean> {
  let cursor: string | undefined;
  do {
    const page = (await api("conversations.members", {
      channel: channelId,
      limit: 1000,
      ...(cursor && { cursor }),
    })) as {
      members?: string[];
      response_metadata?: { next_cursor?: string };
    };
    if (page.members?.includes(slackId)) return true;
    cursor = page.response_metadata?.next_cursor;
  } while (cursor);
  return false;
}

// The bot can only invite people to channels it's in. It joins public ones by
// itself when it sends the first invite, so only a private channel it isn't in
// is refused here. If the token can't read channel info (no token in dev, or missing
// channels:read/groups:read) we let it through and failed invites show up in
// the outbox dead-job log instead.
// organizer is the Slack ID of whoever is choosing the channel (null when they
// have none): a private one has to be a channel they're in themselves, or
// anyone who knew its ID could have the bot let people into it. Leave it out
// for a channel that is already set.
export async function checkSlackChannel(
  channelId: string,
  api: ChannelApi = slackApi,
  organizer?: string | null,
): Promise<ChannelCheck> {
  try {
    const info = (await api("conversations.info", {
      channel: channelId,
    })) as ConversationsInfo;
    if (info.channel?.is_archived) return "archived";
    if (info.channel?.is_member === false && info.channel.is_private !== false)
      return "not_member";
    if (
      organizer !== undefined &&
      info.channel?.is_private !== false &&
      !(organizer && (await isInChannel(channelId, organizer, api)))
    )
      return "not_yours";
    return "ok";
  } catch (error) {
    if (!(error instanceof SlackError)) throw error;
    if (error.code === "channel_not_found") return "not_found";
    if (error.code === "no_token" || error.code === "missing_scope") return "ok";
    return "unavailable";
  }
}

export const CHANNEL_CHECK_MESSAGES: Record<
  Exclude<ChannelCheck, "ok">,
  string
> = {
  not_found:
    "Couldn't find that Slack channel. If it's private, add the RSVP bot to it first.",
  not_member:
    "That channel is private. Add the RSVP bot to it first (type /invite in the channel), then save again.",
  not_yours:
    "That channel is private, so only someone who is in it can use it here.",
  archived: "That Slack channel is archived.",
  unavailable: "Couldn't reach Slack to check the channel. Try again.",
};
