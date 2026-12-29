import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import {
  copyEventValues,
  createEventFromValues,
  duplicateHref,
} from "@/lib/event-create";
import { getEventByKey } from "@/lib/events";
import { RATE_LIMIT_MESSAGE } from "@/lib/ratelimit";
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

async function makeUser() {
  const { rows } = await getPool().query(
    "INSERT INTO users (hca_id, email, name) VALUES ('ident!a', 'a@example.com', 'Ada') RETURNING id",
  );
  return { id: Number(rows[0].id), name: "Ada", email: "a@example.com" };
}

async function makeOrg(slug: string, memberId?: number): Promise<number> {
  const pool = getPool();
  const { rows } = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ($1, $1) RETURNING id",
    [slug],
  );
  const id = Number(rows[0].id);
  if (memberId !== undefined) {
    await pool.query(
      "INSERT INTO org_members (org_id, user_id, role) VALUES ($1, $2, 'owner')",
      [id, memberId],
    );
  }
  return id;
}

const IRL = {
  kind: "irl",
  title: "Hack Night",
  startsLocal: "2027-01-10T18:00",
  timezone: "America/New_York",
};

async function eventRow(slug: string) {
  const { rows } = await getPool().query(
    "SELECT org_id, starts_at, timezone, published_at FROM events WHERE slug = $1",
    [slug],
  );
  return rows[0];
}

describe("createEventFromValues", () => {
  it("creates a draft in an org the user belongs to", async () => {
    const user = await makeUser();
    const orgId = await makeOrg("club", user.id);
    const result = await createEventFromValues(user, {
      ...IRL,
      org: String(orgId),
    });
    expect(result).toEqual({ ok: true, key: "hack-night" });
    const row = await eventRow("hack-night");
    expect(Number(row.org_id)).toBe(orgId);
    expect(row.starts_at.toISOString()).toBe("2027-01-10T23:00:00.000Z");
    expect(row.published_at).toBeNull();
  });

  it("says nothing about a program someone else runs", async () => {
    const user = await makeUser();
    const theirs = await makeOrg("theirs");
    await getPool().query(
      `WITH p AS (
         INSERT INTO events (org_id, slug, title, kind)
         VALUES ($1, 'secret', 'Secret', 'ysws') RETURNING id)
       INSERT INTO events (org_id, parent_id, slug, title, kind, starts_at)
       SELECT $1, id, 'kickoff', 'Kickoff', 'irl', now() FROM p`,
      [theirs],
    );
    const answers = [];
    for (const [parent, slug] of [
      ["secret", "kickoff"],
      ["secret", "free-name"],
      ["nothing-here", "kickoff"],
    ])
      answers.push(await createEventFromValues(user, { ...IRL, parent, slug }));
    expect(answers[0]).toMatchObject({ ok: false });
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
  });

  it("keeps organization names to the form's length", async () => {
    const user = await makeUser();
    const orgName = "x".repeat(81);
    expect(await createEventFromValues(user, { ...IRL, orgName })).toEqual({
      ok: false,
      error: "Keep it to 80 characters.",
      field: "orgName",
    });
  });

  it("makes a new org when the user has none", async () => {
    const user = await makeUser();
    const result = await createEventFromValues(user, {
      ...IRL,
      orgName: "Night Owls",
    });
    expect(result.ok).toBe(true);
    const { rows } = await getPool().query(
      "SELECT o.name FROM orgs o JOIN org_members m ON m.org_id = o.id WHERE m.user_id = $1",
      [user.id],
    );
    expect(rows.map((r) => r.name)).toEqual(["Night Owls"]);
  });

  it("names the new org after the user when no name is given", async () => {
    const user = await makeUser();
    await createEventFromValues(user, IRL);
    const { rows } = await getPool().query("SELECT name FROM orgs");
    expect(rows.map((r) => r.name)).toEqual(["Ada"]);
  });

  it("rejects an org the user isn't in", async () => {
    const user = await makeUser();
    await makeOrg("mine", user.id);
    const theirs = await makeOrg("theirs");
    expect(
      await createEventFromValues(user, { ...IRL, org: String(theirs) }),
    ).toEqual({
      ok: false,
      error: "You are not a member of that organization.",
      field: "org",
    });
  });

  it("rejects a taken URL name", async () => {
    const user = await makeUser();
    const orgId = await makeOrg("club", user.id);
    await createEventFromValues(user, { ...IRL, org: String(orgId) });
    expect(
      await createEventFromValues(user, { ...IRL, org: String(orgId) }),
    ).toEqual({
      ok: false,
      error: "That URL name is already taken. Try another.",
      field: "slug",
    });
  });

  it("asks for a kind", async () => {
    const user = await makeUser();
    expect(await createEventFromValues(user, { ...IRL, kind: "" })).toEqual({
      ok: false,
      error: "Pick what kind of event this is.",
      field: "kind",
    });
  });

  it("creates a sub-RSVP under a program the user organizes", async () => {
    const user = await makeUser();
    const orgId = await makeOrg("club", user.id);
    await createEventFromValues(user, {
      kind: "ysws",
      title: "Blot",
      org: String(orgId),
    });
    const result = await createEventFromValues(user, {
      ...IRL,
      title: "Kickoff",
      parent: "blot",
    });
    expect(result).toEqual({ ok: true, key: "blot.kickoff" });
  });

  it("stops after 10 creates an hour", async () => {
    const user = await makeUser();
    const orgId = await makeOrg("club", user.id);
    for (let i = 0; i < 10; i++) {
      await createEventFromValues(user, {
        ...IRL,
        title: `Night ${i}`,
        org: String(orgId),
      });
    }
    expect(
      await createEventFromValues(user, {
        ...IRL,
        title: "One too many",
        org: String(orgId),
      }),
    ).toEqual({ ok: false, error: RATE_LIMIT_MESSAGE });
  });
});

describe("copyEventValues", () => {
  async function hackNight(orgId: number) {
    await getPool().query(
      `INSERT INTO events (org_id, slug, title, kind, starts_at, ends_at, timezone,
         description, location_display, online_url, capacity, slack_channel_id, rsvps_close_at)
       VALUES ($1, 'hack-night', 'Hack Night', 'irl', '2027-01-10T23:00:00Z', '2027-01-11T02:00:00Z',
         'America/New_York', 'Bring a laptop', 'Brooklyn, NY', 'https://example.com/join', 40,
         'C0123ABCD', '2027-01-09T00:00:00Z')`,
      [orgId],
    );
  }

  it("fills in everything but the dates, with a URL name of its own", async () => {
    const user = await makeUser();
    const orgId = await makeOrg("club", user.id);
    await hackNight(orgId);
    expect(
      await copyEventValues(user.id, "hack-night", [{ id: orgId }]),
    ).toEqual({
      copy: "hack-night",
      kind: "irl",
      slug: "hack-night-2",
      title: "Hack Night",
      description: "Bring a laptop",
      timezone: "America/New_York",
      capacity: "40",
      website: "",
      locationDisplay: "Brooklyn, NY",
      onlineUrl: "https://example.com/join",
      org: String(orgId),
    });
  });

  // Someone added to just the event can't create in its organization.
  it("leaves the organization alone when the person isn't in it", async () => {
    const user = await makeUser();
    await hackNight(await makeOrg("club"));
    await getPool().query(
      "INSERT INTO event_organizers (event_id, user_id) SELECT id, $1 FROM events",
      [user.id],
    );
    const values = await copyEventValues(user.id, "hack-night", []);
    expect(values?.title).toBe("Hack Night");
    expect(values).not.toHaveProperty("org");
  });

  it("copies a sub-RSVP by its program's name and its own", async () => {
    const user = await makeUser();
    const orgId = await makeOrg("club", user.id);
    const { rows } = await getPool().query(
      "INSERT INTO events (org_id, slug, title, kind) VALUES ($1, 'my-ysws', 'My YSWS', 'ysws') RETURNING id",
      [orgId],
    );
    await getPool().query(
      "INSERT INTO events (org_id, parent_id, slug, title, kind) VALUES ($1, $2, 'kickoff', 'Kickoff', 'ysws')",
      [orgId, rows[0].id],
    );
    expect((await copyEventValues(user.id, "my-ysws.kickoff", []))?.title).toBe(
      "Kickoff",
    );
  });

  it("counts up to a URL name nobody has", async () => {
    const user = await makeUser();
    const orgId = await makeOrg("club", user.id);
    const long = "a".repeat(40);
    const cut = `${"b".repeat(37)}-cc`;
    for (const slug of [
      "party",
      "party-2",
      "party-3",
      "camp-2026",
      long,
      cut,
    ]) {
      await getPool().query(
        "INSERT INTO events (org_id, slug, title, kind) VALUES ($1, $2, 'E', 'ysws')",
        [orgId, slug],
      );
    }
    const next = async (key: string) =>
      (await copyEventValues(user.id, key, []))?.slug;
    expect(await next("party")).toBe("party-4");
    expect(await next("party-2")).toBe("party-4");
    expect(await next("camp-2026")).toBe("camp-2027");
    expect(await next(long)).toBe(`${"a".repeat(38)}-2`);
    expect(await next(cut)).toBe(`${"b".repeat(37)}-2`);
  });

  it("looks for a free name inside the program the copy goes in", async () => {
    const user = await makeUser();
    const orgId = await makeOrg("club", user.id);
    const add = async (slug: string, parentId: number | null = null) =>
      Number(
        (
          await getPool().query(
            "INSERT INTO events (org_id, parent_id, slug, title, kind) VALUES ($1, $2, $3, 'E', 'ysws') RETURNING id",
            [orgId, parentId, slug],
          )
        ).rows[0].id,
      );
    const program = await add("my-ysws");
    await add("kickoff", program);
    await add("kickoff-2", program);
    const next = async (parentId?: number) =>
      (await copyEventValues(user.id, "my-ysws.kickoff", [], parentId))?.slug;
    expect(await next(program)).toBe("kickoff-3");
    expect(await next()).toBe("kickoff-2");
  });

  it("gives away nothing about an event they don't run", async () => {
    const user = await makeUser();
    await hackNight(await makeOrg("club"));
    for (const key of ["hack-night", "no-such-event", "Not A Key!", ""]) {
      expect(await copyEventValues(user.id, key, [])).toBeNull();
    }
  });
});

describe("createEventFromValues with copy", () => {
  async function original(orgId: number) {
    await getPool().query(
      `INSERT INTO events (org_id, slug, title, kind, theme, questions, requires_verification, feedback_enabled)
       VALUES ($1, 'first-night', 'First Night', 'ysws', '{"accent":"#33d6a6"}',
         '[{"id":"gh","label":"GitHub","type":"text"}]', true, true)`,
      [orgId],
    );
  }
  const setupOf = async (slug: string) =>
    (
      await getPool().query(
        "SELECT theme, questions, requires_verification, feedback_enabled FROM events WHERE slug = $1",
        [slug],
      )
    ).rows[0];

  it("brings over the design, questions and settings", async () => {
    const user = await makeUser();
    const orgId = await makeOrg("club", user.id);
    await original(orgId);
    expect(
      await createEventFromValues(user, {
        ...IRL,
        org: String(orgId),
        copy: "first-night",
      }),
    ).toEqual({ ok: true, key: "hack-night" });
    expect(await setupOf("hack-night")).toEqual(await setupOf("first-night"));
    expect((await eventRow("hack-night")).published_at).toBeNull();
  });

  // Otherwise the copy would quietly lose its questions and verified-only.
  it("makes nothing when the original isn't theirs or is gone", async () => {
    const user = await makeUser();
    const orgId = await makeOrg("club", user.id);
    await original(await makeOrg("strangers"));
    for (const copy of ["first-night", "no-such-event"]) {
      expect(
        await createEventFromValues(user, {
          ...IRL,
          org: String(orgId),
          copy,
        }),
      ).toEqual({
        ok: false,
        error: "The event you're duplicating is gone, or you don't run it.",
        field: undefined,
      });
    }
    expect(await eventRow("hack-night")).toBeUndefined();
  });
});

describe("duplicateHref", () => {
  async function kickoff(orgId: number) {
    const add = async (slug: string, parentId: number | null) =>
      Number(
        (
          await getPool().query(
            "INSERT INTO events (org_id, parent_id, slug, title, kind) VALUES ($1, $2, $3, 'E', 'ysws') RETURNING id",
            [orgId, parentId, slug],
          )
        ).rows[0].id,
      );
    const program = await add("my-ysws", null);
    return { program, sub: await add("kickoff", program) };
  }
  const href = async (userId: number, key: string) =>
    duplicateHref(userId, (await getEventByKey(key))!);

  it("keeps a sub-RSVP's copy in its program", async () => {
    const user = await makeUser();
    await kickoff(await makeOrg("club", user.id));
    expect(await href(user.id, "my-ysws")).toBe(
      "/dashboard/events/new?copy=my-ysws",
    );
    expect(await href(user.id, "my-ysws.kickoff")).toBe(
      "/dashboard/events/new?copy=my-ysws.kickoff&parent=my-ysws",
    );
  });

  it("offers a cancelled event, but no sub-RSVP of a cancelled program", async () => {
    const user = await makeUser();
    await kickoff(await makeOrg("club", user.id));
    await getPool().query("UPDATE events SET cancelled_at = now()");
    expect(await href(user.id, "my-ysws")).not.toBeNull();
    expect(await href(user.id, "my-ysws.kickoff")).toBeNull();
  });

  it("offers nothing to someone who runs only the sub-RSVP", async () => {
    const user = await makeUser();
    const { sub } = await kickoff(await makeOrg("club"));
    await getPool().query(
      "INSERT INTO event_organizers (event_id, user_id) VALUES ($1, $2)",
      [sub, user.id],
    );
    expect(await href(user.id, "my-ysws.kickoff")).toBeNull();
  });
});
