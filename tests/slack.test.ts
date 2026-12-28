import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchSlackProfile,
  inviteToChannel,
  isSlackAvatarUrl,
  postDm,
  SlackError,
  slackApi,
} from "@/lib/slack";

const AVATAR = "https://avatars.slack-edge.com/2026-01-01/abc_192.png";

function slackReplies(body: unknown, status = 200) {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.stubEnv("SLACK_BOT_TOKEN", "xoxb-test-token");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const NONE = { avatarUrl: null, slackName: null, timeZone: null };

describe("fetchSlackProfile", () => {
  it("asks users.info for the user with the bot token and returns image_192", async () => {
    const fetchMock = slackReplies({
      ok: true,
      user: {
        profile: {
          image_72: "https://avatars.slack-edge.com/72.png",
          image_192: AVATAR,
        },
      },
    });
    await expect(fetchSlackProfile("U0ADA")).resolves.toEqual({
      avatarUrl: AVATAR,
      slackName: null,
      timeZone: null,
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://slack.com/api/users.info?user=U0ADA");
    expect(init.headers).toEqual({ Authorization: "Bearer xoxb-test-token" });
  });

  it("falls back to image_72", async () => {
    slackReplies({ ok: true, user: { profile: { image_72: AVATAR } } });
    const { avatarUrl } = await fetchSlackProfile("U0ADA");
    expect(avatarUrl).toBe(AVATAR);
  });

  it("uses display_name for the name", async () => {
    slackReplies({
      ok: true,
      user: { profile: { display_name: " ada ", real_name: "Ada Lovelace" } },
    });
    const { slackName } = await fetchSlackProfile("U0ADA");
    expect(slackName).toBe("ada");
  });

  it("falls back to real_name when display_name is blank", async () => {
    slackReplies({
      ok: true,
      user: { profile: { display_name: "  ", real_name: "Ada Lovelace" } },
    });
    const { slackName } = await fetchSlackProfile("U0ADA");
    expect(slackName).toBe("Ada Lovelace");
  });

  it("returns the user's Slack timezone", async () => {
    slackReplies({ ok: true, user: { tz: "America/New_York", profile: {} } });
    const { timeZone } = await fetchSlackProfile("U0ADA");
    expect(timeZone).toBe("America/New_York");
  });

  it("drops a timezone that isn't a real one", async () => {
    slackReplies({ ok: true, user: { tz: "Mars/Olympus", profile: {} } });
    const { timeZone } = await fetchSlackProfile("U0ADA");
    expect(timeZone).toBeNull();
  });

  it("ignores names that aren't strings or are too long", async () => {
    slackReplies({
      ok: true,
      user: { profile: { display_name: 42, real_name: "x".repeat(81) } },
    });
    const { slackName } = await fetchSlackProfile("U0ADA");
    expect(slackName).toBeNull();
  });

  it("returns nothing without calling Slack when there is no token or Slack ID", async () => {
    const fetchMock = slackReplies({ ok: true });
    await expect(fetchSlackProfile(null)).resolves.toEqual(NONE);
    await expect(fetchSlackProfile("not an id")).resolves.toEqual(NONE);
    vi.stubEnv("SLACK_BOT_TOKEN", "");
    await expect(fetchSlackProfile("U0ADA")).resolves.toEqual(NONE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns nothing when Slack says not ok", async () => {
    slackReplies({ ok: false, error: "user_not_found" });
    await expect(fetchSlackProfile("U0ADA")).resolves.toEqual(NONE);
  });

  it("returns nothing on HTTP errors and network failures", async () => {
    slackReplies({}, 500);
    await expect(fetchSlackProfile("U0ADA")).resolves.toEqual(NONE);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("timeout")));
    await expect(fetchSlackProfile("U0ADA")).resolves.toEqual(NONE);
  });

  it("rejects image URLs from hosts Slack doesn't use", async () => {
    slackReplies({
      ok: true,
      user: { profile: { image_192: "https://evil.example/a.png" } },
    });
    const { avatarUrl } = await fetchSlackProfile("U0ADA");
    expect(avatarUrl).toBeNull();
  });
});

describe("isSlackAvatarUrl", () => {
  it("accepts https Slack and Gravatar URLs only", () => {
    expect(isSlackAvatarUrl(AVATAR)).toBe(true);
    expect(isSlackAvatarUrl("https://secure.gravatar.com/avatar/x.jpg")).toBe(
      true,
    );
    expect(isSlackAvatarUrl("http://avatars.slack-edge.com/a.png")).toBe(false);
    expect(isSlackAvatarUrl("javascript:alert(1)")).toBe(false);
    expect(isSlackAvatarUrl(42)).toBe(false);
  });
});

async function slackErrorFrom(promise: Promise<unknown>): Promise<SlackError> {
  const error = await promise.then(
    () => {
      throw new Error("expected a SlackError");
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(SlackError);
  return error as SlackError;
}

describe("slackApi", () => {
  it("POSTs JSON to the method with the bot token in the Authorization header only", async () => {
    const fetchMock = slackReplies({ ok: true, ts: "1.2" });
    await expect(
      slackApi("chat.postMessage", { channel: "U0ADA", text: "hi" }),
    ).resolves.toEqual({ ok: true, ts: "1.2" });

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://slack.com/api/chat.postMessage");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      Authorization: "Bearer xoxb-test-token",
      "Content-Type": "application/json; charset=utf-8",
    });
    expect(JSON.parse(init.body)).toEqual({ channel: "U0ADA", text: "hi" });
    expect(String(url)).not.toContain("xoxb");
    expect(init.body).not.toContain("xoxb");
  });

  it("sends read methods as a form, since Slack refuses JSON there", async () => {
    const fetchMock = slackReplies({ ok: true, members: [] });
    await slackApi("conversations.members", { channel: "C1", limit: 1000 });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers["Content-Type"]).toBe(
      "application/x-www-form-urlencoded",
    );
    expect(String(init.body)).toBe("channel=C1&limit=1000");
  });

  it("throws a permanent SlackError carrying Slack's error code", async () => {
    slackReplies({ ok: false, error: "user_not_found" });
    const error = await slackErrorFrom(
      slackApi("conversations.invite", { channel: "C1", users: "U0ADA" }),
    );
    expect(error.code).toBe("user_not_found");
    expect(error.retryable).toBe(false);
  });

  it.each(["ratelimited", "rate_limited", "internal_error", "fatal_error"])(
    "treats %s as retryable",
    async (code) => {
      slackReplies({ ok: false, error: code });
      const error = await slackErrorFrom(slackApi("chat.postMessage", {}));
      expect(error.code).toBe(code);
      expect(error.retryable).toBe(true);
    },
  );

  it.each([429, 500, 503])("treats HTTP %i as retryable", async (status) => {
    slackReplies({}, status);
    const error = await slackErrorFrom(slackApi("chat.postMessage", {}));
    expect(error.code).toBe(`http_${status}`);
    expect(error.retryable).toBe(true);
  });

  it("treats a network failure as retryable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("timeout")));
    const error = await slackErrorFrom(slackApi("chat.postMessage", {}));
    expect(error.code).toBe("network");
    expect(error.retryable).toBe(true);
  });

  it("never puts the token in the error message", async () => {
    slackReplies({ ok: false, error: "invalid_auth" });
    const error = await slackErrorFrom(slackApi("chat.postMessage", {}));
    expect(error.message).not.toContain("xoxb");
  });

  it("fails without calling Slack when SLACK_BOT_TOKEN is missing", async () => {
    const fetchMock = slackReplies({ ok: true });
    vi.stubEnv("SLACK_BOT_TOKEN", "");
    const error = await slackErrorFrom(slackApi("chat.postMessage", {}));
    expect(error.code).toBe("no_token");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("postDm", () => {
  it("posts to the user's ID so Slack opens the DM", async () => {
    const fetchMock = slackReplies({ ok: true });
    await postDm("U0ADA", "You're in!");
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://slack.com/api/chat.postMessage");
    expect(JSON.parse(init.body)).toEqual({
      channel: "U0ADA",
      text: "You're in!",
    });
  });
});

describe("inviteToChannel", () => {
  it("invites one user and returns ok", async () => {
    const fetchMock = slackReplies({ ok: true });
    await expect(inviteToChannel("C0EVENT", "U0ADA")).resolves.toBe("ok");
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://slack.com/api/conversations.invite");
    expect(JSON.parse(init.body)).toEqual({
      channel: "C0EVENT",
      users: "U0ADA",
    });
  });

  it("counts already_in_channel as success", async () => {
    slackReplies({ ok: false, error: "already_in_channel" });
    await expect(inviteToChannel("C0EVENT", "U0ADA")).resolves.toBe(
      "already_in",
    );
  });

  it("rethrows other errors", async () => {
    slackReplies({ ok: false, error: "user_not_found" });
    const error = await slackErrorFrom(inviteToChannel("C0EVENT", "U0ADA"));
    expect(error.code).toBe("user_not_found");
    expect(error.retryable).toBe(false);
  });

  // One reply per Slack call, in order.
  function slackRepliesInTurn(...bodies: unknown[]) {
    const fetchMock = vi.fn();
    for (const body of bodies)
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body)));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  const methods = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.map(([url]) => String(url).split("/api/")[1]);

  it("joins a public channel it isn't in, then invites", async () => {
    const fetchMock = slackRepliesInTurn(
      { ok: false, error: "not_in_channel" },
      { ok: true },
      { ok: true },
    );
    await expect(inviteToChannel("C0EVENT", "U0ADA")).resolves.toBe("ok");
    expect(methods(fetchMock)).toEqual([
      "conversations.invite",
      "conversations.join",
      "conversations.invite",
    ]);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      channel: "C0EVENT",
    });
  });

  it("still reports not_in_channel when it can't join (private channel)", async () => {
    const fetchMock = slackRepliesInTurn(
      { ok: false, error: "not_in_channel" },
      { ok: false, error: "method_not_supported_for_channel_type" },
    );
    const error = await slackErrorFrom(inviteToChannel("G0EVENT", "U0ADA"));
    expect(error.code).toBe("not_in_channel");
    expect(error.retryable).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries later when the join is rate limited", async () => {
    slackRepliesInTurn(
      { ok: false, error: "not_in_channel" },
      { ok: false, error: "ratelimited" },
    );
    const error = await slackErrorFrom(inviteToChannel("C0EVENT", "U0ADA"));
    expect(error.retryable).toBe(true);
  });
});
