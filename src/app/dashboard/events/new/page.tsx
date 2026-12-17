import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { rootDomain } from "@/lib/domain";
import { listOrgsForUser } from "@/lib/events";
import { TopBar } from "../../_components/TopBar";
import styles from "../../page.module.css";
import { NewEventForm } from "./NewEventForm";

export const metadata: Metadata = { title: "New event · hackclub.rsvp" };

async function NewEventContent() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login?returnTo=/dashboard/events/new");
  }
  const orgs = await listOrgsForUser(user.id);

  return (
    <>
      <TopBar
        user={user}
        crumbs={[
          { label: "Events", href: "/dashboard" },
          { label: "New event" },
        ]}
      />
      <main id="main" className={styles.column}>
        <div className={styles.heading}>
          <div>
            <h1 className={styles.title}>New event</h1>
            <p className={styles.sub}>
              Pick a kind and name it. It starts as a draft until you publish.
            </p>
          </div>
        </div>
        <NewEventForm orgs={orgs} root={rootDomain()} />
      </main>
    </>
  );
}

export default function NewEventPage() {
  return (
    <div className={styles.page}>
      <Suspense fallback={<TopBar />}>
        <NewEventContent />
      </Suspense>
    </div>
  );
}
