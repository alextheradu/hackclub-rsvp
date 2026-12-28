import { isValidTimeZone } from "@/lib/datetime";

const AVATAR_HOSTS = new Set([
  "avatars.slack-edge.com",
  "secure.gravatar.com",
  "a.slack-edge.com",
]);

export function isSlackAvatarUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && AVATAR_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

export type SlackProfile = {
  avatarUrl: string | null;
  slackName: string | null;
  timeZone: string | null;
};

const NO_PROFILE: SlackProfile = {
  avatarUrl: null,
  slackName: null,
  timeZone: null,
};

// Slack caps display names at 80 characters; anything longer isn't from Slack.
function cleanSlackName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name && name.length <= 80 ? name : null;
}

// One users.info call gives both the avatar and the name people go by in
// Slack. display_name is often blank, so real_name is the fallback, which is
// the same order Slack itself shows them in.
export async function fetchSlackProfile(
  slackId: string | null | undefined,
): Promise<SlackProfile> {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token || !slackId || !/^[UW][A-Z0-9]+$/.test(slackId)) {
    return NO_PROFILE;
  }

  try {
    const url = new URL("https://slack.com/api/users.info");
    url.searchParams.set("user", slackId);
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return NO_PROFILE;
    const body = (await res.json()) as {
      ok?: boolean;
      user?: {
        tz?: unknown;
        profile?: {
          image_192?: unknown;
          image_72?: unknown;
          display_name?: unknown;
          real_name?: unknown;
        };
      };
    };
    if (!body.ok) return NO_PROFILE;
    const profile = body.user?.profile;
    const image = profile?.image_192 ?? profile?.image_72;
    return {
      avatarUrl: isSlackAvatarUrl(image) ? image : null,
      slackName:
        cleanSlackName(profile?.display_name) ??
        cleanSlackName(profile?.real_name),
      timeZone:
        typeof body.user?.tz === "string" && isValidTimeZone(body.user.tz)
          ? body.user.tz
          : null,
    };
  } catch {
    return NO_PROFILE;
  }
}

// Slack mrkdwn treats &, < and > as control characters (links, @channel pings).
export function escapeSlack(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const RETRYABLE = new Set([
  "ratelimited",
  "rate_limited",
  "internal_error",
  "fatal_error",
]);

export class SlackError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
  ) {
    super(`slack: ${code}`);
    this.name = "SlackError";
  }
}

// Slack's read methods don't take JSON: they answer invalid_arguments.
const FORM_METHODS = new Set(["conversations.info", "conversations.members"]);

export async function slackApi<T = Record<string, unknown>>(
  method: string,
  body: Record<string, unknown>,
): Promise<T> {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token) throw new SlackError("no_token", false);

  const form = FORM_METHODS.has(method);
  let res: Response;
  try {
    res = await fetch(`https://slack.com/api/${method}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": form
          ? "application/x-www-form-urlencoded"
          : "application/json; charset=utf-8",
      },
      body: form
        ? new URLSearchParams(
            Object.entries(body).map(([name, value]) => [name, String(value)]),
          )
        : JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new SlackError("network", true);
  }
  if (!res.ok) throw new SlackError(`http_${res.status}`, true);
  const data = (await res.json()) as { ok?: boolean; error?: string };
  if (!data.ok) {
    const code = data.error ?? "unknown_error";
    throw new SlackError(code, RETRYABLE.has(code));
  }
  return data as T;
}

// The bot can join a public channel on its own (channels:join), so a channel
// it isn't in yet only fails when it's private.
async function inviteJoiningFirst(channelId: string, slackId: string) {
  const invite = () =>
    slackApi("conversations.invite", { channel: channelId, users: slackId });
  try {
    await invite();
  } catch (error) {
    if (!(error instanceof SlackError) || error.code !== "not_in_channel")
      throw error;
    try {
      await slackApi("conversations.join", { channel: channelId });
    } catch (joinError) {
      // A join that may work later (rate limit, network) retries the job;
      // otherwise not_in_channel is the error an organizer can act on.
      throw joinError instanceof SlackError && joinError.retryable
        ? joinError
        : error;
    }
    await invite();
  }
}

export async function inviteToChannel(channelId: string, slackId: string) {
  try {
    await inviteJoiningFirst(channelId, slackId);
    return "ok" as const;
  } catch (error) {
    if (error instanceof SlackError && error.code === "already_in_channel") {
      return "already_in" as const;
    }
    throw error;
  }
}

// text is the notification and fallback; blocks, when given, are what shows.
export async function postDm(
  slackId: string,
  text: string,
  blocks?: unknown[],
): Promise<void> {
  await slackApi("chat.postMessage", {
    channel: slackId,
    text,
    ...(blocks ? { blocks } : {}),
  });
}
