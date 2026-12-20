import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import {
  addOrganizer,
  cancelInvite,
  listOrganizers,
  removeOrganizer,
} from "@/lib/org-members";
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

async function user(hcaId: string, email: string, name: string | null = null) {
  const { rows } = await getPool().query(
    "INSERT INTO users (hca_id, email, name) VALUES ($1, $2, $3) RETURNING id",
    [hcaId, email, name],
  );
  return Number(rows[0].id);
}

async function seed() {
  const pool = getPool();
  const ada = await user("ident!ada", "ada@example.com", "Ada L");
  const bo = await user("ident!bo", "bo@example.com", "Bo HCA");
  await pool.query(
    "UPDATE users SET slack_name = 'bo', slack_id = 'U123' WHERE id = $1",
    [bo],
  );
  const admin = await user("ident!admin", "admin@example.com", "Admin");
  const outsider = await user("ident!out", "out@example.com", "Out");
  const org = await pool.query(
    "INSERT INTO orgs (name, slug) VALUES ('Club', 'club') RETURNING id",
  );
  const orgId = Number(org.rows[0].id);
  await pool.query(
    `INSERT INTO org_members (org_id, user_id, role, created_at) VALUES
       ($1, $2, 'owner', now() - interval '2 days'),
       ($1, $3, 'owner', now() - interval '1 day'),
       ($1, $4, 'admin', now() - interval '3 days')`,
    [orgId, ada, bo, admin],
  );
  return { orgId, ada, bo, admin, outsider };
}

describe("listOrganizers", () => {
  it("lists the org's organizers by join time, without site admins", async () => {
    const { orgId, ada, bo } = await seed();
    const result = await listOrganizers(ada, orgId);
    expect(result?.organizers).toEqual([
      { userId: ada, name: "Ada L", slackId: null, email: "ada@example.com" },
      { userId: bo, name: "bo", slackId: "U123", email: "bo@example.com" },
    ]);
  });

  it("lists pending invites, oldest first", async () => {
    const { orgId, ada } = await seed();
    await getPool().query(
      `INSERT INTO org_invites (org_id, email, invited_by, created_at) VALUES
         ($1, 'new@school.org', $2, now()),
         ($1, 'old@school.org', $2, now() - interval '1 hour')`,
      [orgId, ada],
    );
    const result = await listOrganizers(ada, orgId);
    expect(result?.invites.map((i) => i.email)).toEqual([
      "old@school.org",
      "new@school.org",
    ]);
    expect(result?.invites[0].id).toEqual(expect.any(Number));
    expect(result?.invites[0].createdAt).toBeInstanceOf(Date);
  });

  it("returns null for someone outside the org", async () => {
    const { orgId, outsider } = await seed();
    expect(await listOrganizers(outsider, orgId)).toBeNull();
  });

  it("returns null for a site admin who joined the org", async () => {
    const { orgId, admin } = await seed();
    expect(await listOrganizers(admin, orgId)).toBeNull();
  });
});

async function verified(hcaId: string, email: string) {
  const id = await user(hcaId, email);
  await getPool().query(
    "UPDATE users SET email_verified = true WHERE id = $1",
    [id],
  );
  return id;
}

async function role(orgId: number, userId: number) {
  const { rows } = await getPool().query(
    "SELECT role FROM org_members WHERE org_id = $1 AND user_id = $2",
    [orgId, userId],
  );
  return rows[0]?.role ?? null;
}

async function invites(orgId: number) {
  const { rows } = await getPool().query(
    "SELECT email, invited_by FROM org_invites WHERE org_id = $1 ORDER BY id",
    [orgId],
  );
  return rows.map((r) => ({ email: r.email, invitedBy: Number(r.invited_by) }));
}

describe("addOrganizer", () => {
  it("adds a signed-in user with a verified email right away", async () => {
    const { orgId, ada } = await seed();
    const sam = await verified("ident!sam", "sam@school.org");
    expect(await addOrganizer(ada, orgId, "sam@school.org")).toBe("added");
    expect(await role(orgId, sam)).toBe("owner");
    expect(await invites(orgId)).toEqual([]);
  });

  it("matches the email whatever its case and spaces", async () => {
    const { orgId, ada } = await seed();
    const sam = await verified("ident!sam", "Sam@School.org");
    expect(await addOrganizer(ada, orgId, "  sam@SCHOOL.org ")).toBe("added");
    expect(await role(orgId, sam)).toBe("owner");
  });

  it("invites instead when the email isn't verified", async () => {
    const { orgId, ada } = await seed();
    const sam = await user("ident!sam", "sam@school.org");
    expect(await addOrganizer(ada, orgId, "sam@school.org")).toBe("invited");
    expect(await role(orgId, sam)).toBeNull();
    expect(await invites(orgId)).toEqual([
      { email: "sam@school.org", invitedBy: ada },
    ]);
  });

  it("invites instead when the user is banned", async () => {
    const { orgId, ada } = await seed();
    const sam = await verified("ident!sam", "sam@school.org");
    await getPool().query("UPDATE users SET banned_at = now() WHERE id = $1", [
      sam,
    ]);
    expect(await addOrganizer(ada, orgId, "sam@school.org")).toBe("invited");
    expect(await role(orgId, sam)).toBeNull();
  });

  it("invites an email nobody has signed in with, trimmed", async () => {
    const { orgId, ada } = await seed();
    expect(await addOrganizer(ada, orgId, " New@School.org ")).toBe("invited");
    expect(await invites(orgId)).toEqual([
      { email: "New@School.org", invitedBy: ada },
    ]);
  });

  it("says already for an existing organizer", async () => {
    const { orgId, ada, bo } = await seed();
    await getPool().query(
      "UPDATE users SET email_verified = true WHERE id = $1",
      [bo],
    );
    expect(await addOrganizer(ada, orgId, "bo@example.com")).toBe("already");
  });

  it("says already for an email that's already invited, any case", async () => {
    const { orgId, ada } = await seed();
    await addOrganizer(ada, orgId, "new@school.org");
    expect(await addOrganizer(ada, orgId, "NEW@school.org")).toBe("already");
    expect(await invites(orgId)).toHaveLength(1);
  });

  it("drops a pending invite once that person can be added", async () => {
    const { orgId, ada } = await seed();
    await addOrganizer(ada, orgId, "sam@school.org");
    const sam = await verified("ident!sam", "sam@school.org");
    expect(await addOrganizer(ada, orgId, "sam@school.org")).toBe("added");
    expect(await role(orgId, sam)).toBe("owner");
    expect(await invites(orgId)).toEqual([]);
  });

  it("turns a site admin in the org into an organizer", async () => {
    const { orgId, ada, admin } = await seed();
    await getPool().query(
      "UPDATE users SET email_verified = true WHERE id = $1",
      [admin],
    );
    expect(await addOrganizer(ada, orgId, "admin@example.com")).toBe("added");
    expect(await role(orgId, admin)).toBe("owner");
  });

  it("rejects something that isn't an email address", async () => {
    const { orgId, ada } = await seed();
    for (const bad of [
      "",
      "sam",
      "sam@school",
      "sam @school.org",
      `${"a".repeat(250)}@x.org`,
    ]) {
      expect(await addOrganizer(ada, orgId, bad)).toBe("invalid");
    }
    expect(await invites(orgId)).toEqual([]);
  });

  it("does nothing for someone who isn't an organizer of the org", async () => {
    const { orgId, outsider, admin } = await seed();
    expect(await addOrganizer(outsider, orgId, "new@school.org")).toBe(
      "not_member",
    );
    expect(await addOrganizer(admin, orgId, "new@school.org")).toBe(
      "not_member",
    );
    expect(await invites(orgId)).toEqual([]);
  });

  it("stops after 20 adds an hour", async () => {
    const { orgId, ada } = await seed();
    // 21 real adds could straddle the hour, so fill this hour's and the next one's counters.
    const hour = Math.floor(Date.now() / 3600000) * 3600000;
    for (const start of [hour, hour + 3600000]) {
      await getPool().query(
        "INSERT INTO rate_limits (key, window_start, count) VALUES ($1, $2, 20)",
        [`add-organizer:user:${ada}`, new Date(start)],
      );
    }
    expect(await addOrganizer(ada, orgId, "new@school.org")).toBe(
      "rate_limited",
    );
    expect(await invites(orgId)).toEqual([]);
  });
});

describe("removeOrganizer", () => {
  it("removes another organizer", async () => {
    const { orgId, ada, bo } = await seed();
    expect(await removeOrganizer(ada, orgId, bo)).toBe("ok");
    expect(await role(orgId, bo)).toBeNull();
  });

  it("lets an organizer leave", async () => {
    const { orgId, bo } = await seed();
    expect(await removeOrganizer(bo, orgId, bo)).toBe("ok");
    expect(await role(orgId, bo)).toBeNull();
  });

  it("keeps the last organizer, not counting site admins", async () => {
    const { orgId, ada, bo } = await seed();
    await removeOrganizer(ada, orgId, bo);
    expect(await removeOrganizer(ada, orgId, ada)).toBe("last");
    expect(await role(orgId, ada)).toBe("owner");
  });

  it("can't remove a site admin", async () => {
    const { orgId, ada, admin } = await seed();
    expect(await removeOrganizer(ada, orgId, admin)).toBe("not_found");
    expect(await role(orgId, admin)).toBe("admin");
  });

  it("does nothing for someone who isn't an organizer of the org", async () => {
    const { orgId, bo, outsider, admin } = await seed();
    expect(await removeOrganizer(outsider, orgId, bo)).toBe("not_member");
    expect(await removeOrganizer(admin, orgId, bo)).toBe("not_member");
    expect(await role(orgId, bo)).toBe("owner");
  });

  it("leaves one organizer when two remove each other at once", async () => {
    const { orgId, ada, bo } = await seed();
    // Play Ada removing Bo by hand and hold it open while Bo removes Ada.
    const first = await getPool().connect();
    let second: Promise<string> | undefined;
    try {
      await first.query("BEGIN");
      await first.query(
        "SELECT user_id FROM org_members WHERE org_id = $1 AND role = 'owner' FOR UPDATE",
        [orgId],
      );
      await first.query(
        "DELETE FROM org_members WHERE org_id = $1 AND user_id = $2",
        [orgId, bo],
      );
      second = removeOrganizer(bo, orgId, ada);
      for (let i = 0; i < 100; i++) {
        const { rows } = await getPool().query(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock'",
        );
        if (rows[0].n > 0) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      await first.query("COMMIT");
    } finally {
      first.release();
    }
    expect(await second).toBe("not_member");
    const { rows } = await getPool().query(
      "SELECT count(*)::int AS n FROM org_members WHERE org_id = $1 AND role = 'owner'",
      [orgId],
    );
    expect(rows[0].n).toBe(1);
  });
});

describe("cancelInvite", () => {
  async function inviteTo(orgId: number, email: string, by: number) {
    const { rows } = await getPool().query(
      "INSERT INTO org_invites (org_id, email, invited_by) VALUES ($1, $2, $3) RETURNING id",
      [orgId, email, by],
    );
    return Number(rows[0].id);
  }

  it("cancels a pending invite", async () => {
    const { orgId, bo } = await seed();
    const id = await inviteTo(orgId, "new@school.org", bo);
    expect(await cancelInvite(bo, orgId, id)).toBe("ok");
    expect(await invites(orgId)).toEqual([]);
  });

  it("won't touch another org's invite", async () => {
    const { orgId, ada, outsider } = await seed();
    const other = await getPool().query(
      "INSERT INTO orgs (name, slug) VALUES ('Other', 'other') RETURNING id",
    );
    const otherId = Number(other.rows[0].id);
    const id = await inviteTo(otherId, "new@school.org", outsider);
    expect(await cancelInvite(ada, orgId, id)).toBe("not_found");
    expect(await invites(otherId)).toHaveLength(1);
  });

  it("does nothing for someone who isn't an organizer of the org", async () => {
    const { orgId, ada, outsider } = await seed();
    const id = await inviteTo(orgId, "new@school.org", ada);
    expect(await cancelInvite(outsider, orgId, id)).toBe("not_member");
    expect(await invites(orgId)).toHaveLength(1);
  });
});
