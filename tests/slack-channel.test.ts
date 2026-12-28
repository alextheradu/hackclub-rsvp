import { describe, expect, it, vi } from "vitest";
import { SlackError } from "@/lib/slack";
import { checkSlackChannel, parseSlackChannel } from "@/lib/slack-channel";

describe("parseSlackChannel", () => {
  it.each([
    ["C0123ABCD", "C0123ABCD"],
    ["  C0123ABCD ", "C0123ABCD"],
    ["G0PRIVATE1", "G0PRIVATE1"],
    ["https://hackclub.slack.com/archives/C0123ABCD", "C0123ABCD"],
    ["https://hackclub.slack.com/archives/C0123ABCD/p1700000000000", "C0123ABCD"],
    ["https://app.slack.com/client/T0266FRGM/C0123ABCD", "C0123ABCD"],
    ["https://app.slack.com/client/T0266FRGM/C0123ABCD/thread/x", "C0123ABCD"],
  ])("reads %s as %s", (input, id) => {
    expect(parseSlackChannel(input)).toEqual({ ok: true, channelId: id });
  });

  it("treats empty input as no channel", () => {
    expect(parseSlackChannel("   ")).toEqual({ ok: true, channelId: null });
  });

  it.each([
    "#general",
    "general",
    "GAMEDEVSX",
    "c0123abcd",
    "U0123ABCD",
    "D0123ABCD",
    "C01",
    "http://hackclub.slack.com/archives/C0123ABCD",
    "https://evil.example.com/archives/C0123ABCD",
    "https://slack.com.evil.example/archives/C0123ABCD",
    "https://hackclub.slack.com/team/U0123ABCD",
    "https://app.slack.com/client/T0266FRGM",
  ])("rejects %s", (input) => {
    expect(parseSlackChannel(input)).toEqual({ ok: false });
  });
});

describe("checkSlackChannel", () => {
  const api = (result: unknown) =>
    vi.fn(async () => {
      if (result instanceof Error) throw result;
      return result;
    });

  it("passes when the bot is in the channel", async () => {
    const fake = api({ ok: true, channel: { is_member: true } });
    expect(await checkSlackChannel("C0123ABCD", fake)).toBe("ok");
    expect(fake).toHaveBeenCalledWith("conversations.info", {
      channel: "C0123ABCD",
    });
  });

  it("asks for the bot to be added when it isn't a member", async () => {
    expect(
      await checkSlackChannel(
        "C0123ABCD",
        api({ ok: true, channel: { is_member: false } }),
      ),
    ).toBe("not_member");
  });

  it("passes a public channel the bot isn't in, since it joins on its own", async () => {
    expect(
      await checkSlackChannel(
        "C0123ABCD",
        api({ ok: true, channel: { is_member: false, is_private: false } }),
      ),
    ).toBe("ok");
  });

  it("asks for the bot to be added to a private channel", async () => {
    expect(
      await checkSlackChannel(
        "C0123ABCD",
        api({ ok: true, channel: { is_member: false, is_private: true } }),
      ),
    ).toBe("not_member");
  });

  it("rejects archived channels", async () => {
    expect(
      await checkSlackChannel(
        "C0123ABCD",
        api({ ok: true, channel: { is_member: true, is_archived: true } }),
      ),
    ).toBe("archived");
  });

  it("reports unknown channels", async () => {
    expect(
      await checkSlackChannel(
        "C0123ABCD",
        api(new SlackError("channel_not_found", false)),
      ),
    ).toBe("not_found");
  });

  it.each(["no_token", "missing_scope"])(
    "lets the save through when it can't check (%s)",
    async (code) => {
      expect(
        await checkSlackChannel("C0123ABCD", api(new SlackError(code, false))),
      ).toBe("ok");
    },
  );

  it("asks to retry when Slack is unreachable", async () => {
    expect(
      await checkSlackChannel(
        "C0123ABCD",
        api(new SlackError("network", true)),
      ),
    ).toBe("unavailable");
  });

  describe("chosen by an organizer", () => {
    const channel = (isPrivate: boolean, pages: string[][]) =>
      vi.fn(async (method: string, body: Record<string, unknown>) => {
        if (method === "conversations.info")
          return { channel: { is_member: true, is_private: isPrivate } };
        const at = Number(body.cursor ?? 0);
        const next = at + 1 < pages.length ? String(at + 1) : "";
        return { members: pages[at], response_metadata: { next_cursor: next } };
      });

    it("lets them use a private channel only if they're in it", async () => {
      const check = (organizer: string | null) =>
        checkSlackChannel(
          "C0123ABCD",
          channel(true, [["U1"], ["U2"]]),
          organizer,
        );
      expect(await check("U1")).toBe("ok");
      expect(await check("U2")).toBe("ok");
      expect(await check("U3")).toBe("not_yours");
      expect(await check(null)).toBe("not_yours");
    });

    it("lets anyone use a public channel", async () => {
      const fake = channel(false, [[]]);
      expect(await checkSlackChannel("C0123ABCD", fake, "U3")).toBe("ok");
    });
  });
});
