import buttons from "@/components/buttons.module.css";
import { getCurrentUser } from "@/lib/auth";
import styles from "../not-found.module.css";

export default async function DashboardNotFound() {
  const user = await getCurrentUser();
  return (
    <main className={styles.page}>
      <p className={styles.code}>404</p>
      <h1 className={styles.title}>Event not found.</h1>
      <p className={styles.sub}>
        It doesn&apos;t exist, or you&apos;re not one of its organizers.
        {/* Invites go by email, so the usual miss is another account. */}
        {user?.email &&
          ` Invited to help? Invites go to one email, and you're signed in as ${user.email}.`}
      </p>
      <a className={`${buttons.btn} ${buttons.primary}`} href="/dashboard">
        Your events
      </a>
    </main>
  );
}
