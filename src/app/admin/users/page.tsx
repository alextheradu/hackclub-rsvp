import type { Metadata } from "next";
import { Suspense } from "react";
import { isAdminEmail, listUsers } from "@/lib/admin";
import { timeAgo } from "@/lib/format";
import buttons from "@/components/buttons.module.css";
import { Hint } from "@/components/Hint";
import { Chip } from "@/components/Chip";
import { ConfirmButton } from "@/components/ConfirmButton";
import { banUserAction, unbanUserAction } from "../actions";
import styles from "../admin.module.css";
import { requireAdmin } from "../data";

export const metadata: Metadata = { title: "Users" };

type Props = PageProps<"/admin/users">;

async function UserRows({ searchParams }: Pick<Props, "searchParams">) {
  const admin = await requireAdmin();
  const { q } = await searchParams;
  const search = typeof q === "string" ? q : "";
  const users = await listUsers(search);
  const now = new Date();

  return (
    <>
      <form className={styles.search} role="search">
        <input
          type="search"
          name="q"
          defaultValue={search}
          placeholder="Search name, email or Slack ID"
          aria-label="Search users"
        />
        <button type="submit" className={`${buttons.btn} ${buttons.ghost}`}>
          Search
        </button>
        <Hint>
          Ban signs the person out everywhere, blocks sign-in and cancels their
          RSVPs, so waitlists move up. Unban doesn&apos;t restore RSVPs. Admins
          come from ADMIN_EMAILS and can&apos;t be banned here. Shows the newest
          200.
        </Hint>
      </form>

      {users.length === 0 ? (
        <p className={styles.empty}>No users match.</p>
      ) : (
        <ul className={styles.list}>
          {users.map((user) => (
            <li key={user.id} className={styles.row}>
              <div className={styles.main}>
                <span className={styles.name}>
                  {user.name ?? user.email ?? user.slackId}
                </span>
                <span className={styles.meta}>
                  {user.email ?? "Slack only"}
                  {user.slackId && (
                    <>
                      {" "}
                      · <span className={styles.mono}>{user.slackId}</span>
                    </>
                  )}
                </span>
                <span className={styles.meta}>
                  {user.orgs.length > 0
                    ? `Organizer of ${user.orgs.join(", ")}`
                    : "Not an organizer"}{" "}
                  · <span className={styles.mono}>{user.rsvps}</span> RSVPs
                </span>
              </div>
              <span className={`${styles.meta} ${styles.mono}`}>
                {user.lastLoginAt
                  ? `seen ${timeAgo(user.lastLoginAt, now)}`
                  : `joined ${timeAgo(user.createdAt, now)}`}
              </span>
              {user.banned && <Chip tone="red">Banned</Chip>}
              {isAdminEmail(user.email) ? (
                <Chip tone="green">Admin</Chip>
              ) : user.banned ? (
                <form action={unbanUserAction}>
                  <input type="hidden" name="userId" value={user.id} />
                  <button
                    type="submit"
                    className={`${buttons.btn} ${buttons.ghost}`}
                    aria-label={`Unban ${user.name ?? user.email ?? user.slackId}`}
                  >
                    Unban
                  </button>
                </form>
              ) : (
                user.id !== admin.id && (
                  <form action={banUserAction}>
                    <input type="hidden" name="userId" value={user.id} />
                    <input
                      type="hidden"
                      name="slackId"
                      value={user.slackId ?? ""}
                    />
                    <ConfirmButton
                      label="Ban"
                      confirmLabel="Ban user"
                      pendingLabel="Banning…"
                      ariaLabel={`Ban ${user.name ?? user.email ?? user.slackId}`}
                    />
                  </form>
                )
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function AdminUsersPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<p className={styles.empty}>Loading…</p>}>
      <UserRows searchParams={searchParams} />
    </Suspense>
  );
}
