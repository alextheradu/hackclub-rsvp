import { resolve } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { closePool, getPool } from "@/lib/db";
import type { Eligibility } from "@/lib/eligibility";
import { verifyFeedbackToken } from "@/lib/feedback-token";
import type { OutboxJob } from "@/lib/outbox";
import { cancelRsvp, createRsvp } from "@/lib/rsvps";
import { SlackError } from "@/lib/slack";
import { FEEDBACK_ACTION_ID, slackSender } from "@/lib/slack-sender";
import { runMigrations } from "../scripts/migrate.mjs";
import { resetDb, wipeSchema } from "./helpers/db";

beforeAll(async () => {
  await wipeSchema();
  await runMigrations(getPool(), resolve(__dirname, "../migrations"));
});

beforeEach(async () => {
  await resetDb();
});

afterAll(async () => {
  await closePool();
});

function fakeSlack(eligibility: Eligibility = "eligible") {
  const dms: { slackId: string; text: string; blocks?: unknown[] }[] = [];
  const invites: { channelId: string; slackId: string }[] = [];
  const deps = {
    postDm: vi.fn(async (slackId: string, text: string, blocks?: unknown[]) => {
      dms.push({ slackId, text, blocks });
    }),
    inviteToChannel: vi.fn(async (channelId: string, slackId: string) => {
      invites.push({ channelId, slackId });
      return "ok" as const;
    }),
    checkEligibility: vi.fn(async () => eligibility),
  };
  return { dms, invites, deps };
}

function job(kind: string, rsvpId: number): OutboxJob {
  return { id: 1, channel: "slack", kind, payload: { rsvpId }, attempts: 1 };
}

async function setup(
  opts: {
    capacity?: number | null;
    channel?: string | null;
    requiresVerification?: boolean;
    title?: string;
  } = {},
) {
  const pool = getPool();
  const users = await pool.query(
    `INSERT INTO users (hca_id, email, name, slack_id, ysws_eligible) VALUES
       ('ident!a', 'ada@example.com', 'Ada', 'U0ADA', true),
       ('ident!b', 'grace@example.com', 'Grace', 'U0GRACE', true),
       ('ident!c', 'linus@example.com', 'Linus', NULL, true)
     RETURNING id`,
  );
  const org = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ('Hack Club', 'hack-club') RETURNING id",
  );
  const event = await pool.query(
    `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind, capacity, timezone,
                         slack_channel_id, requires_verification)
     VALUES (now(), $1, 'hack-night', $2, now() + interval '7 days', 'irl', $3, 'UTC', $4, $5)
     RETURNING id`,
    [
      org.rows[0].id,
      opts.title ?? "Hack Night",
      opts.capacity ?? null,
      opts.channel === undefined ? "C0EVENT" : opts.channel,
      opts.requiresVerification ?? false,
    ],
  );
  return {
    ada: Number(users.rows[0].id),
    grace: Number(users.rows[1].id),
    linus: Number(users.rows[2].id),
    eventId: Number(event.rows[0].id),
  };
}

async function rsvp(eventId: number, userId: number): Promise<number> {
  const result = await createRsvp(eventId, userId);
  if ("error" in result) throw new Error(result.error);
  return result.id;
}

describe("slackSender DMs", () => {
  it("says when and where, with the link only for people who are going", async () => {
    const { ada, grace, eventId } = await setup({ capacity: 1 });
    await getPool().query(
      `UPDATE events SET location_display = 'HQ <1>', online_url = 'https://meet.example/x',
              starts_at = '2027-01-15T18:00:00Z'`,
    );
    const going = await rsvp(eventId, ada);
    const waiting = await rsvp(eventId, grace);
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("rsvp_confirmed", going));
    await slackSender(slack.deps)(job("rsvp_waitlisted", waiting));
    expect(slack.dms[0].text).toContain("Jan 15, 2027");
    expect(slack.dms[0].text).toContain("HQ &lt;1&gt;");
    expect(slack.dms[0].text).toContain("https://meet.example/x");
    expect(slack.dms[1].text).toContain("Online");
    expect(slack.dms[1].text).not.toContain("meet.example");
  });

  it("drops a reminder that was held up until after the event started", async () => {
    const { ada, eventId } = await setup();
    const rsvpId = await rsvp(eventId, ada);
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("event_reminder", rsvpId));
    expect(slack.dms).toHaveLength(1);
    await getPool().query("UPDATE events SET starts_at = now()");
    await slackSender(slack.deps)(job("event_reminder", rsvpId));
    expect(slack.dms).toHaveLength(1);
  });

  it("DMs the attendee's Slack ID with the event title and link", async () => {
    const { ada, eventId } = await setup();
    const rsvpId = await rsvp(eventId, ada);
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("rsvp_confirmed", rsvpId));

    expect(slack.dms).toHaveLength(1);
    expect(slack.dms[0].slackId).toBe("U0ADA");
    expect(slack.dms[0].text).toContain("Hack Night");
    expect(slack.dms[0].text).toContain("/hack-night");
  });

  it("links a sub-RSVP's DM to its own page under the program", async () => {
    const { ada, eventId } = await setup();
    const sub = await getPool().query(
      `INSERT INTO events (published_at, org_id, parent_id, slug, title, starts_at, kind)
       SELECT now(), org_id, id, 'kickoff', 'Kickoff', now() + interval '3 days', 'ysws'
       FROM events WHERE id = $1 RETURNING id`,
      [eventId],
    );
    const rsvpId = await rsvp(Number(sub.rows[0].id), ada);
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("rsvp_confirmed", rsvpId));

    expect(slack.dms[0].text).toContain("Kickoff");
    expect(slack.dms[0].text).toContain("/hack-night/kickoff");
  });

  it("says a cancelled program's events went with it, only when it has some", async () => {
    const { ada, eventId } = await setup();
    const rsvpId = await rsvp(eventId, ada);
    const note = "The events under it are cancelled too";
    const cancelled = async () => {
      const slack = fakeSlack();
      await slackSender(slack.deps)(job("event_cancelled", rsvpId));
      return slack.dms[0].text;
    };
    await getPool().query("UPDATE events SET cancelled_at = now()");
    expect(await cancelled()).not.toContain(note);

    await getPool().query(
      `INSERT INTO events (published_at, org_id, parent_id, slug, title, kind, cancelled_at)
       SELECT now(), org_id, id, 'kickoff', 'Kickoff', 'ysws', now() FROM events
       WHERE id = $1`,
      [eventId],
    );
    const text = await cancelled();
    expect(text).toContain("Cancelled: Hack Night");
    expect(text).toContain(note);
  });

  it("keeps the hackclub.rsvp link when the event has a custom domain, so it still unfurls", async () => {
    const { ada, eventId } = await setup();
    await getPool().query(
      `INSERT INTO custom_domains (event_id, host, status, expires_at)
       VALUES ($1, 'rsvp.theirysws.org', 'active', now() + interval '30 days')`,
      [eventId],
    );
    const rsvpId = await rsvp(eventId, ada);
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("rsvp_confirmed", rsvpId));

    expect(slack.dms[0].text).toContain("/hack-night");
    expect(slack.dms[0].text).not.toContain("theirysws.org");
  });

  it("escapes &, < and > in the title so it can't ping or link in Slack", async () => {
    const { ada, eventId } = await setup({ title: "<!channel> & <@U0EVIL>" });
    const rsvpId = await rsvp(eventId, ada);
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("rsvp_confirmed", rsvpId));

    const text = slack.dms[0].text;
    expect(text).not.toContain("<!channel>");
    expect(text).not.toContain("<@U0EVIL>");
    expect(text).toContain("&lt;!channel&gt; &amp; &lt;@U0EVIL&gt;");
  });

  it("does nothing for a user without a Slack ID", async () => {
    const { linus, eventId } = await setup();
    const rsvpId = await rsvp(eventId, linus);
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("rsvp_confirmed", rsvpId));
    expect(slack.deps.postDm).not.toHaveBeenCalled();
  });

  it("skips the DM when the RSVP was cancelled before sending", async () => {
    const { ada, eventId } = await setup();
    const rsvpId = await rsvp(eventId, ada);
    await cancelRsvp(eventId, ada);
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("rsvp_confirmed", rsvpId));
    expect(slack.deps.postDm).not.toHaveBeenCalled();
  });

  it("skips the DM when notifications are off", async () => {
    const { ada, eventId } = await setup();
    const rsvpId = await rsvp(eventId, ada);
    await getPool().query(
      "UPDATE rsvps SET notifications_enabled = false WHERE id = $1",
      [rsvpId],
    );
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("rsvp_confirmed", rsvpId));
    expect(slack.deps.postDm).not.toHaveBeenCalled();
  });

  it("only DMs the waitlist message while the person is still waitlisted", async () => {
    const { ada, grace, eventId } = await setup({ capacity: 1 });
    await rsvp(eventId, ada);
    const graceRsvp = await rsvp(eventId, grace);
    await cancelRsvp(eventId, ada);
    const slack = fakeSlack();
    const send = slackSender(slack.deps);
    await send(job("rsvp_waitlisted", graceRsvp));
    await send(job("waitlist_promoted", graceRsvp));
    expect(slack.dms).toHaveLength(1);
    expect(slack.dms[0].slackId).toBe("U0GRACE");
  });

  it("passes Slack errors through so the outbox can retry or fail them", async () => {
    const { ada, eventId } = await setup();
    const rsvpId = await rsvp(eventId, ada);
    const slack = fakeSlack();
    slack.deps.postDm.mockRejectedValueOnce(
      new SlackError("ratelimited", true),
    );
    await expect(
      slackSender(slack.deps)(job("rsvp_confirmed", rsvpId)),
    ).rejects.toMatchObject({ code: "ratelimited", retryable: true });
  });

  it("says the organizers removed them, with no time or place", async () => {
    const { ada, eventId } = await setup();
    await getPool().query("UPDATE events SET location_display = 'HQ'");
    await getPool().query("UPDATE users SET email = NULL WHERE id = $1", [ada]);
    const rsvpId = await rsvp(eventId, ada);
    await cancelRsvp(eventId, ada);
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("rsvp_removed", rsvpId));
    expect(slack.dms).toHaveLength(1);
    expect(slack.dms[0].text).toMatch(
      /^\*The organizers removed your RSVP to Hack Night\*\nhttps:\S+$/,
    );
  });

  it("DMs waitlisted people about an event change too", async () => {
    const { ada, grace, eventId } = await setup({ capacity: 1 });
    await rsvp(eventId, ada);
    const graceRsvp = await rsvp(eventId, grace);
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("event_changed", graceRsvp));
    expect(slack.dms).toHaveLength(1);
    expect(slack.dms[0].slackId).toBe("U0GRACE");
    expect(slack.dms[0].text).toContain("Updated: Hack Night");
  });

  it("DMs a broadcast with its text escaped so it can't ping", async () => {
    const { ada, eventId } = await setup();
    const rsvpId = await rsvp(eventId, ada);
    const slack = fakeSlack();
    await slackSender(slack.deps)({
      ...job("event_broadcast", rsvpId),
      payload: { rsvpId, message: "Doors at 6 <!channel>" },
    });
    expect(slack.dms).toHaveLength(1);
    expect(slack.dms[0].text).toContain("Update from Hack Club: Hack Night");
    expect(slack.dms[0].text).toContain("Doors at 6 &lt;!channel&gt;");
    expect(slack.dms[0].text).toContain("/hack-night");
  });

  it("skips a broadcast for someone who muted the event", async () => {
    const { ada, eventId } = await setup();
    const rsvpId = await rsvp(eventId, ada);
    await getPool().query(
      "UPDATE rsvps SET notifications_enabled = false WHERE id = $1",
      [rsvpId],
    );
    const slack = fakeSlack();
    await slackSender(slack.deps)({
      ...job("event_broadcast", rsvpId),
      payload: { rsvpId, message: "hi" },
    });
    expect(slack.dms).toHaveLength(0);
  });

  it("does not send a broadcast that lost its text", async () => {
    const { ada, eventId } = await setup();
    const rsvpId = await rsvp(eventId, ada);
    const slack = fakeSlack();
    await expect(
      slackSender(slack.deps)(job("event_broadcast", rsvpId)),
    ).rejects.toThrow("event_broadcast_missing_message");
    expect(slack.dms).toHaveLength(0);
  });

  it("DMs a feedback request with a button and a signed web link", async () => {
    vi.stubEnv("SESSION_SECRET", "test-secret");
    const { ada, eventId } = await setup();
    const rsvpId = await rsvp(eventId, ada);
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("feedback_request", rsvpId));
    vi.unstubAllEnvs();

    expect(slack.dms).toHaveLength(1);
    expect(slack.dms[0].text).toContain("How was Hack Night?");
    const token = slack.dms[0].text.match(
      /https:\/\/hackclub\.rsvp\/feedback\?t=(\S+)/,
    )?.[1];
    expect(token && verifyFeedbackToken(token, "test-secret")).toBe(rsvpId);
    expect(JSON.stringify(slack.dms[0].blocks)).toContain(
      `"action_id":"${FEEDBACK_ACTION_ID}","value":"${rsvpId}"`,
    );
  });

  it("warns an organizer that a custom domain is about to expire, while it's active", async () => {
    const { ada, linus, eventId } = await setup({ title: "Hack <Night>" });
    const { rows } = await getPool().query(
      `INSERT INTO custom_domains (event_id, host, status, expires_at)
       VALUES ($1, 'rsvp.ysws.org', 'active', '2027-01-15T12:00:00Z') RETURNING id`,
      [eventId],
    );
    const slack = fakeSlack();
    const warn = (userId: number) =>
      slackSender(slack.deps)({
        ...job("domain_expiring", 0),
        payload: { domainId: Number(rows[0].id), userId },
      });
    await warn(ada);
    expect(slack.dms).toHaveLength(1);
    expect(slack.dms[0].slackId).toBe("U0ADA");
    expect(slack.dms[0].text).toContain(
      "*rsvp.ysws.org expires on January 15, 2027*",
    );
    expect(slack.dms[0].text).toContain("Hack &lt;Night&gt;");
    // The address that keeps working, not the domain that won't.
    expect(slack.dms[0].text).toContain("https://hackclub.rsvp/hack-night");

    await warn(linus);
    await getPool().query("UPDATE custom_domains SET status = 'removed'");
    await warn(ada);
    expect(slack.dms).toHaveLength(1);
  });

  it("rejects an unknown kind as permanent", async () => {
    const slack = fakeSlack();
    await expect(
      slackSender(slack.deps)(job("mystery", 1)),
    ).rejects.toMatchObject({ retryable: false });
  });
});

describe("slackSender channel invites", () => {
  it("invites a confirmed attendee to the event's channel", async () => {
    const { ada, eventId } = await setup();
    const rsvpId = await rsvp(eventId, ada);
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("channel_invite", rsvpId));
    expect(slack.invites).toEqual([{ channelId: "C0EVENT", slackId: "U0ADA" }]);
    expect(slack.deps.checkEligibility).not.toHaveBeenCalled();
  });

  it("invites to the channel the job was queued for", async () => {
    const { ada, eventId } = await setup();
    const rsvpId = await rsvp(eventId, ada);
    const slack = fakeSlack();
    await slackSender(slack.deps)({
      ...job("channel_invite", rsvpId),
      payload: { rsvpId, channelId: "C0EVENT" },
    });
    expect(slack.invites).toEqual([{ channelId: "C0EVENT", slackId: "U0ADA" }]);
  });

  it("skips a job queued for a channel the organizer has since changed", async () => {
    const { ada, eventId } = await setup();
    const rsvpId = await rsvp(eventId, ada);
    const slack = fakeSlack();
    await slackSender(slack.deps)({
      ...job("channel_invite", rsvpId),
      payload: { rsvpId, channelId: "C0OLDCHAN" },
    });
    expect(slack.deps.inviteToChannel).not.toHaveBeenCalled();
  });

  it("does nothing when the event has no Slack channel", async () => {
    const { ada, eventId } = await setup({ channel: null });
    const rsvpId = await rsvp(eventId, ada);
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("channel_invite", rsvpId));
    expect(slack.deps.inviteToChannel).not.toHaveBeenCalled();
  });

  it("does nothing for a waitlisted attendee", async () => {
    const { ada, grace, eventId } = await setup({ capacity: 1 });
    await rsvp(eventId, ada);
    const graceRsvp = await rsvp(eventId, grace);
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("channel_invite", graceRsvp));
    expect(slack.deps.inviteToChannel).not.toHaveBeenCalled();
  });

  it("does nothing for a user without a Slack ID", async () => {
    const { linus, eventId } = await setup();
    const rsvpId = await rsvp(eventId, linus);
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("channel_invite", rsvpId));
    expect(slack.deps.inviteToChannel).not.toHaveBeenCalled();
  });

  it("does nothing once the event is cancelled", async () => {
    const { ada, eventId } = await setup();
    const rsvpId = await rsvp(eventId, ada);
    await getPool().query(
      "UPDATE events SET cancelled_at = now() WHERE id = $1",
      [eventId],
    );
    const slack = fakeSlack();
    await slackSender(slack.deps)(job("channel_invite", rsvpId));
    expect(slack.deps.inviteToChannel).not.toHaveBeenCalled();
  });

  it("re-checks eligibility with HCA before inviting on verified-only events", async () => {
    const { ada, eventId } = await setup({ requiresVerification: true });
    const rsvpId = await rsvp(eventId, ada);
    const slack = fakeSlack("eligible");
    await slackSender(slack.deps)(job("channel_invite", rsvpId));
    expect(slack.deps.checkEligibility).toHaveBeenCalledWith("U0ADA");
    expect(slack.invites).toHaveLength(1);
  });

  it.each<Eligibility>(["not_eligible", "unknown"])(
    "never invites when HCA says %s, and fails the job permanently",
    async (eligibility) => {
      const { ada, eventId } = await setup({ requiresVerification: true });
      const rsvpId = await rsvp(eventId, ada);
      const slack = fakeSlack(eligibility);
      await expect(
        slackSender(slack.deps)(job("channel_invite", rsvpId)),
      ).rejects.toMatchObject({ retryable: false });
      expect(slack.deps.inviteToChannel).not.toHaveBeenCalled();
    },
  );
});

describe("slackSender organizer invites", () => {
  function organizerJob(payload: Record<string, unknown>): OutboxJob {
    return {
      id: 1,
      channel: "slack",
      kind: "organizer_invite",
      payload,
      attempts: 1,
    };
  }

  it("invites the user to the organizer channel from the job", async () => {
    const { ada } = await setup();
    const slack = fakeSlack();
    await slackSender(slack.deps)(
      organizerJob({ userId: ada, channelId: "C0ORGANIZERS" }),
    );
    expect(slack.invites).toEqual([
      { channelId: "C0ORGANIZERS", slackId: "U0ADA" },
    ]);
    expect(slack.deps.checkEligibility).not.toHaveBeenCalled();
  });

  it("uses the user's current Slack ID, not the one at signup", async () => {
    const { ada } = await setup();
    await getPool().query("UPDATE users SET slack_id = 'U0NEW' WHERE id = $1", [
      ada,
    ]);
    const slack = fakeSlack();
    await slackSender(slack.deps)(
      organizerJob({ userId: ada, channelId: "C0ORGANIZERS" }),
    );
    expect(slack.invites).toEqual([
      { channelId: "C0ORGANIZERS", slackId: "U0NEW" },
    ]);
  });

  it("does nothing once the user has no Slack ID", async () => {
    const { linus } = await setup();
    const slack = fakeSlack();
    await slackSender(slack.deps)(
      organizerJob({ userId: linus, channelId: "C0ORGANIZERS" }),
    );
    expect(slack.deps.inviteToChannel).not.toHaveBeenCalled();
  });

  it("does nothing for a user that no longer exists", async () => {
    const slack = fakeSlack();
    await slackSender(slack.deps)(
      organizerJob({ userId: 999, channelId: "C0ORGANIZERS" }),
    );
    expect(slack.deps.inviteToChannel).not.toHaveBeenCalled();
  });

  it("fails permanently when the job has no channel", async () => {
    const { ada } = await setup();
    const slack = fakeSlack();
    await expect(
      slackSender(slack.deps)(organizerJob({ userId: ada })),
    ).rejects.toMatchObject({ retryable: false });
    expect(slack.deps.inviteToChannel).not.toHaveBeenCalled();
  });
});

describe("slackSender co-organizer DMs", () => {
  function added(eventId: number, userId: number, addedBy: number): OutboxJob {
    return {
      id: 1,
      channel: "slack",
      kind: "organizer_added",
      payload: { eventId, userId, addedBy },
      attempts: 1,
    };
  }

  async function addTo(eventId: number, userId: number, addedBy: number) {
    await getPool().query(
      "INSERT INTO event_organizers (event_id, user_id, added_by) VALUES ($1, $2, $3)",
      [eventId, userId, addedBy],
    );
  }

  it("DMs someone added, with who added them and where to manage it", async () => {
    const { ada, grace, eventId } = await setup();
    await addTo(eventId, grace, ada);
    const { dms, deps } = fakeSlack();
    await slackSender(deps)(added(eventId, grace, ada));
    expect(dms).toHaveLength(1);
    expect(dms[0].slackId).toBe("U0GRACE");
    expect(dms[0].text).toContain(
      "*You're an organizer of Hack Night on hackclub.rsvp*",
    );
    expect(dms[0].text).toContain(
      "Ada added you as an organizer of Hack Night.",
    );
    expect(dms[0].text).toMatch(
      /https:\/\/[^\s]+\/dashboard\/events\/hack-night/,
    );
  });

  it("escapes the event title so it can't ping", async () => {
    const { ada, grace, eventId } = await setup({ title: "<!channel> Night" });
    await addTo(eventId, grace, ada);
    const { dms, deps } = fakeSlack();
    await slackSender(deps)(added(eventId, grace, ada));
    expect(dms[0].text).toContain("&lt;!channel&gt; Night");
    expect(dms[0].text).not.toContain("<!channel>");
  });

  it("skips someone with no Slack account linked", async () => {
    const { ada, linus, eventId } = await setup();
    await addTo(eventId, linus, ada);
    const { dms, deps } = fakeSlack();
    await slackSender(deps)(added(eventId, linus, ada));
    expect(dms).toEqual([]);
  });

  it("skips someone removed before it went out", async () => {
    const { ada, grace, eventId } = await setup();
    const { dms, deps } = fakeSlack();
    await slackSender(deps)(added(eventId, grace, ada));
    expect(dms).toEqual([]);
  });
});
