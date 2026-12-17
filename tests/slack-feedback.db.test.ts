import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import { createRsvp } from "@/lib/rsvps";
import {
  FEEDBACK_CALLBACK_ID,
  openFeedbackModal,
  submitFeedbackView,
} from "@/lib/slack-feedback";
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

async function setup(enabled = true) {
  const pool = getPool();
  const user = await pool.query(
    "INSERT INTO users (hca_id, email, slack_id) VALUES ('ident!a', 'a@example.com', 'U0ADA') RETURNING id",
  );
  const org = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  const event = await pool.query(
    `INSERT INTO events (published_at, org_id, slug, title, starts_at, kind, feedback_enabled)
     VALUES (now(), $1, 'hack-night', 'Hack Night', now() + interval '1 day', 'irl', $2) RETURNING id`,
    [org.rows[0].id, enabled],
  );
  const rsvp = await createRsvp(
    Number(event.rows[0].id),
    Number(user.rows[0].id),
  );
  if ("error" in rsvp) throw new Error(rsvp.error);
  return rsvp.id;
}

function fakeSlack() {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  return {
    calls,
    deps: {
      slackApi: async (method: string, body: Record<string, unknown>) => {
        calls.push({ method, body });
        return {};
      },
    },
  };
}

function submitted(rsvpId: unknown, rating?: string, comment?: string) {
  return {
    private_metadata: String(rsvpId),
    state: {
      values: {
        rating: {
          value: { selected_option: rating ? { value: rating } : undefined },
        },
        comment: { value: { value: comment } },
      },
    },
  };
}

async function stored(rsvpId: number) {
  const { rows } = await getPool().query(
    "SELECT rating, comment FROM feedback WHERE rsvp_id = $1",
    [rsvpId],
  );
  return rows[0] ?? null;
}

describe("openFeedbackModal", () => {
  it("opens the form for the person who RSVPed, with their earlier answer", async () => {
    const rsvpId = await setup();
    await getPool().query(
      "INSERT INTO feedback (rsvp_id, rating, comment) VALUES ($1, 4, 'nice')",
      [rsvpId],
    );
    const slack = fakeSlack();
    await openFeedbackModal("U0ADA", String(rsvpId), "trig", slack.deps);

    expect(slack.calls).toHaveLength(1);
    const { method, body } = slack.calls[0];
    expect(method).toBe("views.open");
    expect(body.trigger_id).toBe("trig");
    const view = JSON.stringify(body.view);
    expect(view).toContain(`"callback_id":"${FEEDBACK_CALLBACK_ID}"`);
    expect(view).toContain(`"private_metadata":"${rsvpId}"`);
    expect(view).toContain("How was Hack Night?");
    expect(view).toContain(
      '"initial_option":{"text":{"type":"plain_text","text":"4 · Good"',
    );
    expect(view).toContain('"initial_value":"nice"');
  });

  it("shows a notice instead of the form for someone else's RSVP", async () => {
    const rsvpId = await setup();
    const slack = fakeSlack();
    await openFeedbackModal("U0OTHER", String(rsvpId), "trig", slack.deps);
    const view = JSON.stringify(slack.calls[0].body.view);
    expect(view).not.toContain("callback_id");
    expect(view).toContain("isn't valid anymore");
  });

  it("shows a notice when feedback is off", async () => {
    const rsvpId = await setup(false);
    const slack = fakeSlack();
    await openFeedbackModal("U0ADA", String(rsvpId), "trig", slack.deps);
    expect(JSON.stringify(slack.calls[0].body.view)).toContain(
      "closed feedback",
    );
  });
});

describe("submitFeedbackView", () => {
  it("saves the rating and comment and closes the modal", async () => {
    const rsvpId = await setup();
    expect(
      await submitFeedbackView("U0ADA", submitted(rsvpId, "5", " great ")),
    ).toBeNull();
    expect(await stored(rsvpId)).toEqual({ rating: 5, comment: "great" });
  });

  it("refuses a submission from a different Slack user", async () => {
    const rsvpId = await setup();
    expect(await submitFeedbackView("U0OTHER", submitted(rsvpId, "5"))).toEqual(
      { rating: "This feedback request isn't valid anymore." },
    );
    expect(await stored(rsvpId)).toBeNull();
  });

  it("returns field errors for a missing rating or a long comment", async () => {
    const rsvpId = await setup();
    expect(await submitFeedbackView("U0ADA", submitted(rsvpId))).toEqual({
      rating: "Pick a rating from 1 to 5.",
    });
    const errors = await submitFeedbackView(
      "U0ADA",
      submitted(rsvpId, "3", "x".repeat(1001)),
    );
    expect(Object.keys(errors ?? {})).toEqual(["comment"]);
  });
});
