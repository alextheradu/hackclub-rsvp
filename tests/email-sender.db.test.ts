import { resolve } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { closePool, getPool } from "@/lib/db";
import { emailSender } from "@/lib/email-sender";
import { cancelEvent } from "@/lib/events";
import {
  addOrganizer,
  addOrganizerById,
  cancelInvite,
  removeOrganizer,
} from "@/lib/event-organizers";
import { verifyFeedbackToken } from "@/lib/feedback-token";
import type { Mail } from "@/lib/mail";
import { enqueue } from "@/lib/outbox";
import { runOutboxOnce } from "@/lib/outbox-worker";
import { cancelRsvp, createRsvp, removeGuest } from "@/lib/rsvps";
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

function fakeTransport() {
  const sent: (Mail & { from: string })[] = [];
  return {
    sent,
    sendMail: async (mail: Mail & { from: string }) => void sent.push(mail),
  };
}

async function setup(capacity: number | null = null) {
  const pool = getPool();
  const users = await pool.query(
    `INSERT INTO users (hca_id, email, name) VALUES ('ident!a', 'ada@example.com', 'Ada'), ('ident!b', 'grace@example.com', 'Grace')
     RETURNING id`,
  );
  const org = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ('Hack Club', 'hack-club') RETURNING id",
  );
  const event = await pool.query(
    `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind, capacity, timezone)
     VALUES (now(), $1, 'hack-night', 'Hack Night', now() + interval '7 days', 'irl', $2, 'America/New_York') RETURNING id`,
    [org.rows[0].id, capacity],
  );
  return {
    ada: Number(users.rows[0].id),
    grace: Number(users.rows[1].id),
    eventId: Number(event.rows[0].id),
  };
}

describe("emailSender", () => {
  it("emails a confirmation to the attendee", async () => {
    const { ada, eventId } = await setup();
    await createRsvp(eventId, ada);
    const transport = fakeTransport();
    const result = await runOutboxOnce({
      email: emailSender(transport, "RSVP <alex@alexradu.co>"),
    });
    expect(result.sent).toBe(1);
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]).toMatchObject({
      from: "RSVP <alex@alexradu.co>",
      to: "ada@example.com",
      subject: "You're going to Hack Night",
    });
    expect(transport.sent[0].text).toContain("/hack-night");
  });

  it("sends nothing to someone without an email, and doesn't retry", async () => {
    const { ada, eventId } = await setup();
    await getPool().query("UPDATE users SET email = NULL WHERE id = $1", [ada]);
    await createRsvp(eventId, ada);
    const transport = fakeTransport();
    const result = await runOutboxOnce({
      email: emailSender(transport, "a@b.c"),
    });
    expect(result.sent).toBe(1);
    expect(transport.sent).toHaveLength(0);
  });

  it("drops a reminder that was held up until after the event started", async () => {
    const { ada, eventId } = await setup();
    const rsvp = await createRsvp(eventId, ada);
    if (!("id" in rsvp)) throw new Error("expected an RSVP");
    await getPool().query("DELETE FROM outbox");
    await getPool().query(
      "UPDATE events SET starts_at = now() - interval '1 minute' WHERE id = $1",
      [eventId],
    );
    await enqueue(getPool(), {
      channel: "email",
      kind: "event_reminder",
      payload: { rsvpId: rsvp.id },
    });
    const transport = fakeTransport();
    const result = await runOutboxOnce({
      email: emailSender(transport, "a@b.c"),
    });
    expect(result.sent).toBe(1);
    expect(transport.sent).toHaveLength(0);
  });

  async function attachDomain(
    eventId: number,
    status: string,
    expires = "now() + interval '30 days'",
  ) {
    await getPool().query(
      `INSERT INTO custom_domains (event_id, host, status, expires_at)
       VALUES ($1, 'rsvp.theirysws.org', $2, ${expires})`,
      [eventId, status],
    );
  }

  async function confirmationText(eventId: number, userId: number) {
    await createRsvp(eventId, userId);
    const transport = fakeTransport();
    await runOutboxOnce({ email: emailSender(transport, "a@b.c") });
    expect(transport.sent).toHaveLength(1);
    return transport.sent[0].text;
  }

  it("says a cancelled program's events went with it, only when it has some", async () => {
    const { ada, grace, eventId } = await setup();
    const note = "The events under it are cancelled too";
    const cancelText = async (userId: number) => {
      await getPool().query("UPDATE events SET cancelled_at = NULL");
      await createRsvp(eventId, userId);
      // Drop the confirmation, so only the cancellation is left to send.
      await getPool().query("DELETE FROM outbox");
      // userId null: cancelled by a site admin, who needs no membership.
      await cancelEvent(null, eventId);
      const transport = fakeTransport();
      await runOutboxOnce({ email: emailSender(transport, "a@b.c") });
      expect(transport.sent).toHaveLength(1);
      return transport.sent[0];
    };

    expect((await cancelText(ada)).text).not.toContain(note);

    await getPool().query("DELETE FROM rsvps");
    await getPool().query(
      `INSERT INTO events (published_at, org_id, parent_id, slug, title, kind)
       SELECT now(), org_id, id, 'kickoff', 'Kickoff', 'ysws' FROM events WHERE id = $1`,
      [eventId],
    );
    const mail = await cancelText(grace);
    expect(mail.subject).toBe("Cancelled: Hack Night");
    expect(mail.text).toContain(note);
    expect(mail.html).toContain(note);
  });

  it("links a sub-RSVP's email to its own page under the program", async () => {
    const { ada, eventId } = await setup();
    const sub = await getPool().query(
      `INSERT INTO events (published_at, org_id, parent_id, slug, title, starts_at, kind)
       SELECT now(), org_id, id, 'kickoff', 'Kickoff', now() + interval '3 days', 'ysws'
       FROM events WHERE id = $1 RETURNING id`,
      [eventId],
    );
    const text = await confirmationText(Number(sub.rows[0].id), ada);
    expect(text).toContain("https://hackclub.rsvp/hack-night/kickoff");
  });

  it("links a sub-RSVP's email to the program's custom domain", async () => {
    const { ada, eventId } = await setup();
    const sub = await getPool().query(
      `INSERT INTO events (published_at, org_id, parent_id, slug, title, starts_at, kind)
       SELECT now(), org_id, id, 'kickoff', 'Kickoff', now() + interval '3 days', 'ysws'
       FROM events WHERE id = $1 RETURNING id`,
      [eventId],
    );
    await attachDomain(eventId, "active");
    const text = await confirmationText(Number(sub.rows[0].id), ada);
    expect(text).toContain("https://rsvp.theirysws.org/kickoff");
    expect(text).not.toContain("hack-night");
  });

  it("links to the event's active custom domain", async () => {
    const { ada, eventId } = await setup();
    await attachDomain(eventId, "active");
    const text = await confirmationText(eventId, ada);
    expect(text).toContain("https://rsvp.theirysws.org");
    expect(text).not.toContain("/hack-night");
  });

  it.each([["pending"], ["removed"]])(
    "links to the root domain while the custom domain is %s",
    async (status) => {
      const { ada, eventId } = await setup();
      await attachDomain(eventId, status);
      const text = await confirmationText(eventId, ada);
      expect(text).toContain("/hack-night");
      expect(text).not.toContain("theirysws.org");
    },
  );

  it("links to the root domain once the custom domain has expired", async () => {
    const { ada, eventId } = await setup();
    await attachDomain(eventId, "active", "now() - interval '1 minute'");
    const text = await confirmationText(eventId, ada);
    expect(text).toContain("/hack-night");
    expect(text).not.toContain("theirysws.org");
  });

  it("sends the waitlist email while the person is still waitlisted", async () => {
    const { ada, grace, eventId } = await setup(1);
    await createRsvp(eventId, ada);
    await createRsvp(eventId, grace);
    const transport = fakeTransport();
    await runOutboxOnce({ email: emailSender(transport, "a@b.c") });
    expect(
      transport.sent.find((m) => m.to === "grace@example.com")?.subject,
    ).toBe("You're on the waitlist for Hack Night");
  });

  it("only sends the promotion when they were promoted before the waitlist email went out", async () => {
    const { ada, grace, eventId } = await setup(1);
    await createRsvp(eventId, ada);
    await createRsvp(eventId, grace);
    await cancelRsvp(eventId, ada);
    const transport = fakeTransport();
    await runOutboxOnce({ email: emailSender(transport, "a@b.c") });
    const toGrace = transport.sent
      .filter((m) => m.to === "grace@example.com")
      .map((m) => m.subject);
    expect(toGrace).toEqual(["A spot opened up: you're going to Hack Night"]);
  });

  it("skips the email when the RSVP was cancelled before sending", async () => {
    const { ada, eventId } = await setup();
    await createRsvp(eventId, ada);
    await cancelRsvp(eventId, ada);
    const transport = fakeTransport();
    const result = await runOutboxOnce({
      email: emailSender(transport, "a@b.c"),
    });
    expect(result.sent).toBe(1);
    expect(transport.sent).toHaveLength(0);
  });

  it("tells someone the organizers removed them, without asking them to cancel", async () => {
    const { ada, grace, eventId } = await setup();
    await getPool().query(
      "INSERT INTO event_organizers (event_id, user_id) VALUES ($1, $2)",
      [eventId, grace],
    );
    const made = await createRsvp(eventId, ada);
    if ("error" in made) throw new Error(made.error);
    // Still queued when they're removed, so only the removal goes out.
    await removeGuest(grace, eventId, made.id);
    const transport = fakeTransport();
    await runOutboxOnce({ email: emailSender(transport, "a@b.c") });
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]).toMatchObject({
      to: "ada@example.com",
      subject: "The organizers removed your RSVP to Hack Night",
    });
    expect(transport.sent[0].text).not.toContain("Can't make it?");
  });

  it("skips the email when notifications are off or the event was cancelled", async () => {
    const { ada, grace, eventId } = await setup();
    await createRsvp(eventId, ada);
    await createRsvp(eventId, grace);
    await getPool().query(
      "UPDATE rsvps SET notifications_enabled = false WHERE user_id = $1",
      [ada],
    );
    await getPool().query(
      "UPDATE events SET cancelled_at = now() WHERE id = $1",
      [eventId],
    );
    const transport = fakeTransport();
    await runOutboxOnce({ email: emailSender(transport, "a@b.c") });
    expect(transport.sent).toHaveLength(0);
  });

  it("retries when the transport fails", async () => {
    const { ada, eventId } = await setup();
    await createRsvp(eventId, ada);
    const failing = {
      sendMail: async () => {
        throw new Error("535 Authentication Failed");
      },
    };
    const result = await runOutboxOnce({
      email: emailSender(failing, "a@b.c"),
    });
    expect(result.retried).toBe(1);
    const { rows } = await getPool().query(
      "SELECT status, last_error FROM outbox WHERE channel = 'email'",
    );
    expect(rows[0]).toEqual({
      status: "pending",
      last_error: "535 Authentication Failed",
    });
  });

  it("dead-letters an unknown kind instead of guessing", async () => {
    await getPool().query(
      "INSERT INTO outbox (channel, kind, payload, attempts) VALUES ('email', 'mystery', '{}', 7)",
    );
    const result = await runOutboxOnce({
      email: emailSender(fakeTransport(), "a@b.c"),
    });
    expect(result.dead).toBe(1);
  });

  async function setupDomain(status = "active") {
    const { ada, eventId } = await setup();
    const pool = getPool();
    await pool.query(
      `INSERT INTO org_members (org_id, user_id, role)
       SELECT org_id, $2, 'owner' FROM events WHERE id = $1`,
      [eventId, ada],
    );
    const { rows } = await pool.query(
      `INSERT INTO custom_domains (event_id, host, status, expires_at)
       VALUES ($1, 'rsvp.ysws.org', $2, '2027-01-15T12:00:00Z') RETURNING id`,
      [eventId, status],
    );
    await pool.query(
      `INSERT INTO outbox (channel, kind, payload)
       VALUES ('email', 'domain_expiring', $1)`,
      [{ domainId: Number(rows[0].id), userId: ada }],
    );
  }

  it("emails the organizer that their custom domain is about to expire", async () => {
    await setupDomain();
    const transport = fakeTransport();
    const result = await runOutboxOnce({
      email: emailSender(transport, "a@b.c"),
    });
    expect(result.sent).toBe(1);
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]).toMatchObject({
      to: "ada@example.com",
      subject: "rsvp.ysws.org expires on January 15, 2027",
    });
    expect(transport.sent[0].text).toContain("Hack Night");
    expect(transport.sent[0].text).toContain("/hack-night");
  });

  it("skips the expiry warning when the domain is no longer active", async () => {
    await setupDomain("removed");
    const transport = fakeTransport();
    const result = await runOutboxOnce({
      email: emailSender(transport, "a@b.c"),
    });
    expect(result.sent).toBe(1);
    expect(transport.sent).toHaveLength(0);
  });

  describe("feedback requests", () => {
    beforeEach(() => vi.stubEnv("SESSION_SECRET", "test-secret"));
    afterEach(() => vi.unstubAllEnvs());

    it("emails a signed link that opens the form for that RSVP", async () => {
      const { ada, eventId } = await setup();
      const rsvp = await createRsvp(eventId, ada);
      if ("error" in rsvp) throw new Error(rsvp.error);
      await getPool().query("DELETE FROM outbox");
      await enqueue(getPool(), {
        channel: "email",
        kind: "feedback_request",
        payload: { rsvpId: rsvp.id },
      });

      const transport = fakeTransport();
      await runOutboxOnce({ email: emailSender(transport, "a@b.c") });

      expect(transport.sent).toHaveLength(1);
      expect(transport.sent[0].subject).toBe("How was Hack Night?");
      const token = transport.sent[0].text.match(
        /https:\/\/hackclub\.rsvp\/feedback\?t=(\S+)/,
      )?.[1];
      expect(token && verifyFeedbackToken(token, "test-secret")).toBe(rsvp.id);
    });
  });

  it("emails an organizer broadcast with its text", async () => {
    const { ada, eventId } = await setup();
    const rsvp = await createRsvp(eventId, ada);
    if ("error" in rsvp) throw new Error(rsvp.error);
    await getPool().query("DELETE FROM outbox");
    await enqueue(getPool(), {
      channel: "email",
      kind: "event_broadcast",
      payload: { rsvpId: rsvp.id, message: "Bring a laptop." },
    });

    const transport = fakeTransport();
    await runOutboxOnce({ email: emailSender(transport, "a@b.c") });

    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0].subject).toBe("Update from Hack Club: Hack Night");
    expect(transport.sent[0].text).toContain("Bring a laptop.");
  });

  it("does not send a broadcast that lost its text", async () => {
    const { ada, eventId } = await setup();
    const rsvp = await createRsvp(eventId, ada);
    if ("error" in rsvp) throw new Error(rsvp.error);
    await getPool().query("DELETE FROM outbox");
    await enqueue(getPool(), {
      channel: "email",
      kind: "event_broadcast",
      payload: { rsvpId: rsvp.id },
    });

    const transport = fakeTransport();
    await runOutboxOnce({ email: emailSender(transport, "a@b.c") });

    expect(transport.sent).toHaveLength(0);
    const { rows } = await getPool().query(
      "SELECT last_error FROM outbox WHERE kind = 'event_broadcast'",
    );
    expect(rows[0].last_error).toBe("event_broadcast_missing_message");
  });

  it("emails the latest time and place when the event changed, waitlist included", async () => {
    const { ada, grace, eventId } = await setup(1);
    const adaRsvp = await createRsvp(eventId, ada);
    const graceRsvp = await createRsvp(eventId, grace);
    if ("error" in adaRsvp || "error" in graceRsvp) throw new Error("rsvp");
    await getPool().query("DELETE FROM outbox");
    await getPool().query(
      `UPDATE events SET location_display = 'Gym', online_url = 'https://meet.example.com/x'
       WHERE id = $1`,
      [eventId],
    );
    for (const rsvpId of [adaRsvp.id, graceRsvp.id]) {
      await enqueue(getPool(), {
        channel: "email",
        kind: "event_changed",
        payload: { rsvpId },
      });
    }

    const transport = fakeTransport();
    await runOutboxOnce({ email: emailSender(transport, "a@b.c") });

    expect(transport.sent.map((m) => m.to).sort()).toEqual([
      "ada@example.com",
      "grace@example.com",
    ]);
    expect(transport.sent[0].subject).toBe("Updated: Hack Night");
    const sentTo = (email: string) =>
      transport.sent.find((m) => m.to === email)!;
    expect(sentTo("ada@example.com").text).toContain(
      "Gym · https://meet.example.com/x",
    );
    // Grace is on the waitlist: the place, but not the link.
    const waitlisted = sentTo("grace@example.com");
    expect(waitlisted.text).toContain("Gym · Online");
    expect(waitlisted.text + waitlisted.html).not.toContain("meet.example.com");
  });

  it("sends the online link once someone is going, not while they wait", async () => {
    const { ada, grace, eventId } = await setup(1);
    await getPool().query(
      "UPDATE events SET online_url = 'https://meet.example.com/x'",
    );
    const flush = async () => {
      const transport = fakeTransport();
      await runOutboxOnce({ email: emailSender(transport, "a@b.c") });
      return new Map(transport.sent.map((m) => [m.to, m.text]));
    };
    await createRsvp(eventId, ada);
    await createRsvp(eventId, grace);
    let mail = await flush();
    expect(mail.get("ada@example.com")).toContain("https://meet.example.com/x");
    expect(mail.get("grace@example.com")).toContain("Online");
    expect(mail.get("grace@example.com")).not.toContain("meet.example.com");

    // Ada leaves, so Grace gets the spot, and the link with it.
    await cancelRsvp(eventId, ada);
    mail = await flush();
    expect(mail.get("grace@example.com")).toContain(
      "https://meet.example.com/x",
    );
  });
});

describe("co-organizer emails", () => {
  // Ada runs Hack Night through its org; Grace has signed in before.
  async function organizers() {
    const { ada, grace, eventId } = await setup();
    await getPool().query(
      `INSERT INTO org_members (org_id, user_id, role)
       SELECT org_id, $1, 'owner' FROM events WHERE id = $2`,
      [ada, eventId],
    );
    await getPool().query(
      "UPDATE users SET email_verified = true WHERE id = $1",
      [grace],
    );
    return { ada, grace, eventId };
  }

  // Every job must go through cleanly: a skip, never an error.
  async function send() {
    const transport = fakeTransport();
    const result = await runOutboxOnce({
      email: emailSender(transport, "a@b.c"),
    });
    expect(result.retried + result.dead).toBe(0);
    return transport.sent;
  }

  it("tells someone they were added, with a link to manage it", async () => {
    const { ada, grace, eventId } = await organizers();
    await addOrganizerById(ada, eventId, grace);
    const [mail] = await send();
    expect(mail).toMatchObject({
      to: "grace@example.com",
      subject: "You're an organizer of Hack Night on hackclub.rsvp",
    });
    expect(mail.text).toContain("Hey Grace,");
    expect(mail.text).toContain("Ada added you as an organizer of Hack Night.");
    expect(mail.text).toContain("/dashboard/events/hack-night");
  });

  it("asks someone invited by email to sign in with it", async () => {
    const { ada, eventId } = await organizers();
    await addOrganizer(ada, eventId, "new@school.org");
    const [mail] = await send();
    expect(mail.to).toBe("new@school.org");
    // An organizer writes the title, and this goes to a stranger.
    expect(mail.subject).not.toContain("Hack Night");
    expect(mail.text).toContain("Sign in with this email address to start.");
    expect(mail.text).toContain(
      `/login?returnTo=${encodeURIComponent("/dashboard/events/hack-night")}`,
    );
  });

  it("sends nothing to someone removed before it went out", async () => {
    const { ada, grace, eventId } = await organizers();
    await addOrganizerById(ada, eventId, grace);
    await removeOrganizer(ada, eventId, grace);
    expect(await send()).toEqual([]);
  });

  it("sends nothing for an invite cancelled before it went out", async () => {
    const { ada, eventId } = await organizers();
    await addOrganizer(ada, eventId, "new@school.org");
    const { rows } = await getPool().query("SELECT id FROM event_invites");
    await cancelInvite(ada, eventId, Number(rows[0].id));
    expect(await send()).toEqual([]);
  });
});
